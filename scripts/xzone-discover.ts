export {};
/**
 * ابزار کشف X-ZoneServers (Reseller API): با کلید rsk_ وصل می‌شود و آنچه برای تنظیم لازم است را نشان می‌دهد
 * (محصولات VPS و قیمت عمده‌فروشی، ایمیج‌ها، لوکیشن‌ها و ظرفیتشان، سهمیه‌ی درخواست، سرویس‌های فعلی).
 * اجرا: npm run xzone:discover     (قبلش XZ_API_KEY و XZ_SIGNING_SECRET در .env.local باشد)
 * نکته: API «whoami/اعتبار» ندارد؛ scopeها و صحت Signing secret با تست زنده (xzone:smoke create) سنجیده می‌شود.
 */
async function main() {
  const H = await import("../src/datacenters/xzone/http");
  const S = await import("../src/datacenters/xzone/seed");
  const { config } = await import("../src/core");
  if (!H.isConfigured()) throw new Error("XZ_API_KEY را در .env.local بگذارید");
  const safe = async <T>(label: string, f: () => Promise<T>) => {
    try { return await f(); } catch (e) { console.log(`  ${label}: ❌ ${e instanceof Error ? e.message : e}`); return null; }
  };

  const prodsRes = await safe("محصولات", () => H.call<Record<string, any>>("GET", "/products"));
  if (!prodsRes) process.exit(1);
  const prodsRaw: Record<string, any> = prodsRes;
  console.log("✅ اتصال برقرار شد (کلید API پذیرفته شد).");
  const rate = H.rateInfo();
  console.log(`  سهمیه‌ی ساعتی کلید: ${rate.remaining ?? "?"}/${rate.limit ?? "?"} درخواست باقی‌مانده`);
  if (!config.xzone.signingSecret) console.log("  ⚠️ XZ_SIGNING_SECRET تنظیم نشده؛ بدون آن ساخت/حذف/روشن‌کردن کار نمی‌کند (reseller portal ← API Settings).");

  const prods = S.parseProducts(prodsRaw);
  const rawList = H.arr(prodsRaw, "products", "items", "data");
  console.log(`\nمحصولات VPS (${prods.length} از ${rawList.length} محصول) — قیمت عمده‌فروشی ${prodsRaw.currency ?? rawList[0]?.currency ?? ""}:`);
  for (const p of prods.slice(0, 40)) console.log(`  ${p.name.padEnd(22)} ${p.id.slice(0, 8)}…  ${p.cpu}c / ${Math.round(p.ramMb / 1024)}G / ${p.diskGb}GB   ساعتی ${p.hourly ?? "—"} | ماهانه ${p.monthly ?? "—"}`);
  if (!prods.length) console.log("  ⚠️ محصول VPS پیدا نشد؛ ساختار خام اولین محصول در ادامه است.");
  if (prods.some((p) => !p.cpu || !p.ramMb)) console.log("  ⚠️ مشخصات (specs) بعضی محصولات خوانده نشد؛ ساختار خام زیر را بفرستید");
  console.log("  ساختار خام اولین محصول:", JSON.stringify(rawList[0] ?? prodsRaw).slice(0, 600));

  const first = prods[0];
  if (first) {
    const schema = await safe("شِمای محصول", () => H.call<Record<string, any>>("GET", `/products/${first.id}/schema`));
    if (schema) {
      const imgs = H.arr(schema, "osImages", "os_images");
      console.log(`\nایمیج‌های ${first.name}: ${imgs.filter((i) => /ubuntu/i.test(String(i.name))).map((i) => String(i.name)).join(" | ") || "—"}`);
      console.log(`  دوره‌های فروش: ${JSON.stringify(schema.billingCycles ?? "?").slice(0, 160)} | لوکیشن اجباری: ${schema.locationRequired ?? "?"}`);
      const locs = S.parseLocations([{ productId: first.id, schema }]);
      console.log(`  لوکیشن‌ها (${locs.length}): ` + locs.map((l) => `${l.flag}${l.value}${l.soldOut ? "(پر)" : ""}${!config.xzone.locations.length || config.xzone.locations.includes(l.value) ? "" : "·رد‌شده"}`).join("  "));
      if (!imgs.length) console.log("  ساختار خام شِما:", JSON.stringify(schema).slice(0, 600));
    }
    const av = await safe("ظرفیت", () => H.call<Record<string, any>>("GET", `/products/${first.id}/availability`));
    if (av) console.log(`  ظرفیت فعلی: ${H.arr(av, "locations").map((l) => `${l.location ?? l.value}:${l.available ? "✔" : "✘(" + (l.code ?? "?") + ")"}`).join("  ") || (av.available ? "✔" : "✘ " + av.code)}`);
  }
  const svc = await safe("سرویس‌های فعلی", () => H.call<Record<string, any>>("GET", "/services", { query: { limit: "1" } }));
  if (svc) console.log(`\nسرویس‌های فعلی حساب: ${svc.pagination?.total ?? svc.total ?? "?"}`);

  const rl = Number(rate.limit ?? 1000);
  const perProvision = 5 + Math.ceil(config.xzone.buildTimeoutMs / 4 / config.xzone.pollMs); // availability+schema(+schema)+order+password + بخشی polling
  const byApi = Math.max(0, Math.floor((rl - config.xzone.rateReserve) / perProvision));
  console.log("\n━━ سقف تعداد سرورهایی که می‌توانید بسازید ━━");
  console.log(`  ۱) سهمیه‌ی درخواست: ${rl} در ساعت برای هر کلید (polling هم حساب می‌شود؛ ≈ ${perProvision} درخواست برای هر ساخت، ${config.xzone.rateReserve} برای power/حذف کنار گذاشته می‌شود) ⇒ ≈ ${byApi} ساخت در ساعت`);
  console.log(`  ۲) سقف داخلی سفارش ربات: ${config.xzone.ordersPer15Min} در ۱۵ دقیقه (XZ_ORDERS_PER_15MIN)`);
  console.log("  ۳) ظرفیت هر لوکیشن/محصول (بالا) و روش پرداخت/اعتبار حساب reseller را X-Zone تعیین می‌کند.");
  console.log("\nبعد: npm run xzone:seed   و برای تست واقعی:  npm run xzone:smoke -- create");
}
main().catch((e) => { console.error("❌", e instanceof Error ? e.message : e); process.exit(1); });
