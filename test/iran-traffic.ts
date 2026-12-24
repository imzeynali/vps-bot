/** تست ترافیک سرورهای ایران (نیازمند دیتابیس): npm run test:irantraffic */
import assert from "node:assert/strict";
import { startMock } from "./mock-virtualizor";

async function main() {
  const mock = await startMock();
  Object.assign(process.env, { VIRT_URL: `http://127.0.0.1:${mock.port}`, VIRT_API_KEY: "KEY", VIRT_API_PASS: "PASS" });
  const { query, queryOne, pool } = await import("../src/core");
  const T = await import("../src/lib/iranTraffic");
  const P = await import("../src/lib/provider");

  const sent: string[] = [];
  const api: any = { sendMessage: async (_: number, text: string) => (sent.push(text), {}) };
  await query("INSERT INTO users (id, balance) VALUES (5, 10000)");
  const plan = (await queryOne<{ id: number }>("INSERT INTO plans (name,cpu,ram_gb,disk_gb,hourly_price,datacenter) VALUES ('Micro',1,1,10,1000,'respina') RETURNING id"))!.id;
  const make = async (vpsid: number) => {
    mock.vps.set(vpsid, { vpsid: String(vpsid), hostname: "h" + vpsid, ips: {}, used_bandwidth: "0.00" });
    return (await queryOne<{ id: number }>("INSERT INTO services (user_id,plan_id,hourly_price,datacenter,vps_id) VALUES (5,$1,1000,'respina',$2) RETURNING id", [plan, vpsid]))!.id;
  };
  const bal = async () => Number((await queryOne<{ balance: number }>("SELECT balance FROM users WHERE id=5"))!.balance);
  const use = async (id: number, vpsid: number, gb: string) => { mock.vps.get(vpsid).used_bandwidth = gb; return (await T.pollIranService(api, id, 0))!; };

  const a = await make(1);
  await use(a, 1, "9.99");
  assert.equal(await bal(), 10000);
  assert.equal(sent.length, 1); // هشدار ۸۰٪
  await use(a, 1, "10.90");
  assert.equal(await bal(), 10000); // گیگ ناقص کسر نمی‌شود
  await use(a, 1, "12.50");
  assert.equal(await bal(), 10000 - 2400);
  await use(a, 1, "12.50");
  assert.equal(await bal(), 10000 - 2400);
  console.log("✔ ۱۰ گیگ هدیه، سپس هر گیگ ۱۲۰۰ تومان، بدون کسر تکراری");

  // ریست ماهانه‌ی پنل
  await query("UPDATE iran_traffic SET last_read_at = now() - interval '40 days' WHERE service_id=$1", [a]);
  assert.equal((await use(a, 1, "1.00")).usedGb, 13.5);
  assert.equal(await bal(), 10000 - 3600);
  // کاهش در همان ماه = فقط مبنای جدید
  assert.equal((await use(a, 1, "0.50")).usedGb, 13.5);
  console.log("✔ ریست ماهانه مصرف را صفر نمی‌کند");

  // پاسخ بدون مقدار = خطا، نه صفر
  delete mock.vps.get(1).used_bandwidth;
  const r = (await T.pollIranService(api, a, 0))!;
  assert.ok(r.stale && r.usedGb === 13.5);

  // تسویه قبل از حذف
  mock.vps.get(1).used_bandwidth = "2.00";
  await P.deleteServer(a);
  assert.equal(await bal(), 10000 - 6000); // مبنا ۰٫۵۰ ← ۲٫۰۰ یعنی مصرف کل ۱۵ گیگ
  assert.ok(!mock.vps.has(1));
  console.log("✔ تسویه‌ی ترافیک قبل از حذف");

  // کمبود موجودی ← کسر تا حد موجودی و توقف
  const b = await make(2);
  await query("UPDATE users SET balance = 2500 WHERE id=5");
  const x = await use(b, 2, "15.00");
  assert.ok(x.suspended);
  assert.equal(await bal(), 100);
  assert.equal((await queryOne<{ status: string }>("SELECT status FROM services WHERE id=$1", [b]))!.status, "suspended");
  assert.equal(mock.vps.get(2).lastAction, "poweroff");
  console.log("✔ کمبود موجودی ← توقف سرور");

  await pool.end();
  await mock.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
