/**
 * تست کارت‌به‌کارت خودکار با Postgres واقعی و «بانک» شبیه‌ساز. فقط روی دیتابیس تست.
 * اجرا: npm run test:blucard
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";

async function main() {
  let deposits: { id: string; rial: number; at: number }[] = [];
  let down = false;
  const bank = createServer((req, res) => {
    if (down || req.headers["x-api-key"] !== "test-key-0123456789") return void res.writeHead(502).end();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ deposits }));
  });
  await new Promise<void>((r) => bank.listen(0, "127.0.0.1", r));
  Object.assign(process.env, {
    BOT_TOKEN: "123456:TESTTOKEN", ADMIN_IDS: "900", BLU_API_KEY: "test-key-0123456789",
    BLU_API_URL: `http://127.0.0.1:${(bank.address() as any).port}`, BLU_CARD_NUMBER: "6219-8610-0000-0000", BLU_CARD_OWNER: "Test",
  });
  const { query, queryOne, pool } = await import("../src/lib/db");
  const { createCardInvoice, reconcileCards } = await import("../src/lib/bluCard");
  const sent: { to: number; caption: string }[] = [];
  const api = { sendMessage: async () => ({}), sendPhoto: async (to: number, _f: unknown, o: { caption: string }) => void sent.push({ to, caption: o.caption }) } as any;

  const ids = [9801, 9802];
  await query("DELETE FROM card_invoices WHERE user_id = ANY($1)", [ids]);
  await query("DELETE FROM referral_earnings WHERE referrer_id = ANY($1)", [ids]);
  await query("DELETE FROM payments WHERE user_id = ANY($1)", [ids]);
  for (const id of ids) await query("DELETE FROM users WHERE id=$1", [id]);
  for (const id of ids) await query("INSERT INTO users (id) VALUES ($1)", [id]);
  const bal = async (id: number) => Number((await queryOne<{ balance: number }>("SELECT balance FROM users WHERE id=$1", [id]))!.balance);
  const make = async (u: number, a: number) => {
    const r = await createCardInvoice(u, a);
    assert.ok(!("error" in r), JSON.stringify(r));
    return r;
  };
  const now = () => Math.floor(Date.now() / 1000);

  const a = await make(9801, 100000);
  const b = await make(9802, 100000);
  assert.notEqual(Number(a.payAmount), Number(b.payAmount));
  assert.equal((await make(9801, 100000)).id, a.id);
  console.log("✔ unique amounts, same request reused");

  // مبلغ گرد، مبلغ ریالی نادرست و واریز قدیمی شارژ نمی‌کنند
  deposits = [
    { id: "r", rial: 1_000_000, at: now() },
    { id: "odd", rial: Number(a.payAmount) * 10 + 5, at: now() },
    { id: "old", rial: Number(a.payAmount) * 10, at: now() - 3600 },
  ];
  assert.equal(await reconcileCards(api), 0);
  assert.equal(await bal(9801), 0);
  console.log("✔ wrong or old deposits ignored");

  deposits = [{ id: "tx1", rial: Number(a.payAmount) * 10, at: now() }];
  const [x, y] = await Promise.all([reconcileCards(api), reconcileCards(api)]);
  assert.equal(x + y, 1);
  assert.equal(await reconcileCards(api), 0);
  assert.equal(await bal(9801), Number(a.payAmount));
  assert.equal(await bal(9802), 0);
  assert.equal(sent.length, 1);
  assert.ok(sent[0]!.to === 9801 && sent[0]!.caption.includes("پرداخت شده") && /CL-\w{4}-\w{4}/.test(sent[0]!.caption));
  console.log("✔ credited exactly once, paid invoice photo sent");

  down = true;
  await assert.rejects(reconcileCards(api));
  down = false;

  // واریز دیر ثبت‌شده در سیستم ولی داخل مهلت ← قبول؛ بعد از مهلت ← رد
  await query("UPDATE card_invoices SET created_at = now() - interval '40 minutes', expires_at = now() - interval '10 minutes' WHERE id=$1", [b.id]);
  deposits = [{ id: "late", rial: Number(b.payAmount) * 10, at: now() }];
  assert.equal(await reconcileCards(api), 0);
  deposits = [{ id: "intime", rial: Number(b.payAmount) * 10, at: now() - 20 * 60 }];
  assert.equal(await reconcileCards(api), 1);
  assert.equal(await bal(9802), Number(b.payAmount));
  console.log("✔ deadline is judged by the bank's deposit time");

  for (const n of [20000, 30000, 40000]) await make(9801, n);
  assert.ok("error" in (await createCardInvoice(9801, 50000)));
  console.log("✔ max 3 open requests");

  bank.close();
  await pool.end();
  console.log("\nBLU CARD TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
