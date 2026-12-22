export {};
/**
 * ورود کاتالوگ X-ZoneServers از API به ربات. اجرا: npm run xzone:seed [-- --random-prices]
 *  XZ_PRICES=نام=قیمت‌ساعتی‌تومان,... (اختیاری) | --random-prices یا XZ_RANDOM_PRICES=1: قیمت تصادفیِ موقت برای پلن‌های بدون قیمت (و فعال‌سازی همه)
 */
async function main() {
  const { seedCatalog } = await import("../src/datacenters/xzone/seed");
  const { pool } = await import("../src/core");
  const r = await seedCatalog(process.argv.includes("--random-prices") ? { randomPrices: true } : {});
  console.log(`✅ پلن‌ها: ${r.plans.created} جدید | ${r.plans.activated} فعال/قیمت‌دار شد${r.plans.random ? ` (${r.plans.random} مورد با قیمت تصادفیِ موقت)` : ""} | کل ${r.plans.list.length}`);
  console.log(`💰 قیمت ثابت اعمال شد: ${r.plans.fixed} پلن`);
  if (r.plans.missing.length) console.log(`⚠️ این پلن‌ها در کاتالوگ API پیدا نشدند (نام محصول فرق دارد یا فروش ساعتی ندارد): ${r.plans.missing.join("، ")}`);
  if (r.plans.random) console.log("⚠️ قیمت‌های تصادفی جایگزین موقت‌اند و ربطی به هزینه‌ی واقعی X-Zone ندارند؛ قبل از فروش واقعی از «پنل مدیریت ← پلن‌ها» اصلاحشان کنید.");
  for (const p of r.plans.list.slice(0, 25)) console.log(`   ${p.name}: ${p.cpu} هسته / ${p.ramMb}MB / ${p.diskGb}GB | قیمت عمده‌ی ساعتی ${p.hourly ?? "?"}`);
  console.log(`✅ سیستم‌عامل‌ها: ${r.os.upserted} مورد | ${r.os.disabled} غیرفعال شد`);
  console.log(`✅ لوکیشن‌ها: ${r.locations.active.join("، ") || "—"}`);
  if (r.locations.skipped.length) console.log(`ℹ️ رد شد (پر یا خارج از XZ_LOCATIONS): ${r.locations.skipped.join("، ")}`);
  await pool.end();
}
main().catch((e) => { console.error("❌", e instanceof Error ? e.message : e); process.exit(1); });
