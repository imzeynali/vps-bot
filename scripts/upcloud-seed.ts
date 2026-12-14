export {};
/**
 * ورود کاتالوگ UpCloud از API به ربات. اجرا: npm run upcloud:seed [-- --random-prices]
 *  UPCLOUD_PRICES=نام=قیمت‌ساعتی‌تومان,... (اختیاری) | --random-prices یا UPCLOUD_RANDOM_PRICES=1: قیمت تصادفیِ موقت برای پلن‌های بدون قیمت (و فعال‌سازی همه)
 */
async function main() {
  const { seedCatalog } = await import("../src/datacenters/upcloud/seed");
  const { pool } = await import("../src/core");
  const r = await seedCatalog(process.argv.includes("--random-prices") ? { randomPrices: true } : {});
  console.log(`✅ پلن‌ها: ${r.plans.created} جدید | ${r.plans.activated} فعال/قیمت‌دار شد${r.plans.random ? ` (${r.plans.random} مورد با قیمت تصادفیِ موقت)` : ""} | کل ${r.plans.list.length}${r.plans.filteredOut ? ` (${r.plans.filteredOut} پلن با فیلتر کنار گذاشته شد)` : ""}${r.plans.deactivated ? ` | ${r.plans.deactivated} پلن قبلی از منو برداشته شد` : ""}`);
  if (r.plans.random) console.log("⚠️ قیمت‌های تصادفی جایگزین موقت‌اند و ربطی به هزینه‌ی واقعی UpCloud ندارند؛ قبل از فروش واقعی از «پنل مدیریت ← پلن‌ها» اصلاحشان کنید.");
  console.log(`✅ سیستم‌عامل‌ها: ${r.os.upserted} مورد | ${r.os.disabled} غیرفعال شد`);
  console.log(`✅ لوکیشن‌ها: ${r.locations.active.join("، ") || "—"}`);
  if (r.locations.missing.length) console.log(`⚠️ در حساب پیدا نشد: ${r.locations.missing.join("، ")}`);
  await pool.end();
}
main().catch((e) => { console.error("❌", e instanceof Error ? e.message : e); process.exit(1); });
