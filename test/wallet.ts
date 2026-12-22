/**
 * تست «کیف پول من» و صورت‌حساب‌ها با ربات واقعی (تلگرام شبیه‌ساز) + Postgres (بعد از npm run migrate).
 * فقط روی دیتابیس تست اجرا شود (کاربر 9901/9902 ساخته و پاک می‌شود). اجرا: npm run test:wallet
 */
import assert from "node:assert/strict";

async function main() {
  Object.assign(process.env, { BOT_TOKEN: "123456:TESTTOKEN", ADMIN_IDS: "900" });
  const { getBot } = await import("../src/bot/index");
  const { query, queryOne, withTx, pool } = await import("../src/lib/db");
  const { tagLedger } = await import("../src/lib/ledger");
  const { approvePaymentTx } = await import("../src/lib/payments");

  const ids = [9901, 9902];
  const clean = async () => {
    await query("DELETE FROM referral_earnings WHERE referrer_id = ANY($1)", [ids]);
    await query("DELETE FROM payments WHERE user_id = ANY($1)", [ids]);
    await query("DELETE FROM users WHERE id=9901");
    await query("DELETE FROM users WHERE id=9902");
  };
  await clean();
  await query("INSERT INTO users (id) VALUES (9902)");
  await query("INSERT INTO users (id, referrer_id) VALUES (9901, 9902)");

  const bot = getBot();
  const out: { method: string; payload: any }[] = [];
  let richOk = true;
  bot.api.config.use(async (_prev, method, payload: any) => {
    out.push({ method, payload });
    if (method === "getMe") return { ok: true, result: { id: 1, is_bot: true, first_name: "t", username: "tbot" } } as any;
    if (!richOk && payload.rich_message) return { ok: false, error_code: 404, description: "Not Found: method not found" } as any;
    return { ok: true, result: { message_id: 1, chat: { id: 9901 }, date: 0 } } as any;
  });
  await bot.init();
  let n = 1;
  const cb = async (data: string) => {
    out.length = 0;
    await bot.handleUpdate({ update_id: n++, callback_query: { id: String(n), from: { id: 9901, is_bot: false, first_name: "u" }, chat_instance: "x", data, message: { message_id: 5, date: 0, chat: { id: 9901, type: "private" }, text: "m" } } } as any);
  };
  const msg = () => out.find((o) => o.method === "editMessageText" || o.method === "sendRichMessage")!.payload;
  const html = () => msg().rich_message.html as string;
  const datas = () => msg().reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);

  await cb("home");
  assert.deepEqual(msg().reply_markup.inline_keyboard[1].map((b: any) => b.callback_data), ["account", "wallet"]);

  await cb("inv:30:0");
  assert.match(html(), /تراکنشی ثبت نشده/);

  // واریز + پاداش دعوت
  const pay = await queryOne<{ id: number }>("INSERT INTO payments (user_id, amount) VALUES (9901, 100000) RETURNING id");
  await approvePaymentTx(pay!.id);
  // 3 کسر ساعتی امروز (یک ردیف) + تنظیم مدیریت بدون برچسب
  for (let i = 0; i < 3; i++) await withTx(async (c) => { await tagLedger(c, "hourly", 7); await c.query("UPDATE users SET balance = balance - 500 WHERE id=9901"); });
  await query("UPDATE users SET balance = balance - 1000 WHERE id=9901");
  // تراکنش‌های قدیمی برای فیلترها
  await query("INSERT INTO balance_ledger (user_id, amount, kind, created_at) VALUES (9901, 111, 'adjust', now() - interval '60 days'), (9901, 222, 'adjust', now() - interval '200 days'), (9901, 333, 'adjust', now() - interval '400 days')");

  const kinds = await query<{ user_id: number; kind: string }>("SELECT user_id, kind FROM balance_ledger WHERE user_id = ANY($1) AND balance_after IS NOT NULL ORDER BY id", [ids]);
  assert.deepEqual(kinds.map((k) => `${k.user_id}:${k.kind}`), ["9901:deposit", "9902:referral", "9901:hourly", "9901:hourly", "9901:hourly", "9901:adjust"]);

  await cb("wallet");
  assert.match(msg().text, /97,500/);
  assert.deepEqual(datas(), ["inv:30:0", "home"]);

  await cb("inv:30:0");
  assert.match(html(), /هزینه ساعتی #7 \(3 ساعت\)/);
  assert.match(html(), /−1,500/);
  assert.match(html(), /100,000 تومان/);
  assert.match(html(), /2,500 تومان/);
  assert.ok(!html().includes("+111"));
  await cb("inv:90:0");
  assert.ok(html().includes("+111") && !html().includes("+222"));
  await cb("inv:365:0");
  assert.ok(html().includes("+222") && !html().includes("+333"));

  // صفحه‌بندی: 5 ردیف بالا + 12 ردیف = 17 ← 3 صفحه
  await query("INSERT INTO balance_ledger (user_id, amount, kind) SELECT 9901, g, 'adjust' FROM generate_series(1,12) g");
  await cb("inv:365:0");
  assert.match(html(), /صفحه 1 از 3/);
  assert.ok(datas().includes("inv:365:1"));
  await cb("inv:365:999");
  assert.match(html(), /صفحه 3 از 3/);
  assert.ok(datas().includes("inv:365:1") && !datas().includes("inv:365:3"));

  // اگر تلگرام rich را نپذیرد ← متن معمولی
  richOk = false;
  await cb("inv:30:0");
  assert.ok(out.some((o) => o.method === "editMessageText" && typeof o.payload.text === "string" && o.payload.text.includes("صورت حساب")));

  await clean();
  await pool.end();
  console.log("✅ wallet tests passed");
}
main().catch((e) => { console.error(e); process.exit(1); });
