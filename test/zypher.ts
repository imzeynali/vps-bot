/** پرداخت کریپتو با Zypher شبیه‌سازی‌شده + Postgres (بعد از npm run migrate). فقط روی دیتابیس تست. اجرا: npm run test:zypher */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";

async function main() {
  const invoices = new Map<string, any>();
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const sign = createHmac("sha256", "SECRET").update(`${req.headers["x-api-timestamp"]}.${req.method}.${req.url}.${body}`).digest("hex");
      if (req.headers["x-api-sign"] !== sign) return void res.writeHead(401).end("bad sign");
      let inv: any;
      if (req.method === "POST") {
        const b = JSON.parse(body);
        const id = `inv-${b.orderId}-${Date.now()}`;
        inv = { id, orderId: b.orderId, fiatAmount: b.fiatAmount, fiatCurrency: b.fiatCurrency, status: "PENDING", paymentUrl: `/pay/${id}` };
        invoices.set(id, inv);
      } else inv = invoices.get(req.url!.split("/").pop()!);
      res.writeHead(inv ? 200 : 404, { "Content-Type": "application/json" }).end(JSON.stringify(inv ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  Object.assign(process.env, {
    BOT_TOKEN: "123456:TESTTOKEN", ADMIN_IDS: "900", USDT_RATE: "100000",
    ZYPHER_API_KEY: "live_x", ZYPHER_API_SECRET: "SECRET", ZYPHER_BASE_URL: `http://127.0.0.1:${(server.address() as any).port}/api`,
  });
  const { getBot } = await import("../src/bot/index");
  const { query, queryOne, pool } = await import("../src/lib/db");
  const { POST } = await import("../app/api/zypher/webhook/route");
  const { reconcileCrypto, cryptoAvailable } = await import("../src/lib/cryptoPay");
  const { config } = await import("../src/lib/config");

  await query("INSERT INTO users (id) VALUES (9702)");
  await query("INSERT INTO users (id, referrer_id) VALUES (9701, 9702)");
  const bot = getBot();
  const out: any[] = [];
  bot.api.config.use(async (_p, method, payload: any) => {
    out.push(payload);
    if (method === "getMe") return { ok: true, result: { id: 1, is_bot: true, first_name: "t", username: "tbot" } } as any;
    return { ok: true, result: { message_id: 1, chat: { id: 9701 }, date: 0 } } as any;
  });
  await bot.init();
  let n = 1;
  const from = { id: 9701, is_bot: false, first_name: "u" };
  const chat = { id: 9701, type: "private" };
  const say = async (text: string) => { out.length = 0; await bot.handleUpdate({ update_id: n++, message: { message_id: n, date: 0, chat, from, text, ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.length }] } : {}) } } as any); };
  const cb = async (data: string) => { out.length = 0; await bot.handleUpdate({ update_id: n++, callback_query: { id: String(n), from, chat_instance: "x", data, message: { message_id: 5, date: 0, chat, text: "m" } } } as any); };
  const buttons = () => out.flatMap((o) => (o.reply_markup?.inline_keyboard ?? []).flat());
  const balance = async (id: number) => (await queryOne<{ balance: number }>("SELECT balance FROM users WHERE id=$1", [id]))!.balance;
  const hook = (id: string, secret = "SECRET") => {
    const raw = JSON.stringify({ event: "invoice.paid", data: { invoiceId: id } });
    return POST(new Request("http://x/api/zypher/webhook", { method: "POST", body: raw, headers: { "x-webhook-signature": createHmac("sha256", secret).update(raw).digest("hex") } }));
  };
  const start = async () => {
    await cb("topup");
    await say("250000");
    assert.deepEqual(buttons().slice(0, 3).map((b: any) => b.callback_data), ["pay:zibal", "pay:card", "pay:crypto"]);
    await cb("pay:crypto");
    const check = buttons().find((b: any) => b.callback_data?.startsWith("zcheck:"));
    assert.ok(check);
    return { check: check.callback_data as string, inv: [...invoices.values()].at(-1) };
  };

  await say("/start");
  const a = await start();
  assert.equal(a.inv.fiatAmount, "2.50");
  await cb("pay:crypto"); // دوباره زدن فاکتور دوم نمی‌سازد
  assert.equal(invoices.size, 1);

  // وبهوک با امضای غلط رد می‌شود؛ وبهوک قبل از پرداخت واقعی چیزی شارژ نمی‌کند
  assert.equal((await hook(a.inv.id, "wrong")).status, 401);
  assert.equal((await hook(a.inv.id)).status, 200);
  assert.equal(await balance(9701), 0);

  a.inv.status = "PAID";
  await Promise.all([hook(a.inv.id), hook(a.inv.id), cb(a.check)]);
  assert.equal(await balance(9701), 250000);
  assert.equal(await balance(9702), 25000);

  // وبهوک نرسیده: cron شارژ می‌کند
  const b = await start();
  b.inv.status = "OVERPAID";
  assert.equal(await reconcileCrypto(bot.api), 1);
  assert.equal(await balance(9701), 500000);

  // حالت آزمایشی فقط برای ادمین
  config.zypher.apiKey = "test_x";
  assert.equal(await cryptoAvailable(9701), false);
  assert.equal(await cryptoAvailable(900), true);

  console.log("✅ zypher: همه‌ی آزمون‌ها موفق");
  server.close();
  await pool.end();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
