import { SETTING_KEYS, setSetting, type SettingKey } from "@/core";
import { HttpError, audit } from "@/web/auth";
import { adminApi, int } from "@/web/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = adminApi<{ key?: unknown; value?: unknown }>(async ({ adminId, body }) => {
  const key = body.key as SettingKey;
  if (!SETTING_KEYS.includes(key) || typeof body.value !== "string") throw new HttpError(400, "تنظیم نامعتبر");
  const v = body.value.trim();
  if (key === "min_topup" || key === "min_balance_to_buy" || key === "usdt_rate") int(v, "مقدار", 0, 1e11);
  else if (key === "ref_percent") int(v, "درصد", 0, 100);
  else if (key === "support" && !/^@?[A-Za-z0-9_]{3,64}$/.test(v)) throw new HttpError(400, "یوزرنیم پشتیبانی نامعتبر است");
  else if ((key === "card_number" && !/^[0-9 -]{8,32}$/.test(v)) || (key === "card_owner" && (v.length < 2 || v.length > 64))) throw new HttpError(400, "مقدار نامعتبر است");
  await setSetting(key, key === "support" && !v.startsWith("@") ? `@${v}` : v);
  await audit(adminId, "setting", key);
  return {};
});
