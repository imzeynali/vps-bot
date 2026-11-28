export {};
/** ورود کاتالوگ X-ZoneServers از API به ربات. اجرا: npm run xzone:seed   (XZ_PRICES=نام=قیمت‌ساعتی‌تومان,... اختیاری) */
async function main() {
  const { seedCatalog } = await import("../src/datacenters/xzone/seed");
  const { pool } = await import("../src/core");
  const r = await seedCatalog();
  console.log(`✅ پلن‌ها: ${r.plans.created} جدید | ${r.plans.activated} فعال/قیمت‌دار شد (بقیه تا قیمت‌گذاری غیرفعال‌اند)`);
  for (const p of r.plans.list.slice(0, 25)) console.log(`   ${p.name}: ساعتی ${p.hourly ?? "?"}`);
  console.log(`✅ سیستم‌عامل‌ها: ${r.os.upserted} مورد | ${r.os.disabled} غیرفعال شد`);
  console.log(`✅ لوکیشن‌ها: ${r.locations.active.join("، ") || "—"}`);
  if (r.locations.skipped.length) console.log(`ℹ️ رد شد (پر یا خارج از XZ_LOCATIONS): ${r.locations.skipped.join("، ")}`);
  await pool.end();
}
main().catch((e) => { console.error("❌", e instanceof Error ? e.message : e); process.exit(1); });
