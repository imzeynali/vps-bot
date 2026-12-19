import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { config, query, queryOne } from "@/core";
import { verifyInitData } from "./telegram";

/**
 * احراز هویت پنل مدیریت — فقط مینی‌اپ تلگرام و فقط برای شناسه‌های عددی ADMIN_IDS:
 *  ۱) ادمین دکمه‌ی «پنل مدیریت» را در ربات می‌زند؛ تلگرام مینی‌اپ را همراه initData امضاشده باز می‌کند
 *  ۲) سرور امضای initData را با توکن ربات می‌سنجد (جعل‌ناپذیر) و شناسه‌ی عددی کاربر را با ADMIN_IDS تطبیق می‌دهد
 *  ۳) فقط در صورت موفقیت نشست (کوکی HttpOnly) صادر می‌شود. باز کردن آدرس در مرورگر معمولی هیچ دسترسی‌ای نمی‌دهد.
 * توکن‌ها فقط به‌صورت هش در دیتابیس‌اند. ادمین بودن در هر درخواست دوباره از ADMIN_IDS بررسی می‌شود.
 */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const SESSION_TTL_MS = 8 * 3600_000;
const MAX_SESSIONS_PER_ADMIN = 10;
export const webEnabled = () => process.env.ADMIN_WEB !== "0";

const secure = () => (process.env.APP_URL ?? "").startsWith("https://");
const SESSION_COOKIE = () => (secure() ? "__Host-adm_session" : "adm_session");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
// تلگرام وب (web.telegram.org) مینی‌اپ را داخل iframe باز می‌کند؛ برای آن کوکی باید SameSite=None + Partitioned باشد.
// امنیت درخواست‌های تغییردهنده را assertSameOrigin (Origin == Host) تأمین می‌کند.
const cookieOpts = (maxAgeSec: number) =>
  secure()
    ? { httpOnly: true, secure: true, sameSite: "none" as const, partitioned: true, path: "/", maxAge: maxAgeSec }
    : { httpOnly: true, secure: false, sameSite: "lax" as const, path: "/", maxAge: maxAgeSec };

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

// ── ورود با مینی‌اپ تلگرام ──
export type LoginState = "ok" | "denied" | "expired";
export async function miniAppLogin(initData: string): Promise<LoginState> {
  const { ip, ua } = await clientInfo();
  if (!rateOk(`login:${ip}`, 20, 10 * 60_000)) throw new HttpError(429, "تعداد درخواست زیاد است؛ چند دقیقه بعد دوباره تلاش کنید.");
  const r = verifyInitData(initData, config.botToken);
  if (!r.ok) return r.reason === "expired" ? "expired" : "denied";
  if (r.user.is_bot || !config.admins.includes(r.user.id)) return "denied";

  await query("DELETE FROM admin_sessions WHERE expires_at < now()");
  // سقف نشست همزمان هر ادمین: قدیمی‌ترین‌ها حذف می‌شوند
  await query(
    "DELETE FROM admin_sessions WHERE admin_id=$1 AND id_hash NOT IN (SELECT id_hash FROM admin_sessions WHERE admin_id=$1 ORDER BY created_at DESC LIMIT $2)",
    [r.user.id, MAX_SESSIONS_PER_ADMIN - 1],
  );
  const token = randomBytes(32).toString("hex");
  await query("INSERT INTO admin_sessions (id_hash, admin_id, ip, ua, expires_at) VALUES ($1,$2,$3,$4,$5)", [sha(token), r.user.id, ip, ua, new Date(Date.now() + SESSION_TTL_MS)]);
  (await cookies()).set(SESSION_COOKIE(), token, cookieOpts(SESSION_TTL_MS / 1000));
  await audit(r.user.id, "login", null, { via: "miniapp", ua }, ip);
  return "ok";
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
