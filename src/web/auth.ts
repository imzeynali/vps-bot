import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { config, query, queryOne } from "@/core";

/**
 * احراز هویت پنل وب — فقط با تلگرام و فقط برای شناسه‌های عددی ADMIN_IDS:
 *  ۱) مرورگر درخواست ورود می‌سازد (id عمومی + راز تصادفی در کوکی HttpOnly)
 *  ۲) ادمین لینک t.me/<bot>?start=wl_<id> را باز می‌کند؛ ربات شناسه‌ی عددی او را با ADMIN_IDS می‌سنجد و با دکمه‌ی «تأیید» می‌پرسد
 *  ۳) مرورگر (دارنده‌ی راز) نشست می‌گیرد. لینک تنها (بدون کوکی) هیچ‌چیز نمی‌دهد.
 * توکن‌ها فقط به‌صورت هش در دیتابیس‌اند. ادمین بودن در هر درخواست دوباره از ADMIN_IDS بررسی می‌شود.
 */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const LOGIN_TTL_MS = 5 * 60_000;
export const SESSION_TTL_MS = 12 * 3600_000;
export const webEnabled = () => process.env.ADMIN_WEB !== "0";

const secure = () => (process.env.APP_URL ?? "").startsWith("https://");
const SESSION_COOKIE = () => (secure() ? "__Host-adm_session" : "adm_session");
const LOGIN_COOKIE = () => (secure() ? "__Host-adm_login" : "adm_login");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const safeEq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cookieOpts = (maxAgeSec: number) => ({ httpOnly: true, secure: secure(), sameSite: "strict" as const, path: "/", maxAge: maxAgeSec });

// ── محدودیت نرخ ساده (در حافظه) ──
const hits = new Map<string, number[]>();
export function rateOk(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) return false;
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return true;
}

export async function clientInfo(): Promise<{ ip: string; ua: string }> {
  const h = await headers();
  // nginx مقدار X-Real-IP را خودش از آدرس اتصال می‌گذارد (قابل جعل توسط کلاینت نیست)
  const ip = (h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",").pop() ?? "unknown").trim().slice(0, 64);
  return { ip, ua: (h.get("user-agent") ?? "").slice(0, 200) };
}

/** درخواست‌های تغییردهنده فقط از خود سایت: Origin باید با Host یکی باشد */
export async function assertSameOrigin(req: Request) {
  if (req.method === "GET" || req.method === "HEAD") return;
  const h = await headers();
  const origin = req.headers.get("origin");
  const host = h.get("x-forwarded-host") ?? h.get("host");
  let ok = false;
  try {
    ok = !!origin && !!host && new URL(origin).host === host;
  } catch {}
  if (!ok) throw new HttpError(403, "درخواست نامعتبر (origin)");
}

// ── ورود ──
export async function startLogin(): Promise<{ id: string; expiresAt: number }> {
  const { ip, ua } = await clientInfo();
  if (!rateOk(`login:${ip}`, 8, 10 * 60_000)) throw new HttpError(429, "تعداد درخواست زیاد است؛ چند دقیقه بعد دوباره تلاش کنید.");
  await query("DELETE FROM admin_login_requests WHERE expires_at < now() - interval '1 hour'");
  await query("DELETE FROM admin_sessions WHERE expires_at < now()");
  const pending = (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM admin_login_requests WHERE status='pending' AND expires_at > now()"))!.n;
  if (pending >= 50) throw new HttpError(429, "درخواست‌های ورود زیاد است؛ بعداً تلاش کنید.");
  const id = randomBytes(16).toString("hex");
  const secret = randomBytes(32).toString("hex");
  const expiresAt = Date.now() + LOGIN_TTL_MS;
  await query("INSERT INTO admin_login_requests (id, secret_hash, ip, ua, expires_at) VALUES ($1,$2,$3,$4,$5)", [id, sha(secret), ip, ua, new Date(expiresAt)]);
  (await cookies()).set(LOGIN_COOKIE(), `${id}.${secret}`, cookieOpts(LOGIN_TTL_MS / 1000));
  return { id, expiresAt };
}

export type PollState = "pending" | "approved" | "denied" | "expired" | "invalid";
export async function pollLogin(): Promise<PollState> {
  const jar = await cookies();
  const raw = jar.get(LOGIN_COOKIE())?.value ?? "";
  const [id, secret] = raw.split(".");
  if (!id || !secret || !/^[a-f0-9]{32}$/.test(id) || !/^[a-f0-9]{64}$/.test(secret)) return "invalid";
  const r = await queryOne<{ secret_hash: string; status: string; admin_id: number | null; expired: boolean }>(
    "SELECT secret_hash, status, admin_id, (expires_at < now()) AS expired FROM admin_login_requests WHERE id=$1",
    [id],
  );
  if (!r || !safeEq(r.secret_hash, sha(secret))) return "invalid";
  if (r.status === "denied") return "denied";
  if (r.status === "used") return "invalid";
  if (r.expired) return "expired";
  if (r.status !== "approved") return "pending";
  const used = await queryOne<{ admin_id: number }>("UPDATE admin_login_requests SET status='used' WHERE id=$1 AND status='approved' RETURNING admin_id", [id]);
  if (!used || !config.admins.includes(Number(used.admin_id))) return "invalid";
  const { ip, ua } = await clientInfo();
  const token = randomBytes(32).toString("hex");
  await query("INSERT INTO admin_sessions (id_hash, admin_id, ip, ua, expires_at) VALUES ($1,$2,$3,$4,$5)", [sha(token), used.admin_id, ip, ua, new Date(Date.now() + SESSION_TTL_MS)]);
  jar.set(SESSION_COOKIE(), token, cookieOpts(SESSION_TTL_MS / 1000));
  jar.delete(LOGIN_COOKIE());
  await audit(Number(used.admin_id), "login", null, { ua }, ip);
  return "approved";
}

// ── نشست ──
export interface Session { adminId: number; hash: string }
export async function getSession(): Promise<Session | null> {
  if (!webEnabled()) return null;
  const token = (await cookies()).get(SESSION_COOKIE())?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const hash = sha(token);
  const r = await queryOne<{ admin_id: number; stale: boolean }>(
    "SELECT admin_id, (last_seen < now() - interval '1 minute') AS stale FROM admin_sessions WHERE id_hash=$1 AND expires_at > now()",
    [hash],
  );
  if (!r || !config.admins.includes(Number(r.admin_id))) return null;
  if (r.stale) await query("UPDATE admin_sessions SET last_seen=now() WHERE id_hash=$1", [hash]);
  return { adminId: Number(r.admin_id), hash };
}

export async function requireSession(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/admin/login");
  return s;
}

export async function logout(all = false) {
  const s = await getSession();
  if (s) await query(all ? "DELETE FROM admin_sessions WHERE admin_id=$1" : "DELETE FROM admin_sessions WHERE id_hash=$2 AND admin_id=$1", [s.adminId, ...(all ? [] : [s.hash])]);
  (await cookies()).delete(SESSION_COOKIE());
}

export async function audit(adminId: number, action: string, target: string | null, detail: Record<string, unknown> | null = null, ip?: string) {
  const where = ip ?? (await clientInfo().catch(() => ({ ip: "" }))).ip;
  await query("INSERT INTO admin_audit (admin_id, action, target, detail, ip) VALUES ($1,$2,$3,$4,$5)", [adminId, action, target, detail ? JSON.stringify(detail) : null, where]).catch(() => {});
}
