/** مقدار خام ترافیک یک سرور ایران در پنل: npm run iran:traffic-probe -- <شماره‌ی سرویس> */
import { pool, queryOne } from "../src/core";
import { getVps } from "../src/datacenters/virtualizor/api";

async function main() {
  const id = Number(process.argv[2]);
  const s = await queryOne<{ vps_id: number | null }>("SELECT vps_id FROM services WHERE id=$1", [id || 0]);
  if (!s?.vps_id) console.log("استفاده: npm run iran:traffic-probe -- <service_id> (سرویس باید vps_id داشته باشد)");
  else {
    const v = await getVps(s.vps_id);
    console.log({ vpsid: s.vps_id, used_bandwidth_GB: v?.raw.used_bandwidth, bandwidth_limit: v?.raw.bandwidth });
  }
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
