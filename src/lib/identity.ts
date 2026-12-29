import { config } from "./config";
import { query, queryOne } from "./db";
import { normalizeDigits } from "@/bot/helpers";

/** دیتاسنترهایی که خریدشان احراز هویت لازم دارد */
export const KYC_DATACENTERS = ["pishgaman", "respina", "fanava"];
/** سقف استعلام هر کاربر در ۲۴ ساعت (هر استعلام زحل هزینه دارد و جلوی آزمون‌وخطا را می‌گیرد) */
export const MAX_ATTEMPTS = 5;

export async function isVerified(userId: number): Promise<boolean> {
  return !!(await queryOne("SELECT 1 FROM user_identity WHERE user_id=$1 AND verified_at IS NOT NULL", [userId]));
}

/** خرید سرور ایران و کارت‌به‌کارت: کاربر احرازشده، یا ادمین (ADMIN_IDS) که معاف است */
export async function passesKyc(userId: number): Promise<boolean> {
  return config.admins.includes(userId) || isVerified(userId);
}

/** یک استعلام را اتمیک رزرو می‌کند؛ false = سقف امروز پر شده */
export async function claimAttempt(userId: number): Promise<boolean> {
  return !!(await queryOne(
    `INSERT INTO user_identity AS i (user_id, attempts, window_start) VALUES ($1, 1, now())
     ON CONFLICT (user_id) DO UPDATE SET
       attempts     = CASE WHEN i.window_start < now() - interval '24 hours' THEN 1 ELSE i.attempts + 1 END,
       window_start = CASE WHEN i.window_start < now() - interval '24 hours' THEN now() ELSE i.window_start END
     WHERE i.window_start < now() - interval '24 hours' OR i.attempts < $2
     RETURNING user_id`,
    [userId, MAX_ATTEMPTS],
  ));
}

/** استعلامی که به‌خاطر قطعی سرویس انجام نشد از سهمیه کم نمی‌شود */
export async function refundAttempt(userId: number) {
  await query("UPDATE user_identity SET attempts = GREATEST(attempts - 1, 0) WHERE user_id=$1", [userId]);
}

export interface Identity { first: string; last: string; nationalCode: string; mobile: string }

export async function saveVerified(userId: number, i: Identity) {
  await query(
    "UPDATE user_identity SET first_name=$2, last_name=$3, national_code=$4, mobile=$5, verified_at=now() WHERE user_id=$1",
    [userId, i.first, i.last, i.nationalCode, i.mobile],
  );
}

/** نام و نام خانوادگی فارسی در یک پیام (حداقل دو کلمه) */
export function parseFullName(text: string): { first: string; last: string } | null {
  const s = text.replace(/ي/g, "ی").replace(/ك/g, "ک").replace(/\s+/g, " ").trim();
  if (s.length > 60 || !/^[\u0621-\u063A\u0641-\u0655\u067E\u0686\u0698\u06A9\u06AF\u06C0\u06CC\u200C ]+$/.test(s)) return null;
  const [first, ...rest] = s.split(" ");
  const last = rest.join(" ");
  return first && first.length >= 2 && last.length >= 2 ? { first, last } : null;
}

/** کد ملی ۱۰ رقمی با رقم کنترل */
export function parseNationalCode(text: string): string | null {
  const s = normalizeDigits(text);
  if (!/^\d{10}$/.test(s) || /^(\d)\1{9}$/.test(s)) return null;
  const sum = [...s.slice(0, 9)].reduce((a, d, i) => a + Number(d) * (10 - i), 0);
  const r = sum % 11;
  return Number(s[9]) === (r < 2 ? r : 11 - r) ? s : null;
}

/** موبایل ایران به شکل 09xxxxxxxxx (ورودی +98 / 0098 / 98 / 9… هم پذیرفته می‌شود) */
export function parseMobile(text: string): string | null {
  const s = normalizeDigits(text).replace(/-/g, "").replace(/^(\+98|0098|98|0)?(?=9\d{9}$)/, "0");
  return /^09\d{9}$/.test(s) ? s : null;
}
