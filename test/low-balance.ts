/** تست قانون حداقل شارژ — فقط روی دیتابیس تست (بعد از migrate). اجرا: npm run test:lowbalance */
import assert from "node:assert/strict";

async function main() {
  const { enforceMinBalance, LOW_BALANCE_TEXT } = await import("../src/lib/lowBalance");
  const { query, queryOne, pool } = await import("../src/lib/db");
  // این تابع همه‌ی کاربران را بررسی می‌کند
  assert.equal((await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM services"))!.n, 0, "دیتابیس تست باید بدون سرویس باشد");

  await query("INSERT INTO users (id, balance) VALUES (9911, 0)");
  const plan = (await queryOne<{ id: number }>("INSERT INTO plans (name,cpu,ram_gb,disk_gb,hourly_price) VALUES ('lb',1,1,10,100) RETURNING id"))!.id;
  const add = async (dc: string) =>
    (await queryOne<{ id: number }>("INSERT INTO services (user_id,plan_id,hourly_price,datacenter) VALUES (9911,$1,100,$2) RETURNING id", [plan, dc]))!.id;
  const ir = await add("virtualizor");
  const ex = await add("cgi");

  const sent: string[] = [], calls: string[] = [];
  const api = { sendMessage: async (_: number, t: string) => void sent.push(t) } as any;
  const ops = { powerAction: async (id: number, a: string) => void calls.push(`${a}:${id}`), deleteServer: async (id: number) => void calls.push(`del:${id}`) } as any;
  const row = (id: number) => queryOne<{ status: string; h: number }>("SELECT status, round(extract(epoch FROM lowbal_delete_at - now())/3600)::int AS h FROM services WHERE id=$1", [id]);

  try {
    await enforceMinBalance(api, ops);
    await enforceMinBalance(api, ops);
    assert.deepEqual(calls.sort(), [`off:${ir}`, `off:${ex}`].sort());
    assert.equal(sent.filter((t) => t === LOW_BALANCE_TEXT).length, 1);
    assert.equal((await row(ir))!.h, 24);
    assert.equal((await row(ex))!.h, 2);

    await query("UPDATE services SET lowbal_delete_at=now() WHERE id=$1", [ex]);
    await enforceMinBalance(api, ops);
    assert.equal((await row(ex))!.status, "deleted");
    assert.equal((await row(ir))!.status, "suspended");

    await query("UPDATE users SET balance=100000000 WHERE id=9911");
    await enforceMinBalance(api, ops);
    assert.equal((await row(ir))!.status, "active");
    assert.ok(calls.includes(`on:${ir}`));
    console.log("✅ low balance OK");
  } finally {
    await query("DELETE FROM services WHERE user_id=9911");
    await query("DELETE FROM plans WHERE id=$1", [plan]);
    await query("DELETE FROM users WHERE id=9911");
    await pool.end();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
