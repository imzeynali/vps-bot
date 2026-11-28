export {};
/**
 * ابزار کشف X-ZoneServers: با کلید API وصل می‌شود و آنچه برای تنظیم و برآورد «سقف تعداد سرور» لازم است را نشان می‌دهد
 * (scopeها، اعتبار، لوکیشن‌ها، محصولات VPS، ایمیج‌ها، ظرفیت هر لوکیشن، تعداد سرورهای فعلی و سقف‌ها).
 * اجرا: npm run xzone:discover     (قبلش XZ_API_KEY در .env.local باشد)
 */
async function main() {
  const H = await import("../src/datacenters/xzone/http");
  const S = await import("../src/datacenters/xzone/seed");
  const { config } = await import("../src/core");
  if (!H.isConfigured()) throw new Error("XZ_API_KEY را در .env.local بگذارید");
  const safe = async <T>(label: string, f: () => Promise<T>) => {
    try { return await f(); } catch (e) { console.log(`  ${label}: ❌ ${e instanceof Error ? e.message : e}`); return null; }
  };

  const me = await safe("هویت", () => H.call<Record<string, any>>("GET", "/"));
  if (!me) process.exit(1);
  const scopes: string[] = me.key?.scopes ?? [];
  const missing = ["services", "orders", "billing", "destructive"].filter((x) => !scopes.includes(x));
  console.log(`✅ اتصال برقرار شد. کاربر: ${me.user?.email ?? "?"} | کلید: ${me.key?.label ?? "?"} | پروژه‌ی کلید: ${me.key?.project?.slug ?? "—"}`);
  console.log(`  scopeها: ${scopes.join(", ") || "—"}${missing.length ? `\n  ⚠️ scope گم‌شده: ${missing.join(", ")} — کلید جدید با همه‌ی scopeها بسازید (scope بعداً قابل افزودن نیست)` : "  ✔ همه‌ی scopeهای لازم موجود است"}`);
  const rate = me.rate_limit ?? {};
  console.log(`  سهمیه‌ی ساعتی کلید: ${rate.remaining ?? "?"}/${rate.limit ?? "?"} درخواست باقی‌مانده`);

  const acc = await safe("حساب", () => H.call<Record<string, any>>("GET", "/account"));
  const credit = Number(acc?.credit_balance ?? acc?.balance ?? NaN);
  if (acc) console.log(`  اعتبار حساب: ${acc.credit_balance ?? acc.balance ?? "?"} ${acc.currency ?? acc.account?.currency ?? ""}`);

  const locs = await safe("لوکیشن‌ها", async () => S.parseLocations(await H.call("GET", "/locations")));
  if (locs) {
    console.log(`\nلوکیشن‌ها (${locs.length}): ` + locs.map((l) => `${l.flag}${l.value}${l.soldOut ? "(پر)" : ""}${!config.xzone.locations.length || config.xzone.locations.includes(l.value) ? "" : "·رد‌شده"}`).join("  "));
  }
  const prodsRaw = await safe("محصولات", () => H.call<Record<string, any>>("GET", "/products"));
  const prods = prodsRaw ? S.parseProducts(prodsRaw) : [];
  if (prodsRaw) {
    console.log(`\nمحصولات VPS (${prods.length}) — قیمت تمام‌شده‌ی ساعتی:`);
    for (const p of prods.slice(0, 30)) console.log(`  ${p.name.padEnd(22)} ${p.id.slice(0, 8)}…  ${p.cpu}c / ${Math.round(p.ramMb / 1024)}G / ${p.diskGb}GB   ساعتی ${p.hourly ?? "?"} | ماهانه ${p.monthly ?? "?"}`);
    if (prods.some((p) => !p.cpu || !p.ramMb)) console.log("  ⚠️ مشخصات بعضی محصولات خوانده نشد؛ ساختار خام زیر را بفرستید");
    console.log("  ساختار خام اولین محصول:", JSON.stringify(H.arr(prodsRaw, "products")[0] ?? prodsRaw).slice(0, 500));
  }
  const first = prods[0];
  if (first) {
    const d = await safe("جزئیات محصول", () => H.call<Record<string, any>>("GET", `/products/${first.id}`));
    if (d) {
      const p = (d.product ?? d) as Record<string, any>;
      const imgs = H.arr(p, "os_images");
      console.log(`\nایمیج‌های ${first.name}: ${imgs.filter((i) => /ubuntu/i.test(String(i.name))).map((i) => `${i.name}${i.orderable === false ? "(غیرقابل‌سفارش)" : ""}`).join(" | ") || "—"}`);
      console.log(`  دوره‌های فروش: ${JSON.stringify(p.billing_cycles ?? "?").slice(0, 160)} | لوکیشن اجباری: ${p.location_required ?? "?"}`);
    }
    const av = await safe("ظرفیت", () => H.call<Record<string, any>>("GET", `/products/${first.id}/availability`));
    if (av) console.log(`  ظرفیت فعلی: ${H.arr(av, "locations").map((l) => `${l.value}:${l.available ? "✔" : "✘(" + (l.code ?? "?") + ")"}`).join("  ") || (av.available ? "✔" : "✘ " + av.code)}`);
  }
  const vps = await safe("سرورهای فعلی", () => H.call<Record<string, any>>("GET", "/vps", { query: { limit: "1" } }));
  const have = Number(vps?.pagination?.total ?? vps?.total ?? 0);
  if (vps) console.log(`\nسرورهای فعلی حساب: ${have}`);

  // ── برآورد سقف تعداد سرور ──
  const rl = Number(rate.limit ?? 1000);
  const perProvision = 4 + Math.ceil(config.xzone.buildTimeoutMs / 4 / config.xzone.pollMs); // availability+product+order+password + حدود یک‌چهارم زمان ساخت polling
  const byOrders = config.xzone.ordersPer15Min * 4;
  const byApi = Math.max(0, Math.floor((rl - config.xzone.rateReserve) / perProvision));
  console.log("\n━━ سقف تعداد سرورهایی که می‌توانید بسازید ━━");
  console.log(`  ۱) سقف سفارش API: ${config.xzone.ordersPer15Min} سفارش در ۱۵ دقیقه (مستندات: ۳۰) ⇒ حداکثر ≈ ${byOrders} سرور در ساعت`);
  console.log(`  ۲) سهمیه‌ی درخواست: ${rl} در ساعت برای هر کلید (polling هم حساب می‌شود؛ ≈ ${perProvision} درخواست برای هر ساخت، ${config.xzone.rateReserve} برای power/حذف کنار گذاشته می‌شود) ⇒ ≈ ${byApi} ساخت در ساعت`);
  const hourly = Number(first?.hourly);
  if (Number.isFinite(credit) && Number.isFinite(hourly) && hourly > 0) console.log(`  ۳) اعتبار: ${credit} ⇒ حدود ${Math.floor(credit / (hourly * 24))} سرور «${first!.name}» برای یک شبانه‌روز (هر سرور ساعتی از اعتبار کم می‌شود؛ حداقل اعتبار ساعتی را اپراتور تعیین می‌کند)`);
  else console.log("  ۳) اعتبار: برای برآورد، قیمت ساعتی محصول و اعتبار حساب لازم است");
  console.log("  ۴) ظرفیت هر لوکیشن (بالا) و هر محصول جدا ✔/✘ است؛ مستندات سقف ثابتی برای تعداد سرور هر حساب ذکر نمی‌کنند — از X-Zone بپرسید.");
  console.log(`  ⇒ عملاً سقف ≈ min(${byOrders}، ${byApi}) سرور در ساعت، و کل سرورهای هم‌زمان را اعتبار و ظرفیت تعیین می‌کند.`);
  console.log("\nبعد: npm run xzone:seed   و برای تست واقعی:  npm run xzone:smoke -- create");
}
main().catch((e) => { console.error("❌", e instanceof Error ? e.message : e); process.exit(1); });
