export {};
/**
 * عیب‌یابی ترافیک CGI: npm run cgi:traffic-probe -- <شماره‌ی سرویس در ربات>
 * یا: npm run cgi:traffic-probe -- <server-uuid> <region>
 * نشان می‌دهد کاتالوگ چه سرویس‌هایی دارد و هر منبع (Nova diagnostics / Gnocchi) چه شمارنده‌ای برمی‌گرداند.
 */
async function main() {
  const { probe } = await import("../src/datacenters/cgi/traffic");
  const { catalogTypes } = await import("../src/datacenters/cgi/http");
  const { pool, query, config } = await import("../src/core");
  const [a, b] = process.argv.slice(2);
  if (!a) { console.log("استفاده: npm run cgi:traffic-probe -- <service_id | server-uuid> [region]"); process.exit(1); }
  let serverId = a, region = b || config.cgi.region;
  if (/^\d+$/.test(a)) {
    const r = (await query<{ external_id: string | null; dc_meta: { region?: string } | null }>("SELECT external_id, dc_meta FROM services WHERE id=$1", [Number(a)]))[0];
    if (!r?.external_id) { console.log("سرویس یا شناسه‌ی سرور CGI پیدا نشد"); process.exit(1); }
    serverId = r.external_id; region = r.dc_meta?.region || region;
  }
  console.log("سرویس‌های کاتالوگ CGI:", (await catalogTypes()).join(", "));
  console.log(`سرور ${serverId} در ریجن ${region}`);
  console.log(JSON.stringify(await probe(region, serverId), null, 2));
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
