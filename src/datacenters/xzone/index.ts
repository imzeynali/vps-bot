import { config, genPassword, logger, query, queryOne } from "@/core";
import type { DatacenterProvider, PowerAction, ProvisionResult } from "../types";
import { XzError, acquireOrderSlot, arr, call, getVps, isConfigured, ordersInWindow, pickImage, rateInfo, sleep, type VpsInfo } from "./http";

/**
 * X-ZoneServers (بین‌الملل) — Customer API v1 (https://my.x-zoneservers.com/api/v1/docs).
 *  - ساخت: POST /orders {productId, billingCycle:"hourly", hostname, location, configOptions:{os_image_id}} با Idempotency-Key
 *    (تکرار سفارش بی‌خطر است). فروش ساعتی از اعتبار حساب X-Zone کم می‌شود؛ سند پرداخت لازم نیست (اگر بود از اعتبار پرداخت می‌شود).
 *  - پلن = productId، سیستم‌عامل = کلید الگو مثل ubuntu-24.04 (روی os_images همان محصول حل می‌شود)، لوکیشن = value لوکیشن.
 *  - رمز root: پلتفرم رمز را خودش می‌گذارد و user_data آن را عوض نمی‌کند ← بعد از ساخت با POST /vps/{id}/password رمز ربات ثبت می‌شود.
 *  - حذف: POST /services/{id}/cancel {immediate:true} (سرویس در حال ساخت 400 می‌دهد ← صبر و تکرار).
 *  - نصب مجدد OS پشتیبانی می‌شود (POST /vps/{id}/reinstall با ایمیج از /os-images).
 *  - سقف‌ها: ۳۰ سفارش در ۱۵ دقیقه، ۱۰۰۰ درخواست در ساعت برای هر کلید (polling هم حساب می‌شود)، اعتبار حساب و ظرفیت هر لوکیشن.
 */
const log = logger("xzone");
const hostnameOf = (serviceId: number) => config.vpsHostnameTemplate.replace("{n}", `xz${serviceId}`);
const idemKey = (serviceId: number) => `bot-svc-${serviceId}`;

interface Row { external_id: string | null; location: string }
const rowOf = async (serviceId: number): Promise<Row> => {
  const r = await queryOne<{ external_id: string | null; dc_meta: { region?: string } | null }>("SELECT external_id, dc_meta FROM services WHERE id=$1", [serviceId]);
  return { external_id: r?.external_id ?? null, location: r?.dc_meta?.region ?? "" };
};

const FAIL_HINT: Record<string, string> = {
  capacity: "ظرفیت این لوکیشن موقتاً تکمیل است.", ip_capacity: "ظرفیت آی‌پی این لوکیشن موقتاً تکمیل است.", storage_capacity: "ظرفیت این لوکیشن موقتاً تکمیل است.",
};

/** سرور را (اگر ساخت نیمه‌کاره یا ناموفق است) فوراً لغو می‌کند؛ سرویس در حال ساخت تا آماده‌شدن صبر می‌شود */
async function cancel(id: string, waitMs = 240_000): Promise<void> {
  const end = Date.now() + waitMs;
  for (;;) {
    try {
      await call("POST", `/services/${id}/cancel`, { body: { reason: "bot cleanup", immediate: true } });
      return;
    } catch (e) {
      if (e instanceof XzError && e.status === 404) return;
      // pending/installing → 400 (وسط ساخت)؛ 429 → cool-down: صبر و دوباره
      const retriable = e instanceof XzError && (e.status === 400 || e.status === 409 || e.kind === "rate");
      if (!retriable || Date.now() > end) throw e;
      await sleep(e instanceof XzError && e.retryAfterSec ? e.retryAfterSec * 1000 : 15_000);
    }
  }
}

async function waitReady(id: string): Promise<VpsInfo> {
  const end = Date.now() + config.xzone.buildTimeoutMs;
  while (Date.now() < end) {
    const v = await getVps(id);
    if (v) {
      if (v.status === "provisioning_failed") {
        throw new XzError(`ساخت سرور در X-Zone ناموفق بود: ${v.failure?.code ?? "unknown"} ${v.failure?.message ?? ""}`.trim(), "build", 0, v.failure?.code, FAIL_HINT[v.failure?.code ?? ""]);
      }
      if (v.status === "active" && v.state === "running" && v.ip) return v;
      if (v.status === "terminated" || v.status === "cancelled") throw new XzError("سرویس در X-Zone لغو شد", "build");
    }
    await sleep(config.xzone.pollMs);
  }
  throw new XzError("ساخت سرور در X-Zone بیش از حد طول کشید", "network");
}

/** رمز ربات را روی سرور می‌گذارد (VM باید running باشد؛ 409 ← کمی بعد دوباره). cool-down: ۱ بار در ۱۰ دقیقه فقط برای درخواست‌های پذیرفته‌شده. */
async function setPassword(id: string, password: string): Promise<void> {
  let lastErr: unknown;
  for (let i = 0; i < 8; i++) {
    try {
      await call("POST", `/vps/${id}/password`, { body: { password } });
      return;
    } catch (e) {
      lastErr = e;
      if (e instanceof XzError && (e.status === 409 || e.kind === "rate")) { await sleep(e.retryAfterSec ? e.retryAfterSec * 1000 : 10_000); continue; }
      throw e;
    }
  }
  throw lastErr;
}

async function resolveImage(productId: string, osKey: string): Promise<string> {
  const p = await call<Record<string, any>>("GET", `/products/${productId}`);
  const img = pickImage(arr(p.product ?? p, "os_images"), osKey);
  if (!img?.id) throw new XzError(`ایمیج «${osKey}» برای این محصول X-Zone موجود نیست`, "config", 0, undefined, "این سیستم‌عامل در این لوکیشن موجود نیست.");
  return String(img.id);
}

async function provision(serviceId: number): Promise<ProvisionResult> {
  const s = await queryOne<{ product: string | null; os: string | null; login_pass: string | null }>(
    `SELECT p.dc_ref AS product, o.dc_ref AS os, s.login_pass
       FROM services s JOIN plans p ON p.id = s.plan_id LEFT JOIN os_templates o ON o.key = s.os_key WHERE s.id=$1`,
    [serviceId],
  );
  if (!s) throw new XzError("سرویس پیدا نشد", "config");
  if (!s.product) throw new XzError("پلن این سرویس به محصول X-Zone وصل نیست (plans.dc_ref)", "config");
  if (!s.os) throw new XzError("سیستم‌عامل این سرویس به ایمیج X-Zone وصل نیست (os_templates.dc_ref)", "config");
  if (!s.login_pass) throw new XzError("پسورد سرویس ثبت نشده", "config");
  const { location } = await rowOf(serviceId);
  if (!location) throw new XzError("لوکیشن این سرویس مشخص نیست (locations.dc_ref)", "config");

  // سهمیه‌ی ساعتی کلید: اگر کم مانده، سفارش جدید نمی‌پذیریم تا برای power/حذف/صورتحساب بماند
  const rate = rateInfo();
  if (rate.remaining != null && rate.remaining < config.xzone.rateReserve && Date.now() - rate.at < 3_600_000) {
    throw new XzError(`سهمیه‌ی ساعتی API (${rate.remaining}/${rate.limit}) کم است`, "build", 429, "RATE_RESERVE", "ظرفیت این لوکیشن موقتاً تکمیل است.");
  }

  // قبل از ثبت سفارش بپرس «همین الان ساخته می‌شود؟» (سفارشِ ردشده بعد از کسر وجه، بازگشت وجه می‌خواهد)
  const av = await call<Record<string, any>>("GET", `/products/${s.product}/availability`, { query: { location } }).catch(() => null);
  if (av && av.available === false && ["no_capacity", "sold_out", "forced_unavailable", "location_unavailable", "plan_disabled"].includes(String(av.code))) {
    throw new XzError(`X-Zone: ${av.code}${av.reason ? " — " + String(av.reason).slice(0, 120) : ""}`, "build", 409, String(av.code), "ظرفیت این لوکیشن موقتاً تکمیل است.");
  }

  const image = await resolveImage(s.product, s.os);
  await acquireOrderSlot();
  const hostname = hostnameOf(serviceId);
  const order = await call<Record<string, any>>("POST", "/orders", {
    safeRetry: true, // با Idempotency-Key تکرار بی‌خطر است
    headers: { "Idempotency-Key": idemKey(serviceId) },
    body: {
      productId: s.product, billingCycle: "hourly", hostname, location,
      ...(config.xzone.project ? { projectId: config.xzone.project } : {}),
      configOptions: { os_image_id: image },
    },
  });
  const svcId = String(order.services?.[0]?.id ?? order.order?.services?.[0]?.id ?? "");
  if (!svcId) throw new XzError("پاسخ سفارش X-Zone شناسه‌ی سرویس ندارد", "http", 502);

  // سند پرداخت (برای ساعتی معمولاً نیست): اگر تسویه نشده، از اعتبار حساب پرداخت می‌شود
  const doc = order.document as { type?: string; id?: string; settled?: boolean } | null | undefined;
  if (doc?.id && order.settled === false) {
    await call("POST", `/${doc.type === "invoice" ? "invoices" : "proformas"}/${doc.id}/pay`, { body: {} });
  }

  try {
    const v = await waitReady(svcId);
    await setPassword(svcId, s.login_pass);
    return { vpsId: null, externalId: svcId, ip: v.ip, meta: { region: location } };
  } catch (e) {
    if (e instanceof XzError && (e.kind === "build" || e.status === 403)) await cancel(svcId).catch((x) => log.error("cleanup", x));
    throw e;
  }
}

const PATH: Record<PowerAction, string> = { on: "start", off: "stop", reboot: "reboot" };
async function power(serviceId: number, action: PowerAction) {
  const { external_id } = await rowOf(serviceId);
  if (!external_id) throw new XzError("شناسه‌ی این سرور در X-Zone ثبت نشده است", "config");
  await call("POST", `/vps/${external_id}/${PATH[action]}`);
}

async function rebuild(serviceId: number, osKey: string): Promise<{ password: string }> {
  const { external_id } = await rowOf(serviceId);
  if (!external_id) throw new XzError("شناسه‌ی این سرور در X-Zone ثبت نشده است", "config");
  const pattern = await queryOne<{ dc_ref: string | null }>("SELECT dc_ref FROM os_templates WHERE key=$1 AND datacenter='xzone'", [osKey]);
  if (!pattern?.dc_ref) throw new XzError("این سیستم‌عامل برای X-Zone تعریف نشده", "config");
  const list = arr(await call("GET", `/vps/${external_id}/os-images`), "templates");
  const img = pickImage(list, pattern.dc_ref);
  if (!img?.id) throw new XzError("این سیستم‌عامل برای این سرور در X-Zone موجود نیست", "config", 0, undefined, "این سیستم‌عامل برای این سرور موجود نیست.");
  const password = genPassword(16);
  await call("POST", `/vps/${external_id}/reinstall`, { body: { image_id: String(img.id), password } });
  const end = Date.now() + 600_000;
  while (Date.now() < end) {
    await sleep(config.xzone.pollMs);
    const v = await getVps(external_id);
    if (v?.osInstall === "failed") throw new XzError("نصب مجدد در X-Zone ناموفق بود", "build");
    if (v && v.osInstall === "completed") return { password };
  }
  throw new XzError("نصب مجدد در X-Zone بیش از حد طول کشید", "network");
}

async function remove(serviceId: number) {
  let { external_id } = await rowOf(serviceId);
  if (!external_id) external_id = (await findByOrder(serviceId))?.id ?? null;
  if (!external_id) return;
  await cancel(external_id);
}

async function refreshIp(serviceId: number): Promise<string | null> {
  const { external_id } = await rowOf(serviceId);
  if (!external_id) return null;
  const ip = (await getVps(external_id))?.ip ?? null;
  if (ip) await query("UPDATE services SET ip=$1 WHERE id=$2 AND ip IS DISTINCT FROM $1", [ip, serviceId]);
  return ip;
}

/** سفارش ثبت‌شده‌ی این سرویس را با Idempotency-Key پیدا می‌کند (روی ساختار تحمل‌پذیر) */
async function findByOrder(serviceId: number): Promise<{ id: string } | null> {
  try {
    const j = await call<Record<string, any>>("GET", "/orders", { query: { idempotencyKey: idemKey(serviceId) } });
    const o = arr(j, "orders")[0];
    const id = o?.services?.[0]?.id ?? o?.service_id;
    return id ? { id: String(id) } : null;
  } catch (e) {
    if (e instanceof XzError && e.kind === "http") return null;
    throw e;
  }
}

export const xzoneDatacenter: DatacenterProvider = {
  id: "xzone",
  title: "X-ZoneServers",
  region: "intl",
  implemented: true,

  isConfigured,

  async health() {
    if (!isConfigured()) return { ok: false, detail: "XZ_API_KEY تنظیم نشده" };
    const t0 = Date.now();
    try {
      const me = await call<Record<string, any>>("GET", "/");
      const acc = await call<Record<string, any>>("GET", "/account").catch(() => ({}) as Record<string, any>);
      const have: string[] = me.key?.scopes ?? [];
      const missing = ["services", "orders", "billing", "destructive"].filter((x) => !have.includes(x));
      const rate = me.rate_limit ?? {};
      const credit = acc.credit_balance ?? acc.balance;
      return {
        ok: missing.length === 0,
        detail: `اعتبار ${credit ?? "?"} ${acc.currency ?? ""} | درخواست باقی‌مانده ${rate.remaining ?? "?"}/${rate.limit ?? "?"} | سفارش‌ها در ۱۵ دقیقه ${ordersInWindow()}/${config.xzone.ordersPer15Min}${missing.length ? ` | ⚠️ scope گم‌شده: ${missing.join(", ")}` : ""}`,
        ms: Date.now() - t0,
      };
    } catch (e) {
      return { ok: false, detail: e instanceof Error ? e.message : String(e), ms: Date.now() - t0 };
    }
  },

  provision,
  power,
  rebuild,
  remove,
  refreshIp,

  isDefinitiveFailure(e) {
    if (!(e instanceof XzError)) return false;
    if (e.kind === "config" || e.kind === "build") return true;
    if (e.kind === "http") return e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);
    return false;
  },

  async removeOrphan(res) {
    if (res.externalId) await cancel(res.externalId, 60_000).catch((e) => log.error("orphan", e));
  },

  async findExisting(serviceId) {
    const found = await findByOrder(serviceId);
    if (!found) return null;
    const v = await getVps(found.id);
    if (v && v.status === "active" && v.state === "running" && v.ip) return { vpsId: null, externalId: found.id, ip: v.ip, meta: { region: (await rowOf(serviceId)).location } };
    if (v && (v.status === "provisioning_failed" || v.status === "terminated")) await cancel(found.id, 30_000).catch((e) => log.error("findExisting cleanup", e));
    return null;
  },
};
