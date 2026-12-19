import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * اعتبارسنجی initData مینی‌اپ تلگرام (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app)
 *   secret = HMAC_SHA256(key="WebAppData", data=BOT_TOKEN)
 *   hash   = HMAC_SHA256(key=secret, data=data_check_string)   ← همه‌ی فیلدها به‌جز hash، مرتب‌شده، با \n
 * فقط تلگرام می‌تواند initData معتبر بسازد؛ بدون توکن ربات هیچ‌کس نمی‌تواند آن را جعل کند.
 */
export interface TgUser { id: number; first_name?: string; last_name?: string; username?: string; is_bot?: boolean }
export type InitResult = { ok: true; user: TgUser; authDate: number } | { ok: false; reason: "bad" | "expired" };

/** حداکثر عمر initData هنگام ورود؛ بعد از آن باید مینی‌اپ را دوباره از ربات باز کرد */
export const INIT_DATA_MAX_AGE_SEC = 3600;

export function verifyInitData(raw: string, botToken: string, now = Date.now(), maxAgeSec = INIT_DATA_MAX_AGE_SEC): InitResult {
  if (!botToken || !raw || raw.length > 4096) return { ok: false, reason: "bad" };
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return { ok: false, reason: "bad" };
  }
  const hash = params.get("hash") ?? "";
  if (!/^[a-f0-9]{64}$/.test(hash)) return { ok: false, reason: "bad" };
  params.delete("hash");
  const check = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const calc = createHmac("sha256", secret).update(check).digest("hex");
  if (!timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return { ok: false, reason: "bad" };

  const authDate = Number(params.get("auth_date"));
  if (!Number.isInteger(authDate) || authDate <= 0) return { ok: false, reason: "bad" };
  const nowSec = Math.floor(now / 1000);
  if (authDate > nowSec + 60) return { ok: false, reason: "bad" }; // تاریخ از آینده
  if (nowSec - authDate > maxAgeSec) return { ok: false, reason: "expired" };

  try {
    const user = JSON.parse(params.get("user") ?? "") as TgUser;
    if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) return { ok: false, reason: "bad" };
    return { ok: true, user, authDate };
  } catch {
    return { ok: false, reason: "bad" };
  }
}
