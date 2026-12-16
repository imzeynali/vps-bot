export {};
/**
 * ساخت کاتالوگ دیتاسنترهای ایرانی (Pishgaman / Respina / Fanava) روی همان پنل Virtualizor. اجرا: npm run iran:seed
 *
 * برای هر دیتاسنتر:
 *  - اگر <DC>_SERID تنظیم شده باشد (PISHGAMAN_SERID / RESPINA_SERID / FANAVA_SERID): یک لوکیشن «🇮🇷 ایران» روی همان نود (serid) ساخته می‌شود.
 *  - وگرنه لوکیشن‌ها از کاتالوگ فعلی ایران (datacenter=virtualizor) کپی می‌شوند (همان serid).
 *  - سیستم‌عامل‌ها و پلن‌ها (با قیمت‌ها) از کاتالوگ فعلی ایران کپی می‌شوند؛ بعداً از «پنل مدیریت ← پلن‌ها» قیمت هر دیتاسنتر را جدا ویرایش کنید.
 * کلیدها پیشوند دارند (pg_ / rs_ / fn_) چون key لوکیشن و سیستم‌عامل در کل دیتابیس یکتاست. اجرای دوباره بی‌خطر است (چیزی بازنویسی نمی‌شود).
 * ترافیک پلن‌های Respina: plans.dc_data.traffic_gb (پیش‌فرض ۱۰) ؛ قیمت هر گیگ ترافیک: settings.traffic_price_toman (پیش‌فرض ۱۰۵۰).
 */
const DCS = [
  { id: "pishgaman", prefix: "pg", env: "PISHGAMAN_SERID" },
  { id: "respina", prefix: "rs", env: "RESPINA_SERID" },
  { id: "fanava", prefix: "fn", env: "FANAVA_SERID" },
];

async function main() {
  const { query, queryOne, pool } = await import("../src/core");
  const locs = await query<{ key: string; title: string; serid: number }>("SELECT key, title, serid FROM locations WHERE datacenter='virtualizor' AND active ORDER BY key");
  const oses = await query<{ key: string; name: string; osid: number }>("SELECT key, name, osid FROM os_templates WHERE datacenter='virtualizor' AND active ORDER BY key");
  const plans = await query<{ name: string; cpu: number; ram_gb: number; ram_mb: number | null; disk_gb: number; hourly_price: number; monthly_price: number | null; virt_plid: number | null }>(
    "SELECT name, cpu, ram_gb, ram_mb, disk_gb, hourly_price, monthly_price, virt_plid FROM plans WHERE datacenter='virtualizor' AND active AND hourly_price > 0 ORDER BY id",
  );

  for (const dc of DCS) {
    const serid = process.env[dc.env];
    const srcLocs = serid !== undefined && serid !== "" && Number.isInteger(Number(serid)) ? [{ key: "main", title: "🇮🇷 ایران", serid: Number(serid) }] : locs;
    let nl = 0, no = 0, np = 0;
    for (const l of srcLocs) {
      const key = `${dc.prefix}_${l.key}`.replace(/[^\w]/g, "_");
      const r = await query("INSERT INTO locations (key, title, serid, datacenter, dc_ref) VALUES ($1,$2,$3,$4,$1) ON CONFLICT (key) DO NOTHING RETURNING key", [key, l.title, l.serid, dc.id]);
      nl += r.length;
    }
    for (const o of oses) {
      const key = `${dc.prefix}_${o.key}`.replace(/[^\w]/g, "_");
      const r = await query("INSERT INTO os_templates (key, name, osid, datacenter) VALUES ($1,$2,$3,$4) ON CONFLICT (key) DO NOTHING RETURNING key", [key, o.name, o.osid, dc.id]);
      no += r.length;
    }
    for (const p of plans) {
      if (await queryOne("SELECT 1 FROM plans WHERE datacenter=$1 AND name=$2", [dc.id, p.name])) continue;
      await query(
        `INSERT INTO plans (name, cpu, ram_gb, ram_mb, disk_gb, hourly_price, monthly_price, virt_plid, active, datacenter, dc_data)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,$9,'{"traffic_gb":10}'::jsonb)`,
        [p.name, p.cpu, p.ram_gb, p.ram_mb, p.disk_gb, p.hourly_price, p.monthly_price, p.virt_plid, dc.id],
      );
      np++;
    }
    console.log(`✅ ${dc.id}: ${nl} لوکیشن | ${no} سیستم‌عامل | ${np} پلن جدید`);
  }
  await pool.end();
}
main().catch((e) => { console.error("❌", e instanceof Error ? e.message : e); process.exit(1); });
