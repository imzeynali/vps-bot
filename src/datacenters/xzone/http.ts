import { createHash, createHmac, randomBytes } from "node:crypto";
import { config } from "@/core";

export type XzErrorKind = "config" | "auth" | "network" | "http" | "build" | "rate";

export class XzError extends Error {
  constructor(
    message: string,
    readonly kind: XzErrorKind,
    readonly status = 0,
    readonly code?: string, // code ماشینی API (مثل LOCATION_SOLD_OUT)
    /** پیام مناسب نمایش به کاربر نهایی (در متن بازگشت وجه می‌آید) */
    public userHint?: string,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "XzError";
  }
}

export const isConfigured = () => !!config.xzone.apiKey;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Json = Record<string, any>;

// ───────── سهمیه‌ی ساعتی کلید (از هدرهای X-RateLimit-*؛ هر درخواست، حتی ردشده، حساب می‌شود) ─────────
export interface RateInfo { limit: number | null; remaining: number | null; reset: number | null; at: number }
const g = globalThis as unknown as { __xzRate?: RateInfo; __xzOrders?: number[] };
export const rateInfo = (): RateInfo => (g.__xzRate ??= { limit: null, remaining: null, reset: null, at: 0 });
function noteRate(h: Headers) {
  const num = (k: string) => (h.get(k) != null && Number.isFinite(Number(h.get(k))) ? Number(h.get(k)) : null);
  const r = rateInfo();
  const remaining = num("x-ratelimit-remaining");
  if (remaining != null) { r.remaining = remaining; r.limit = num("x-ratelimit-limit") ?? r.limit; r.reset = num("x-ratelimit-reset") ?? r.reset; r.at = Date.now(); }
}

/** سقف سفارش: حداکثر ordersPer15Min سفارش در پنجره‌ی ۱۵ دقیقه؛ تا maxWaitMs منتظر جا می‌ماند و وگرنه خطای «ظرفیت» می‌دهد */
export async function acquireOrderSlot(maxWaitMs = 240_000): Promise<void> {
  const WINDOW = 15 * 60_000;
  const end = Date.now() + maxWaitMs;
  for (;;) {
    const list = (g.__xzOrders ??= []);
    while (list.length && Date.now() - list[0]! > WINDOW) list.shift();
    if (list.length < config.xzone.ordersPer15Min) { list.push(Date.now()); return; }
    const wait = list[0]! + WINDOW - Date.now() + 200;
    if (Date.now() + wait > end) throw new XzError(`سقف سفارش X-Zone (${config.xzone.ordersPer15Min} در ۱۵ دقیقه) پر است`, "build", 429, "ORDER_RATE", "ظرفیت این لوکیشن موقتاً تکمیل است.");
    await sleep(Math.min(wait, 5000));
  }
}
export const ordersInWindow = () => (g.__xzOrders ?? []).filter((t) => Date.now() - t <= 15 * 60_000).length;

export interface CallOpts {
  body?: unknown;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  /** درخواست idempotent (مثل POST /orders با externalOrderId): روی خطای گذرا تکرار می‌شود (هر تلاش دوباره امضا می‌شود) */
  safeRetry?: boolean;
}

const HINT_CAPACITY = new Set(["LOCATION_SOLD_OUT", "NO_CAPACITY", "PRODUCT_UNAVAILABLE", "SOLD_OUT", "LOCATION_UNAVAILABLE", "NO_STOCK", "OUT_OF_STOCK"]);
function hintOf(code: string | undefined, msg: string): string | undefined {
  if (code && HINT_CAPACITY.has(code)) return "ظرفیت این لوکیشن موقتاً تکمیل است.";
  if (/credit|balance|funds|insufficient|payment/i.test(msg)) return "ظرفیت این لوکیشن موقتاً در دسترس نیست.";
  return undefined;
}

// ───────── امضای V2 (فقط POST/PUT/PATCH/DELETE؛ GET امضا نمی‌شود) ─────────
/**
 * رشته‌ی امضا: ۶ فیلد با LF، بدون LF پایانی:
 *   v2 \n timestamp \n nonce \n METHOD \n /api/v1/reseller<path><?query> \n sha256hex(body)
 * HMAC-SHA256 با «signing secret» (نه API key) ← hex ← هدر `X-Reseller-Signature-V2: hmac-sha256=<hex>`.
 */
export function signV2(secret: string, method: string, signedPath: string, body: string, timestamp: string, nonce: string): string {
  const bodyHash = createHash("sha256").update(body, "utf8").digest("hex");
  const toSign = ["v2", timestamp, nonce, method.toUpperCase(), signedPath, bodyHash].join("\n");
  return "hmac-sha256=" + createHmac("sha256", secret).update(toSign, "utf8").digest("hex");
}
const SIGNED = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/** مسیر پایه‌ی API (بخش path از XZ_API_URL، مثلاً /api/v1/reseller) که در رشته‌ی امضا قبل از مسیر می‌آید */
const basePath = () => new URL(config.xzone.apiUrl).pathname.replace(/\/+$/, "");

/**
 * درخواست به Reseller API: «Authorization: Bearer rsk_…». پاسخ‌ها پاکت {success,data} دارند؛ `data` برگردانده می‌شود.
 * درخواست‌های تغییردهنده با HMAC-SHA256 (V2) امضا می‌شوند؛ هر تلاش (حتی تکرار) timestamp و nonce تازه می‌گیرد.
 * GET روی 5xx/429/قطع شبکه تا دو بار (با Retry-After) تکرار می‌شود. عملیات پولی (POST /orders بدون externalOrderId) هرگز خودکار تکرار نمی‌شود.
 */
export async function call<T = Json>(method: string, path: string, opts: CallOpts = {}): Promise<T> {
  if (!isConfigured()) throw new XzError("XZ_API_KEY تنظیم نشده", "config");
  const signed = SIGNED.has(method.toUpperCase());
  if (signed && !config.xzone.signingSecret) throw new XzError("XZ_SIGNING_SECRET تنظیم نشده (Signing secret از reseller portal ← API Settings؛ برای هر درخواست تغییردهنده لازم است)", "config");
  const retriable = method === "GET" || opts.safeRetry === true;
  const qs = opts.query ? "?" + new URLSearchParams(opts.query).toString() : "";
  // بدنه یک‌بار سریالایز می‌شود و همان بایت‌ها هش و ارسال می‌شوند
  const bodyStr = opts.body !== undefined ? JSON.stringify(opts.body) : "";
  for (let attempt = 0; ; attempt++) {
    let r: Response;
    const sigHeaders: Record<string, string> = {};
    if (signed) {
      const ts = String(Math.floor(Date.now() / 1000));
      const nonce = randomBytes(16).toString("hex");
      sigHeaders["X-Reseller-Timestamp"] = ts;
      sigHeaders["X-Reseller-Nonce"] = nonce;
      sigHeaders["X-Reseller-Signature-V2"] = signV2(config.xzone.signingSecret, method, basePath() + path + qs, bodyStr, ts, nonce);
    }
    try {
      r = await fetch(config.xzone.apiUrl + path + qs, {
        method,
        headers: {
          Authorization: `Bearer ${config.xzone.apiKey}`,
          Accept: "application/json",
          ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...sigHeaders,
          ...opts.headers,
        },
        body: opts.body !== undefined ? bodyStr : undefined,
        signal: AbortSignal.timeout(config.xzone.timeoutMs),
      });
    } catch (e) {
      if (retriable && attempt < 2) { await sleep(500 * 2 ** attempt + Math.random() * 300); continue; }
      throw new XzError("ارتباط با X-Zone برقرار نشد: " + (e instanceof Error ? e.message : e), "network");
    }
    noteRate(r.headers);
    const retryAfter = Number(r.headers.get("retry-after")) || undefined;
    if (retriable && [429, 500, 502, 503].includes(r.status) && attempt < 2 && !(r.status === 502 && method === "POST")) {
      await sleep(Math.min((retryAfter ?? 0) * 1000 || 500 * 2 ** attempt, 8000) + Math.random() * 300);
      continue;
    }
    const text = await r.text();
    let json: Json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { /* پاسخ غیر JSON */ }
    if (r.status >= 200 && r.status < 300 && json.success !== false) {
      const data = (json.data ?? json) as T & Json;
      // وضعیت HTTP (201 ساخت / 200 تکرار idempotent) را برای تشخیص در اختیار بگذار
      if (data && typeof data === "object") Object.defineProperty(data, "__status", { value: r.status, enumerable: false });
      return data as T;
    }
    const errObj = json.error && typeof json.error === "object" ? (json.error as Json) : null;
    const code = json.code ? String(json.code) : errObj?.code ? String(errObj.code) : undefined;
    const msg = (errObj ? String(errObj.message ?? "") : String(json.error ?? json.message ?? "")) || (Object.keys(json).length ? "" : text.replace(/\s+/g, " ").slice(0, 160));
    const dets = Array.isArray(json.details) ? json.details : Array.isArray(errObj?.details) ? (errObj!.details as Json[]) : [];
    const detail = dets.length ? ` (${dets.map((d: Json) => `${d.field}: ${d.message}`).join("؛ ").slice(0, 160)})` : "";
    if (r.status === 401) {
      const hintSig = /signature|nonce|timestamp/i.test(msg) ? " — Signing secret/ساعت سرور را بررسی کنید" : /invalid api key/i.test(msg) ? " — API key (rsk_…) یا فعال‌بودن پروفایل reseller را بررسی کنید" : "";
      throw new XzError(`احراز هویت X-Zone رد شد (HTTP 401)${msg ? ": " + msg : ""}${hintSig}`, "auth", 401, code);
    }
    if (r.status === 403 && /scope/i.test(`${code ?? ""} ${msg}`)) throw new XzError(`کلید X-Zone دسترسی لازم را ندارد (${json.scope ?? msg}); کلید جدید با scopeهای read, orders, services, destructive بسازید`, "config", 403, code ?? "SCOPE_REQUIRED");
    if (r.status === 403 && /allowlist|\bIP\b/i.test(msg)) throw new XzError(`X-Zone: IP این سرور در لیست مجاز کلید نیست: ${msg}`, "auth", 403, code);
    if (r.status === 429) throw new XzError(`${method} ${path} → HTTP 429 [${code ?? "RATE_LIMITED"}]${msg ? ": " + msg : ""}`, "rate", 429, code, undefined, retryAfter);
    // 502 روی POST /orders: پرداخت شده ولی ساخت ناموفق — تکرار نکنید؛ orderId در data است
    const orderId = json.data?.orderId ?? json.orderId;
    const extra = r.status === 502 && orderId ? ` (orderId ${orderId})` : "";
    throw new XzError(`${method} ${path} → HTTP ${r.status}${code ? ` [${code}]` : ""}${msg ? ": " + msg : ""}${detail}${extra}`, "http", r.status, code, hintOf(code, msg), retryAfter);
  }
}

// ───────── کمک‌کننده‌های تجزیه (نام کلیدها تحمل‌پذیر است) ─────────
export const arr = (j: Json, ...keys: string[]): Json[] => {
  for (const k of keys) if (Array.isArray(j?.[k])) return j[k];
  return Array.isArray(j) ? (j as unknown as Json[]) : [];
};

/** سرویس X-Zone (GET /services/{id}): status = pending | pending_payment | installing | active | suspended | provisioning_failed | cancelled | terminated | fraud */
export interface VpsInfo { id: string; status: string; ip: string | null; hostname: string | null; location: string | null; raw: Json }
export function vpsInfo(j: Json): VpsInfo {
  const v = (j.service ?? j) as Json;
  const ip = v.serverIp ?? v.server_ip ?? v.ip ?? v.primaryIp;
  return {
    id: String(v.serviceId ?? v.id ?? ""), status: String(v.status ?? ""),
    ip: ip ? String(ip) : null, hostname: v.hostname ? String(v.hostname) : null, location: v.serverLocation ? String(v.serverLocation) : null, raw: v,
  };
}
export async function getVps(id: string): Promise<VpsInfo | null> {
  try { return vpsInfo(await call("GET", `/services/${id}`)); }
  catch (e) { if (e instanceof XzError && e.kind === "http" && e.status === 404) return null; throw e; }
}

/** ایمیج سیستم‌عامل از osImages محصول: key مثل «ubuntu-24.04» ← اولین نامِ مطابق (بدون desktop/gpu/cuda) */
export function osKeyRegex(key: string): RegExp {
  const m = /^([a-z]+)-(\d+(?:\.\d+)?)$/i.exec(key);
  if (!m) return new RegExp(key.replace(/[^a-z0-9]+/gi, "[^a-z0-9]*"), "i");
  return new RegExp(`${m[1]}[^0-9]*${m[2]!.replace(".", "\\.")}`, "i");
}
const imgName = (i: Json) => String(i.name ?? "");
export function pickImage(list: Json[], key: string): Json | null {
  // ابتدا نام دقیق ایمیج (بدون حساسیت به حروف)؛ بعد کلید الگوی قدیمی مثل ubuntu-24.04
  const exact = list.find((i) => imgName(i).toLowerCase() === key.toLowerCase() && i.orderable !== false);
  if (exact) return exact;
  const re = osKeyRegex(key);
  return list.find((i) => re.test(imgName(i)) && !/desktop|gpu|nvidia|cuda|minimal|windows/i.test(imgName(i)) && i.orderable !== false) ?? null;
}
