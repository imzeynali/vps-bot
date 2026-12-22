import { config, genPassword, logger, query, queryOne } from "@/core";
import type { DatacenterProvider, PowerAction, ProvisionResult } from "../types";
import { XzError, acquireOrderSlot, arr, call, getVps, isConfigured, ordersInWindow, pickImage, rateInfo, sleep, type VpsInfo } from "./http";

/**
 * X-ZoneServers (بین‌الملل) — Reseller API (https://my.x-zoneservers.com/api/v1/reseller/docs).
 *  - احراز: «Authorization: Bearer rsk_…»؛ همه‌ی POST/PUT/DELETE با HMAC-SHA256 (V2) و XZ_SIGNING_SECRET امضا می‌شوند (http.ts).
 *  - ساخت: POST /orders {productId, billingCycle:"hourly", externalOrderId, configuration:{hostname, location, osImageId}}.
 *    externalOrderId کلید idempotency است (تکرار بی‌خطر: 200 با idempotent=true). صورتحساب عمده‌فروشی طبق payment mode حساب reseller.
 *  - پلن = productId، سیستم‌عامل = نام ایمیج (روی osImages شِمای همان محصول حل می‌شود)، لوکیشن = value از locationPricing.
 *  - رمز root: روی VPS بومی رمز را «ما» می‌دهیم ← بعد از active شدن POST /services/{id}/password {password} (scope destructive).
 *  - حذف: DELETE /services/{id} (تنها راه توقف صورتحساب؛ idempotent، روی سرویس در حال ساخت تا آماده‌شدن تکرار می‌شود).
 *  - نصب مجدد: POST /services/{id}/reinstall {osImageId, password} با ایمیج از /services/{id}/os-templates.
 *  - scopeهای لازم کلید: read, orders, services, destructive.
 */
const log = logger("xzone");
const hostnameOf = (serviceId: number) => config.vpsHostnameTemplate.replace("{n}", `xz${serviceId}`);
/** کلید idempotency سفارش (externalOrderId، حداکثر ۱۰۰ نویسه) */
const idemKey = (serviceId: number) => `bot-svc-${serviceId}`;

interface Row { external_id: string | null; location: string }
const rowOf = async (serviceId: number): Promise<Row> => {
  const r = await queryOne<{ external_id: string | null; dc_meta: { region?: string } | null }>("SELECT external_id, dc_meta FROM services WHERE id=$1", [serviceId]);
  return { external_id: r?.external_id ?? null, location: r?.dc_meta?.region ?? "" };
};

const FAIL_HINT: Record<string, string> = {
  capacity: "ظرفیت این لوکیشن موقتاً تکمیل است.", ip_capacity: "ظرفیت آی‌پی این لوکیشن موقتاً تکمیل است.", storage_capacity: "ظرفیت این لوکیشن موقتاً تکمیل است.",
};

/** سرویس را فوراً terminate می‌کند (DELETE؛ idempotent). سرویس در حال ساخت ممکن است 400/409 بدهد ← صبر و تکرار */
async function cancel(id: string, waitMs = 240_000): Promise<void> {
  const end = Date.now() + waitMs;
  for (;;) {
    try {
      await call("DELETE", `/services/${id}`);
      return;
    } catch (e) {
      if (e instanceof XzError && e.status === 404) return;
      const retriable = e instanceof XzError && (e.status === 400 || e.status === 409 || e.status === 423 || e.kind === "rate");
      if (!retriable || Date.now() > end) throw e;
      await sleep(e instanceof XzError && e.retryAfterSec ? e.retryAfterSec * 1000 : 15_000);
    }
  }
}

/** علت شکست ساخت از سفارش (provisioning_error) */
async function orderFailure(orderId: string | null): Promise<string> {
  if (!orderId) return "";
  try {
    const o = await call<Record<string, any>>("GET", `/orders/${orderId}`);
    const e = (o.order ?? o) as Record<string, any>;
    return String(e.provisioning_error ?? e.provisioningError ?? "").slice(0, 200);
  } catch { return ""; }
}

async function waitReady(id: string, orderId: string | null): Promise<VpsInfo> {
  const end = Date.now() + config.xzone.buildTimeoutMs;
  while (Date.now() < end) {
    const v = await getVps(id);
    if (v) {
      if (v.status === "provisioning_failed") {
        const why = await orderFailure(orderId);
        throw new XzError(`ساخت سرور در X-Zone ناموفق بود${why ? ": " + why : ""}`, "build", 0, "provisioning_failed", FAIL_HINT[why.toLowerCase().replace(/[^a-z_]+/g, "_")] ?? "ظرفیت این لوکیشن موقتاً تکمیل است.");
      }
      if (v.status === "active" && v.ip) return v;
      if (v.status === "terminated" || v.status === "cancelled" || v.status === "fraud") throw new XzError(`سرویس در X-Zone لغو شد (${v.status})`, "build");
    }
    await sleep(config.xzone.pollMs);
  }
  throw new XzError("ساخت سرور در X-Zone بیش از حد طول کشید", "network");
}

/** رمز ربات را روی سرور می‌گذارد (سرویس باید active/running باشد؛ 409/423 ← کمی بعد دوباره). */
async function setPassword(id: string, password: string): Promise<void> {
  let lastErr: unknown;
  for (let i = 0; i < 8; i++) {
    try {
      await call("POST", `/services/${id}/password`, { body: { password } });
      return;
    } catch (e) {
      lastErr = e;
      if (e instanceof XzError && (e.status === 409 || e.status === 423 || e.status === 424 || e.kind === "rate")) { await sleep(e.retryAfterSec ? e.retryAfterSec * 1000 : 10_000); continue; }
      throw e;
    }
  }
  throw lastErr;
}

async function resolveImage(productId: string, osKey: string): Promise<string> {
  const schema = await call<Record<string, any>>("GET", `/products/${productId}/schema`);
  const img = pickImage(arr(schema, "osImages", "os_images"), osKey);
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
  let order: Record<string, any>;
  try {
    order = await call<Record<string, any>>("POST", "/orders", {
      safeRetry: true, // externalOrderId = کلید idempotency؛ هر تلاش دوباره امضا می‌شود
      body: {
        productId: s.product, billingCycle: "hourly", quantity: 1, externalOrderId: idemKey(serviceId),
        configuration: { hostname, location, osImageId: image },
      },
    });
  } catch (e) {
    // 502: پرداخت انجام شده ولی ساخت ناموفق (تکرار نکنید) ← سرویسِ این سفارش را (اگر هست) terminate کن تا صورتحساب نخورد
    if (e instanceof XzError && e.status === 502) {
      const found = await findByOrder(serviceId).catch(() => null);
      if (found) await cancel(found.id, 60_000).catch((x) => log.error("cleanup 502", x));
      throw new XzError(e.message, "build", 502, e.code ?? "PROVISIONING_FAILED", "ظرفیت این لوکیشن موقتاً تکمیل است.");
    }
    throw e;
  }
  const first = (arr(order, "services")[0] ?? arr((order.order ?? {}) as Record<string, any>, "services")[0]) as Record<string, any> | undefined;
  const svcId = String(first?.serviceId ?? first?.id ?? "");
  if (!svcId) throw new XzError("پاسخ سفارش X-Zone شناسه‌ی سرویس ندارد", "http", 502);
  const orderId = order.orderId ? String(order.orderId) : null;
  // payment_failed/provisioning_failed: پرداخت (مثلاً اعتبار/روش پرداخت reseller) یا ساخت رد شده
  if (/failed/i.test(String(order.status ?? ""))) {
    await cancel(svcId, 30_000).catch((x) => log.error("cleanup failed order", x));
    throw new XzError(`سفارش X-Zone ناموفق: ${order.status}${order.paymentStatus ? ` (${order.paymentStatus})` : ""}`, "build", 402, String(order.status), "ظرفیت این لوکیشن موقتاً در دسترس نیست.");
  }

  try {
    const v = await waitReady(svcId, orderId);
    await setPassword(svcId, s.login_pass);
    return { vpsId: null, externalId: svcId, ip: v.ip, meta: { region: location } };
  } catch (e) {
    if (e instanceof XzError && (e.kind === "build" || e.status === 403)) await cancel(svcId).catch((x) => log.error("cleanup", x));
    throw e;
  }
}

const PATH: Record<PowerAction, string> = { on: "start", off: "stop", reboot: "restart" };
async function power(serviceId: number, action: PowerAction) {
  const { external_id } = await rowOf(serviceId);
  if (!external_id) throw new XzError("شناسه‌ی این سرور در X-Zone ثبت نشده است", "config");
  await call("POST", `/services/${external_id}/power`, { body: { action: PATH[action] } });
}

async function rebuild(serviceId: number, osKey: string): Promise<{ password: string }> {
  const { external_id } = await rowOf(serviceId);
  if (!external_id) throw new XzError("شناسه‌ی این سرور در X-Zone ثبت نشده است", "config");
  const pattern = await queryOne<{ dc_ref: string | null }>("SELECT dc_ref FROM os_templates WHERE key=$1 AND datacenter='xzone'", [osKey]);
  if (!pattern?.dc_ref) throw new XzError("این سیستم‌عامل برای X-Zone تعریف نشده", "config");
  const list = arr(await call("GET", `/services/${external_id}/os-templates`), "templates");
  const img = pickImage(list, pattern.dc_ref);
  if (!img?.id) throw new XzError("این سیستم‌عامل برای این سرور در X-Zone موجود نیست", "config", 0, undefined, "این سیستم‌عامل برای این سرور موجود نیست.");
  const password = genPassword(16);
  await call("POST", `/services/${external_id}/reinstall`, { body: { osImageId: String(img.id), password } });
  // پایان نصب: وضعیت سرویس (installing ← active). اگر هرگز «installing» دیده نشد، حداقل ۹۰ ثانیه صبر می‌کنیم تا active قدیمی با جدید اشتباه نشود
  const t0 = Date.now();
  const end = t0 + 600_000;
  let sawInstall = false;
  while (Date.now() < end) {
    await sleep(config.xzone.pollMs);
    const v = await getVps(external_id);
    if (v?.status === "provisioning_failed") throw new XzError("نصب مجدد در X-Zone ناموفق بود", "build");
    if (v && v.status !== "active") sawInstall = true;
    if (v && v.status === "active" && (sawInstall || Date.now() - t0 > Math.min(90_000, config.xzone.buildTimeoutMs / 4))) return { password };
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

/** سفارش ثبت‌شده‌ی این سرویس را با externalOrderId پیدا می‌کند (روی ساختار تحمل‌پذیر) */
async function findByOrder(serviceId: number): Promise<{ id: string } | null> {
  try {
    const j = await call<Record<string, any>>("GET", "/orders", { query: { externalOrderId: idemKey(serviceId) } });
    const o = arr(j, "orders", "items", "data").find((x) => !x.externalOrderId || x.externalOrderId === idemKey(serviceId));
    if (!o) return null;
    const embedded = arr(o, "services")[0] as Record<string, any> | undefined;
    if (embedded) return { id: String(embedded.serviceId ?? embedded.id) };
    const oid = o.orderId ?? o.id;
    if (!oid) return null;
    const d = await call<Record<string, any>>("GET", `/orders/${oid}`);
    const sv = (arr(d, "services")[0] ?? arr((d.order ?? {}) as Record<string, any>, "services")[0]) as Record<string, any> | undefined;
    return sv ? { id: String(sv.serviceId ?? sv.id) } : null;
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
    if (!config.xzone.signingSecret) return { ok: false, detail: "XZ_SIGNING_SECRET تنظیم نشده (برای ساخت/حذف/روشن‌کردن لازم است)" };
    const t0 = Date.now();
    try {
      await call("GET", "/products", { query: { limit: "1" } }); // endpoint «whoami» ندارد؛ یک GET سبک کلید را می‌سنجد
      const rate = rateInfo();
      return {
        ok: true,
        detail: `درخواست باقی‌مانده ${rate.remaining ?? "?"}/${rate.limit ?? "?"} | سفارش‌ها در ۱۵ دقیقه ${ordersInWindow()}/${config.xzone.ordersPer15Min}`,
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
    if (v && v.status === "active" && v.ip) return { vpsId: null, externalId: found.id, ip: v.ip, meta: { region: (await rowOf(serviceId)).location } };
    if (v && (v.status === "provisioning_failed" || v.status === "terminated")) {
      await cancel(found.id, 30_000).catch((e) => log.error("findExisting cleanup", e));
      return null;
    }
    // هنوز در حال نصب یعنی «پیدا نشد» نیست؛ خطا بده تا وجه برنگردد و دور بعد دوباره بررسی شود
    if (v) throw new Error(`سفارش X-Zone هنوز آماده نیست (${v.status})`);
    return null;
  },
};
