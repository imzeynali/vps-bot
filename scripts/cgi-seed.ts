export {};
/**
 * ورود کاتالوگ CGI از API به ربات. اجرا: npm run cgi:seed
 * قیمت پلن‌های burstable (hostvds-* تا ۴ هسته) از BURST_MONTHLY در seed.ts؛ بازنویسی قیمت‌های قبلی: npm run cgi:seed -- --force-prices
 * نگاشت لوکیشن‌ها به ریجن: CGI_REGION_MAP در .env.local، مثلاً
 *   CGI_REGION_MAP=paris=eu-west3,nl=eu-west1,lv=eu-north1b,fi=eu-north3
 * (برای دیدن ریجن‌ها و کشورشان: npm run cgi:regions)
 */
async function main() {
  const { seedCatalog } = await import("../src/datacenters/cgi/seed");
  const { pool } = await import("../src/core");
  const force = process.argv.includes("--force-prices"); // قیمت پلن‌های burstable را به جدول پیش‌فرض برمی‌گرداند
  const r = await seedCatalog(undefined, { force });
  console.log(`✅ پلن‌ها: ${r.plans.created} جدید | ${r.plans.activated} فعال/قیمت‌دار شد | ${r.plans.renamed} به نام تبدیل شد`);
  console.log(`✅ ترافیک پلن‌ها: ${r.traffic.found} از ${r.traffic.total} پلن از extra_specs فلور خوانده شد`);
  if (r.traffic.found === 0) console.log(`⚠️ ترافیکی در extra_specs پیدا نشد (کلیدهای موجود: ${r.traffic.keys.join(", ") || "هیچ"}) — این خط را برای تنظیم نگاشت بفرستید`);
  console.log(`✅ سیستم‌عامل‌ها: ${r.os.upserted} مورد | ${r.os.disabled} غیرفعال شد`);
  console.log(`✅ لوکیشن‌های فعال: ${r.locations.active.join("، ") || "—"}`);
  if (r.locations.inactive.length) console.log(`⚠️ بدون ریجن (غیرفعال): ${r.locations.inactive.join("، ")} ← CGI_REGION_MAP را کامل کنید`);
  await pool.end();
}
main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
