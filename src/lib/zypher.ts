import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "./config";

/** کلاینت درگاه کریپتوی Zypher — https://zypher.exchange/docs */
export interface ZypherInvoice {
  id: string;
  orderId: string | null;
  status: "PENDING" | "CONFIRMING" | "PAID" | "OVERPAID" | "UNDERPAID" | "EXPIRED";
  fiatAmount: string | null;
  fiatCurrency: string | null;
  paymentUrl: string;
}

const hmac = (data: string) => createHmac("sha256", config.zypher.apiSecret).update(data).digest("hex");

export const zypherConfigured = () => !!(config.zypher.apiKey && config.zypher.apiSecret);
/** کلید آزمایشی: پرداخت‌ها شبیه‌سازی می‌شوند و پول واقعی ندارند */
export const zypherTestMode = () => config.zypher.apiKey.startsWith("test_");

async function call<T>(method: "GET" | "POST", path: string, body = ""): Promise<T> {
  const url = new URL(config.zypher.baseUrl + path);
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await fetch(url, {
    method,
    headers: {
      "X-API-Key": config.zypher.apiKey,
      "X-API-Timestamp": ts,
      "X-API-Sign": hmac(`${ts}.${method}.${url.pathname}${url.search}.${body}`),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body || undefined,
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) throw new Error(`Zypher ${method} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

/** مهلت پرداخت فاکتور کریپتو */
export const INVOICE_SECONDS = 3600;

export const createInvoice = (i: { fiatAmount: string; orderId: string }) =>
  call<ZypherInvoice>("POST", "/v1/invoice", JSON.stringify({ fiatAmount: i.fiatAmount, fiatCurrency: "USD", orderId: i.orderId, expiresIn: INVOICE_SECONDS }));

export const getInvoice = (id: string) => call<ZypherInvoice>("GET", `/v1/invoice/${encodeURIComponent(id)}`);

/** آدرس کامل صفحه‌ی پرداخت */
export const payUrl = (paymentUrl: string) => new URL(paymentUrl, config.zypher.baseUrl).href;

export function verifyWebhook(rawBody: string, signature: string | null): boolean {
  if (!config.zypher.apiSecret) return false;
  const a = Buffer.from(signature ?? "");
  const b = Buffer.from(hmac(rawBody));
  return a.length === b.length && timingSafeEqual(a, b);
}
