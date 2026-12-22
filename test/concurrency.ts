/** تست هم‌زمانی: قفل‌شدن استخر اتصال، خرید ترافیک در مرز دوره */
import assert from "node:assert/strict";
import { query, pool } from "@/core";
import { approvePaymentTx } from "@/lib/payments";
import { buyTraffic } from "@/lib/cgiTraffic";

const timeout = <T>(p: Promise<T>, ms: number, name: string) =>
  Promise.race([p, new Promise<never>((_, j) => setTimeout(() => j(new Error(`TIMEOUT ${name}`)), ms))]);

async function main() {
  await query("INSERT INTO users (id) VALUES (1)");
  const ids: number[] = [];
  for (let u = 100; u < 160; u++) {
    await query("INSERT INTO users (id, referrer_id) VALUES ($1, 1)", [u]);
    ids.push((await query<{ id: number }>("INSERT INTO payments (user_id, amount) VALUES ($1, 1000) RETURNING id", [u]))[0]!.id);
  }
  const t0 = Date.now();
  await timeout(Promise.all(ids.map((i) => approvePaymentTx(i))), 15000, "60 concurrent approvals (pool deadlock)");
  console.log(`✔ 60 تأیید هم‌زمان در ${Date.now() - t0}ms`);

  // خرید ترافیک وقتی دوره‌ی ۳۰ روزه تمام شده ولی هنوز poll نشده
  await query("UPDATE users SET balance = 100000000 WHERE id=100");
  const plan = (await query<{ id: number }>("INSERT INTO plans (name,cpu,ram_gb,disk_gb,hourly_price,datacenter) VALUES ('p',1,1,10,1,'cgi') RETURNING id"))[0]!.id;
  const sid = (await query<{ id: number }>("INSERT INTO services (user_id,plan_id,hourly_price,datacenter) VALUES (100,$1,1,'cgi') RETURNING id", [plan]))[0]!.id;
  await query("INSERT INTO traffic_usage (service_id, period_start, used_bytes, base_gb) VALUES ($1, now() - interval '31 days', 999, 10)", [sid]);
  assert.ok((await buyTraffic(100, sid, 2)).ok);
  const r = (await query<{ extra_gb: number; fresh: boolean }>("SELECT extra_gb, period_start > now() - interval '30 days' AS fresh FROM traffic_usage WHERE service_id=$1", [sid]))[0]!;
  assert.ok(r.fresh && r.extra_gb === 1024, `ترافیک خریداری‌شده در دوره‌ی منقضی ثبت شد: ${JSON.stringify(r)}`);
  console.log("✔ ترافیک خریداری‌شده در دوره‌ی جدید ثبت می‌شود");
  await pool.end();
}
main().catch((e) => { console.error(e.message); process.exit(1); });
