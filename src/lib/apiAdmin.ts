import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config, logger } from "@/core";
import { getDatacenter } from "@/datacenters";

/**
 * مدیریت کلیدهای API دیتاسنترها از پنل ادمین: نمایش (ماسک‌شده)، ویرایش، جایگزینی کامل، حذف و بروزرسانی کاتالوگ.
 * اصل ایمنی: مقدار جدید ابتدا در حافظه اعمال و با health() همان دیتاسنتر «تست» می‌شود؛ اگر رد شد برمی‌گردد و ذخیره نمی‌شود
 * (مگر ادمین صریحاً «ذخیره بدون تست» بزند). ذخیره‌ی دائمی در .env.local است (منبع واحد، مثل اینستالر و اسکریپت‌ها).
 */
const log = logger("apiAdmin");

export interface FieldDef {
  env: string;
  label: string;
  secret?: boolean;
  /** از فیلدهای اصلی «جایگزینی API» (اعتبارنامه) */
  core?: boolean;
  pattern: RegExp;
  hint: string;
  get: () => string;
  set: (v: string) => void;
}

const URL_RE = /^https?:\/\/[^\s"'`$\\]+$/;
const SECRET_RE = /^[^\s"'`$\\]{8,400}$/;
const ID_RE = /^[A-Za-z0-9@._-]{1,128}$/;
const NAME_RE = /^[A-Za-z0-9._ -]{1,64}$/;
const LIST_RE = /^[a-z0-9_,-]{1,200}$/;
const noSlash = (v: string) => v.replace(/\/+$/, "");

const f = (def: FieldDef): FieldDef => def;
export const FIELDS: Record<string, FieldDef[]> = {
  virtualizor: [
    f({ env: "VIRT_URL", label: "آدرس پنل", core: true, pattern: URL_RE, hint: "مثل https://panel.example.com:4085", get: () => config.virt.url, set: (v) => (config.virt.url = noSlash(v)) }),
    f({ env: "VIRT_API_KEY", label: "API Key", secret: true, core: true, pattern: SECRET_RE, hint: "کلید Admin API", get: () => config.virt.apiKey, set: (v) => (config.virt.apiKey = v) }),
    f({ env: "VIRT_API_PASS", label: "API Pass", secret: true, core: true, pattern: SECRET_RE, hint: "رمز Admin API", get: () => config.virt.apiPass, set: (v) => (config.virt.apiPass = v) }),
    f({ env: "VIRT_INSECURE_TLS", label: "گواهی self-signed", pattern: /^[01]$/, hint: "1 = بپذیر، 0 = سخت‌گیر", get: () => (config.virt.insecureTls ? "1" : "0"), set: (v) => (config.virt.insecureTls = v === "1") }),
  ],
  cgi: [
    f({ env: "CGI_APP_CRED_ID", label: "Application Credential ID", core: true, pattern: /^[A-Za-z0-9-]{8,64}$/, hint: "شناسه‌ی Application Credential (Horizon)", get: () => config.cgi.credId, set: (v) => (config.cgi.credId = v) }),
    f({ env: "CGI_APP_CRED_SECRET", label: "Credential Secret", secret: true, core: true, pattern: SECRET_RE, hint: "Secret (فقط یک‌بار نمایش داده می‌شود)", get: () => config.cgi.credSecret, set: (v) => (config.cgi.credSecret = v) }),
    f({ env: "CGI_AUTH_URL", label: "آدرس Keystone", core: true, pattern: URL_RE, hint: "مثل https://os-api.hostvds.com/identity/v3", get: () => config.cgi.authUrl, set: (v) => (config.cgi.authUrl = noSlash(v)) }),
    f({ env: "CGI_SECURITY_GROUP", label: "گروه امنیتی", pattern: NAME_RE, hint: "نام گروه با ورودی/خروجی باز", get: () => config.cgi.securityGroup, set: (v) => (config.cgi.securityGroup = v) }),
    f({ env: "CGI_REGION", label: "ریجن پیش‌فرض", pattern: ID_RE, hint: "مثل eu-north3", get: () => config.cgi.region, set: (v) => (config.cgi.region = v) }),
  ],
  h3c: [
    f({ env: "H3C_USERNAME", label: "نام کاربری API", core: true, pattern: ID_RE, hint: "OS_USERNAME", get: () => config.h3c.username, set: (v) => (config.h3c.username = v) }),
    f({ env: "H3C_PASSWORD", label: "رمز API", secret: true, core: true, pattern: SECRET_RE, hint: "رمز کاربر API", get: () => config.h3c.password, set: (v) => (config.h3c.password = v) }),
    f({ env: "H3C_PROJECT", label: "پروژه", core: true, pattern: NAME_RE, hint: "OS_PROJECT_ID (۳۲ کاراکتر) یا نام پروژه", get: () => config.h3c.project, set: (v) => (config.h3c.project = v) }),
    f({ env: "H3C_USER_DOMAIN", label: "دامنه‌ی کاربر", pattern: NAME_RE, hint: "معمولاً Default", get: () => config.h3c.userDomain, set: (v) => (config.h3c.userDomain = v) }),
    f({ env: "H3C_PROJECT_DOMAIN", label: "دامنه‌ی پروژه", pattern: NAME_RE, hint: "معمولاً Default", get: () => config.h3c.projectDomain, set: (v) => (config.h3c.projectDomain = v) }),
    f({ env: "H3C_AUTH_URL", label: "الگوی آدرس Keystone", pattern: URL_RE, hint: "با {code} برای کد ریجن؛ پیش‌فرض https://identity.api.os.{code}.3hcloud.com", get: () => config.h3c.authUrl, set: (v) => (config.h3c.authUrl = noSlash(v)) }),
    f({ env: "H3C_SECURITY_GROUP", label: "گروه امنیتی", pattern: NAME_RE, hint: "نام گروه با ورودی/خروجی باز", get: () => config.h3c.securityGroup, set: (v) => (config.h3c.securityGroup = v) }),
    f({ env: "H3C_NETWORK", label: "شبکه‌ی عمومی", pattern: NAME_RE, hint: "خالی = شبکه‌های router:external", get: () => config.h3c.network, set: (v) => (config.h3c.network = v) }),
    f({ env: "H3C_VOLUME_TYPE", label: "نوع دیسک", pattern: NAME_RE, hint: "نوع دیسک سیستم (Cinder)", get: () => config.h3c.volumeType, set: (v) => (config.h3c.volumeType = v) }),
  ],
  virtua: [
    f({ env: "VIRTUA_API_KEY", label: "API Key", secret: true, core: true, pattern: SECRET_RE, hint: "کلید API پنل Virtua", get: () => config.virtua.apiKey, set: (v) => (config.virtua.apiKey = v) }),
    f({ env: "VIRTUA_PROJECT", label: "UUID پروژه", pattern: /^[0-9a-fA-F-]{8,64}$/, hint: "خالی = اولین پروژه", get: () => config.virtua.project, set: (v) => (config.virtua.project = v) }),
    f({ env: "VIRTUA_PASSWORD_FIELD", label: "فیلد رمز root", pattern: /^[A-Za-z0-9_.]{1,64}$/, hint: "نام فیلد رمز در جزئیات سرور", get: () => config.virtua.passwordField, set: (v) => (config.virtua.passwordField = v) }),
  ],
  upcloud: [
    f({ env: "UPCLOUD_TOKEN", label: "توکن API", secret: true, core: true, pattern: SECRET_RE, hint: "توکن Hub (با پیشوند ucat_)", get: () => config.upcloud.token, set: (v) => (config.upcloud.token = v) }),
    f({ env: "UPCLOUD_ZONES", label: "زون‌های فروش", pattern: LIST_RE, hint: "مثل fi-hel1,de-fra1 (خالی = همه‌ی زون‌ها)", get: () => config.upcloud.zones.join(","), set: (v) => (config.upcloud.zones = v.split(",").map((x) => x.trim()).filter(Boolean)) }),
    f({ env: "UPCLOUD_PLAN_FILTER", label: "فیلتر نام پلن", pattern: /^[A-Za-z0-9^|_.\-()]{1,80}$/, hint: "regex روی نام پلن، مثل ^STARTER- (خالی = همه‌ی پلن‌ها)", get: () => config.upcloud.planFilter, set: (v) => (config.upcloud.planFilter = v) }),
    f({ env: "UPCLOUD_PASSWORD_MODE", label: "حالت رمز root", pattern: /^(userdata|api)$/, hint: "userdata یا api", get: () => config.upcloud.passwordMode, set: (v) => (config.upcloud.passwordMode = v as "api" | "userdata") }),
  ],
  xzone: [
    f({ env: "XZ_API_KEY", label: "API Key", secret: true, core: true, pattern: SECRET_RE, hint: "کلید rsk_… (Reseller API) با scopeهای read، orders، services، destructive", get: () => config.xzone.apiKey, set: (v) => (config.xzone.apiKey = v) }),
    f({ env: "XZ_LOCATIONS", label: "لوکیشن‌های فروش", pattern: LIST_RE, hint: "valueها جدا با کاما؛ خالی = همه", get: () => config.xzone.locations.join(","), set: (v) => (config.xzone.locations = v.split(",").map((x) => x.trim()).filter(Boolean)) }),
    f({ env: "XZ_SIGNING_SECRET", label: "Signing secret", secret: true, core: true, pattern: /^[0-9a-fA-F]{64}$/, hint: "۶۴ کاراکتر hex از reseller portal ← API Settings (غیر از کلید rsk_)", get: () => config.xzone.signingSecret, set: (v) => (config.xzone.signingSecret = v) }),
  ],
};
// دیتاسنترهای ایرانیِ سوار بر همان پنل Virtualizor: همان فیلدهای اتصال
for (const id of ["pishgaman", "respina", "fanava"]) FIELDS[id] = FIELDS.virtualizor!;

/** برای تست‌ها: تعریف فیلدهای یک دیتاسنتر دلخواه */
export const defineFields = (dcId: string, fields: FieldDef[]) => { FIELDS[dcId] = fields; };

export const fieldsOf = (dcId: string): FieldDef[] => FIELDS[dcId] ?? [];
export const coreFields = (dcId: string) => fieldsOf(dcId).filter((x) => x.core);

/** نمایش ایمن: راز فقط ۴ کاراکتر اول + طول؛ مقدار خالی = «—» */
export function mask(def: FieldDef, v = def.get()): string {
  if (!v) return "—";
  if (!def.secret) return v.length > 60 ? v.slice(0, 57) + "…" : v;
  return `${v.slice(0, 4)}••••••• (${v.length})`;
}

/** درست بودن مقدار ورودی (خالی فقط برای فیلدهای غیراصلی) */
export function validate(def: FieldDef, v: string): string | null {
  if (v === "" && !def.core) return null;
  if (v === "") return "این فیلد نمی‌تواند خالی باشد";
  return def.pattern.test(v) ? null : `فرمت نامعتبر — ${def.hint}`;
}

// ───────── ذخیره‌ی دائمی در .env.local ─────────
export const envFilePath = () => process.env.ENV_FILE || path.join(process.cwd(), ".env.local");
let chain: Promise<unknown> = Promise.resolve();

/** کلیدها را در فایل env جایگزین/اضافه می‌کند (اتمیک؛ بقیه‌ی خطوط دست‌نخورده). مقدارهای نامجاز قبلاً با pattern رد شده‌اند. */
export function persistEnv(entries: Record<string, string>, file = envFilePath()): { ok: boolean; error?: string } {
  try {
    for (const [k, v] of Object.entries(entries)) if (!/^[A-Z][A-Z0-9_]*$/.test(k) || /["\n\r`$\\]/.test(v)) throw new Error(`مقدار/کلید نامعتبر برای ${k}`);
    const old = existsSync(file) ? readFileSync(file, "utf8") : "";
    let lines = old.split("\n");
    if (lines.length && lines[lines.length - 1] === "") lines.pop();
    for (const [k, v] of Object.entries(entries)) {
      lines = lines.filter((l) => !l.startsWith(`${k}=`));
      lines.push(`${k}="${v}"`);
    }
    const data = lines.join("\n") + "\n";
    const tmp = `${file}.tmp${process.pid}`;
    try {
      writeFileSync(tmp, data, { mode: 0o600 });
      renameSync(tmp, file);
    } catch {
      writeFileSync(file, data, { mode: 0o600 }); // اگر ساخت فایل کنار آن مجاز نیست، همان فایل را بازنویسی کن
    }
    try { chmodSync(file, 0o600); } catch { /* */ }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function resetSessionsOf(dcId: string) {
  try {
    if (dcId === "cgi") (await import("@/datacenters/cgi/http")).resetSession();
    else if (dcId === "h3c") (await import("@/datacenters/h3c/http")).resetSession();
  } catch (e) {
    log.error("resetSession", e);
  }
}

function applyAll(dcId: string, values: Record<string, string>) {
  for (const def of fieldsOf(dcId)) if (def.env in values) { def.set(values[def.env]!); process.env[def.env] = values[def.env]!; }
}

export interface ApplyResult { ok: boolean; saved: boolean; persisted: boolean; tested: boolean; detail: string; ms?: number }

/**
 * مقدارهای جدید را اعمال، با health() تست و فقط در صورت موفقیت ذخیره می‌کند.
 * اگر دیتاسنتر هنوز کامل تنظیم نشده باشد تست ممکن نیست ← ذخیره می‌شود (tested=false).
 * force=true: حتی با تست ناموفق ذخیره می‌کند.
 */
export async function applyAndVerify(dcId: string, values: Record<string, string>, force = false): Promise<ApplyResult> {
  const run = async (): Promise<ApplyResult> => {
    const p = getDatacenter(dcId);
    const defs = fieldsOf(dcId);
    if (!p || !defs.length) return { ok: false, saved: false, persisted: false, tested: false, detail: "دیتاسنتر نامعتبر" };
    const old: Record<string, string> = Object.fromEntries(defs.filter((d) => d.env in values).map((d) => [d.env, d.get()]));
    applyAll(dcId, values);
    await resetSessionsOf(dcId);

    let tested = false;
    let h: { ok: boolean; detail: string; ms?: number } = { ok: true, detail: "ذخیره شد (دیتاسنتر هنوز کامل تنظیم نشده؛ تست ممکن نیست)" };
    if (p.isConfigured()) {
      tested = true;
      h = await p.health().catch((e) => ({ ok: false, detail: e instanceof Error ? e.message : String(e) }));
    }
    if (!h.ok && !force) {
      applyAll(dcId, old); // برگرداندن مقدارهای قبلی
      await resetSessionsOf(dcId);
      return { ok: false, saved: false, persisted: false, tested, detail: h.detail, ms: h.ms };
    }
    const w = persistEnv(values);
    if (!w.ok) log.error("persist failed", w.error);
    return { ok: h.ok, saved: true, persisted: w.ok, tested, detail: h.detail + (w.ok ? "" : `\n⚠️ در فایل ذخیره نشد (${w.error}); با ری‌استارت برمی‌گردد`), ms: h.ms };
  };
  const r = chain.then(run, run); // ذخیره‌ها پشت‌سرهم (جلوگیری از نوشتن هم‌زمان فایل)
  chain = r.catch(() => undefined);
  return r;
}

/** حذف همه‌ی فیلدهای اصلی ← دیتاسنتر «تنظیم‌نشده» می‌شود و از منوی خرید می‌افتد (سرویس‌های موجود حذف نمی‌شوند) */
export async function clearCredentials(dcId: string): Promise<ApplyResult> {
  const values = Object.fromEntries(coreFields(dcId).map((d) => [d.env, ""]));
  return applyAndVerify(dcId, values, true);
}

// ───────── بروزرسانی کاتالوگ ─────────
function summarize(r: unknown): string {
  if (!r || typeof r !== "object") return String(r ?? "انجام شد");
  return Object.entries(r as Record<string, unknown>)
    .map(([k, v]) => {
      if (Array.isArray(v)) return `${k}: ${v.length}`;
      if (v && typeof v === "object") return `${k}: ` + Object.entries(v as Record<string, unknown>).map(([a, b]) => `${a}=${Array.isArray(b) ? b.length : typeof b === "object" ? "…" : b}`).join(" ");
      return `${k}: ${v}`;
    })
    .join("\n");
}

export async function refreshCatalog(dcId: string): Promise<string> {
  switch (dcId) {
    case "cgi": return summarize(await (await import("@/datacenters/cgi/seed")).seedCatalog());
    case "h3c": return summarize(await (await import("@/datacenters/h3c/seed")).seedCatalog());
    case "virtua": return summarize(await (await import("@/datacenters/virtua/seed")).seedCatalog());
    case "upcloud": return summarize(await (await import("@/datacenters/upcloud/seed")).seedCatalog());
    case "xzone": return summarize(await (await import("@/datacenters/xzone/seed")).seedCatalog());
    case "virtualizor": return summarize(await (await import("@/lib/provider")).importPanelPlans());
    default: throw new Error("بروزرسانی کاتالوگ برای این دیتاسنتر تعریف نشده");
  }
}
