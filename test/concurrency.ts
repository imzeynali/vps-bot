/** تست هم‌زمانی: قفل‌شدن استخر اتصال، کسر ترافیک ایران */
import assert from "node:assert/strict";
import { query, pool } from "@/core";
import { approvePaymentTx } from "@/lib/payments";
import { applyIranReading } from "@/lib/iranTraffic";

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

  // قرائت‌های هم‌زمان ترافیک ایران: هر گیگ فقط یک بار کسر می‌شود
  await query("UPDATE users SET balance = 100000 WHERE id=100");
  const plan = (await query<{ id: number }>("INSERT INTO plans (name,cpu,ram_gb,disk_gb,hourly_price,datacenter) VALUES ('p',1,1,10,1,'respina') RETURNING id"))[0]!.id;
  const sid = (await query<{ id: number }>("INSERT INTO services (user_id,plan_id,hourly_price,datacenter) VALUES (100,$1,1,'respina') RETURNING id", [plan]))[0]!.id;
  const at = new Date();
  await timeout(Promise.all(Array.from({ length: 30 }, () => applyIranReading(null, sid, 15, at))), 15000, "30 concurrent traffic readings");
  assert.equal(Number((await query<{ balance: number }>("SELECT balance FROM users WHERE id=100"))[0]!.balance), 100000 - 5 * 1200);
  console.log("✔ ترافیک هم‌زمان فقط یک بار کسر می‌شود");
  await pool.end();
}
main().catch((e) => { console.error(e.message); process.exit(1); });
