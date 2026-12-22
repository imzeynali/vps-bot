import { query } from "@/core";

/**
 * موجودی CGI. API کاربر عادی ظرفیت واقعی سخت‌افزار را نشان نمی‌دهد (Placement فقط برای ادمین زیرساخت است)،
 * پس از نتیجه‌ی ساخت‌ها یاد می‌گیریم: «No valid host» ← کل آن ریجن تا مدتی (پیش‌فرض ۶ ساعت) ناموجود است.
 * بعد از مهلت دوباره نمایش داده می‌شود. با CGI_NOSTOCK_REGION_AFTER=3 فقط همان پلن پنهان می‌شود تا ۳ پلن شکست بخورند.
 * در جدول settings ذخیره می‌شود تا با ری‌استارت پاک نشود: cgi_nostock:<region>:<flavor> = زمان پایان (ms)
 */
const TTL_MS = (Number(process.env.CGI_NOSTOCK_MINUTES) || 360) * 60_000;
const REGION_OUT_AFTER = Number(process.env.CGI_NOSTOCK_REGION_AFTER) || 1;
const PREFIX = "cgi_nostock:";

export async function markNoStock(region: string, flavor: string): Promise<void> {
  await query(
    "INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
    [`${PREFIX}${region}:${flavor}`, String(Date.now() + TTL_MS)],
  );
}

export async function clearNoStock(region: string, flavor: string): Promise<void> {
  await query("DELETE FROM settings WHERE key=$1", [`${PREFIX}${region}:${flavor}`]);
}

/** تابعی که می‌گوید این فلور در این ریجن فعلاً قابل فروش است یا نه */
export async function stockChecker(): Promise<(region: string, flavor: string) => boolean> {
  const rows = await query<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key LIKE 'cgi\\_nostock:%'");
  const out = new Set<string>();
  const perRegion = new Map<string, number>();
  for (const r of rows) {
    if (Number(r.value) <= Date.now()) continue;
    const id = r.key.slice(PREFIX.length);
    const region = id.slice(0, id.indexOf(":"));
    out.add(id);
    perRegion.set(region, (perRegion.get(region) ?? 0) + 1);
  }
  return (region, flavor) => (perRegion.get(region) ?? 0) < REGION_OUT_AFTER && !out.has(`${region}:${flavor}`);
}
