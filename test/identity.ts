/**
 * احراز هویت خرید سرور ایران با ربات واقعی (تلگرام شبیه‌ساز) + زحل شبیه‌ساز + Postgres.
 * اجرا: npm run test:identity
 */
import assert from "node:assert/strict";
import http from "node:http";

async function main() {
  const calls: any[] = [];
  let mode: "matched" | "mismatch" | "invalid" | "down" = "matched";
  const srv = http.createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      calls.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b) });
      const send = (code: number, o: unknown) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
      if (mode === "down") return send(500, { result: 5, response_body: { data: {}, message: "x", error_code: "internal_error" } });
      if (mode === "invalid") return send(400, { result: 6, response_body: { data: {}, message: "bad", error_code: "invalid" } });
      send(200, { result: 1, response_body: { data: { matched: mode === "matched" }, message: "موفق", error_code: null } });
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  Object.assign(process.env, { BOT_TOKEN: "123456:TESTTOKEN", ADMIN_IDS: "900", ZOHAL_TOKEN: "zt", ZOHAL_BASE_URL: `http://127.0.0.1:${(srv.address() as any).port}` });

  const { getBot } = await import("../src/bot/index");
  const { query, queryOne, pool } = await import("../src/core");
  const { parseMobile, parseNationalCode } = await import("../src/lib/identity");
  await query("DELETE FROM card_invoices WHERE user_id IN (900, 911, 912, 913)");
  await query("DELETE FROM users WHERE id IN (900, 911, 912, 913)");

  const bot = getBot();
  const out: { method: string; payload: any }[] = [];
  bot.api.config.use(async (_p, method, payload) => {
    out.push({ method, payload });
    if (method === "getMe") return { ok: true, result: { id: 1, is_bot: true, first_name: "t", username: "tbot" } } as any;
    if (method === "sendMessage" || method === "sendRichMessage" || method.startsWith("edit")) return { ok: true, result: { message_id: 1, chat: { id: 911 }, date: 0 } } as any;
    return { ok: true, result: true } as any;
  });
  await bot.init();
  let n = 1, id = 911;
  const from = () => ({ id, is_bot: false, first_name: "u", username: "usr" });
  const msg = () => ({ message_id: 5, date: 0, chat: { id, type: "private" }, text: "m" });
  const cb = async (data: string) => { out.length = 0; await bot.handleUpdate({ update_id: n++, callback_query: { id: String(n), from: from(), chat_instance: "x", data, message: msg() } } as any); };
  const say = async (text: string) => { out.length = 0; await bot.handleUpdate({ update_id: n++, message: { ...msg(), message_id: n, from: from(), text } } as any); };
  const text = () => out.map((o) => o.payload.text ?? o.payload.caption ?? o.payload.rich_message?.html ?? "").join("\n");
  const buttons = () => out.flatMap((o) => (o.payload.reply_markup?.inline_keyboard ?? []).flat()).map((b: any) => b.callback_data);
  const row = () => queryOne<any>("SELECT * FROM user_identity WHERE user_id=$1", [id]);
  const fill = async (mobile = "۰۹۳۶۹۵۵۰۵۶۹") => { await say("محمد باقری"); await say("0084575948"); await say(mobile); };

  assert.equal(parseNationalCode("0084575948"), "0084575948");
  assert.equal(parseNationalCode("0084575949"), null);
  assert.equal(parseNationalCode("1111111111"), null);
  for (const m of ["09121234567", "+989121234567", "00989121234567", "9121234567", "۰۹۱۲-۱۲۳۴۵۶۷"]) assert.equal(parseMobile(m), "09121234567", m);
  assert.equal(parseMobile("0912123456"), null);

  // هر سه دیتاسنتر و دکمه‌های قدیمی خرید قفل‌اند؛ غیرایرانی‌ها نه
  for (const d of ["dc:pishgaman", "dc:respina", "dc:fanava", "pg:p:x:0:0", "rs:b:h:x:1:y", "fn:o:x:1"]) {
    await cb(d);
    assert.ok(text().includes("انجام نشده") && buttons().includes("kyc:start"), d);
  }
  await cb("dc:cgi");
  assert.ok(!text().includes("احراز هویت"));

  // مسیر خرید عمومی (buyc) هم بسته است
  const plan = await queryOne<{ id: number }>("INSERT INTO plans (name,cpu,ram_gb,disk_gb,hourly_price,datacenter) VALUES ('kyc-t',1,1,10,100,'respina') RETURNING id");
  await query("UPDATE users SET balance=1000000 WHERE id=$1", [id]);
  await cb(`buyc:h:${plan!.id}:x:y`);
  assert.ok(text().includes("انجام نشده"));
  assert.equal((await queryOne<any>("SELECT count(*)::int n FROM services WHERE user_id=$1", [id]))!.n, 0);

  await cb("dc:respina");
  await cb("kyc:start");
  assert.ok(text().includes("گام ۱ از ۳"));
  await say("Ali");
  assert.ok(text().includes("به فارسی"));
  await say("محمد باقری");
  assert.ok(text().includes("گام ۲ از ۳") && text().includes("<b>محمد</b>") && buttons().includes("kyc:name"));
  await say("123");
  assert.ok(text().includes("کد ملی نامعتبر"));
  assert.equal(calls.length, 0);

  // عدم تطابق ← چیزی تأیید نمی‌شود و دوباره پرسیده می‌شود
  mode = "mismatch";
  await say("۰۰۸۴۵۷۵۹۴۸");
  assert.ok(text().includes("گام ۳ از ۳"));
  await say("09369550569");
  assert.ok(text().includes("تأیید نشد") && buttons().includes("kyc:start"));
  assert.deepEqual(calls[0], { url: "/api/v0/services/inquiry/shahkar", auth: "Bearer zt", body: { mobile: "09369550569", national_code: "0084575948" } });
  assert.equal((await row()).verified_at, null);
  await cb("dc:respina");
  assert.ok(text().includes("انجام نشده"));

  // قطعی زحل: نه تأیید، نه کسر از سهمیه
  mode = "down";
  await cb("kyc:start"); await fill();
  assert.ok(text().includes("در دسترس نیست"));
  assert.equal((await row()).attempts, 1);

  // تأیید موفق
  mode = "matched";
  await cb("kyc:start"); await fill();
  assert.ok(text().includes("با موفقیت انجام شد") && buttons().includes("dc:respina"));
  const r = await row();
  assert.ok(r.verified_at && r.mobile === "09369550569" && r.national_code === "0084575948" && r.last_name === "باقری");

  // فقط یک بار: دیگر پرسیده نمی‌شود
  const before = calls.length;
  for (const d of ["dc:pishgaman", "dc:respina", "dc:fanava"]) { await cb(d); assert.ok(!text().includes("احراز هویت"), d); }
  await cb("kyc");
  assert.ok(text().includes("تأیید شده"));
  await cb("kyc:start");
  assert.ok(text().includes("تأیید شده"));
  assert.equal(calls.length, before);

  // سقف ۵ استعلام در ۲۴ ساعت
  id = 912;
  mode = "invalid";
  await say("/start");
  for (let i = 0; i < 5; i++) { await cb("kyc:start"); await fill(); assert.ok(text().includes("تأیید نشد")); }
  const c = calls.length;
  await cb("kyc:start"); await fill();
  assert.ok(text().includes("تعداد تلاش‌های امروز"));
  assert.equal(calls.length, c);
  await query("UPDATE user_identity SET window_start = now() - interval '25 hours' WHERE user_id=$1", [id]);
  mode = "matched";
  await cb("kyc:start"); await fill();
  assert.ok(text().includes("با موفقیت"));

  // ادمین (ADMIN_IDS) بدون احراز هویت از دروازه‌ی خرید رد می‌شود
  id = 900;
  await say("/start");
  for (const d of ["dc:pishgaman", "dc:respina", "dc:fanava", `buyc:h:${plan!.id}:x:y`]) {
    await cb(d);
    assert.ok(!text().includes("انجام نشده") && !buttons().includes("kyc:start"), d);
  }
  assert.equal(await row(), null);

  // ── کارت‌به‌کارت: اول احراز هویت، بعد اطلاعات واریز ──
  const { config } = await import("../src/core/config");
  const { setSetting } = await import("../src/core/settings");
  config.blu.apiKey = "test-key-0123456789";
  await setSetting("blu_card", "6219-8610-1111-2222");
  const invoices = async () => (await queryOne<any>("SELECT count(*)::int n FROM card_invoices WHERE user_id=$1", [id]))!.n;
  const toCard = async () => { await cb("topup"); await say("250000"); await cb("pay:card"); };

  id = 913;
  mode = "matched";
  await say("/start");
  await toCard();
  assert.ok(text().includes("انجام نشده") && buttons().includes("kyc:start") && !text().includes("6219"));
  assert.equal(await invoices(), 0);
  mode = "mismatch"; // تلاش ناموفق: مبلغ حفظ می‌شود ولی کارت نشان داده نمی‌شود
  await cb("kyc:start"); await fill();
  assert.ok(text().includes("تأیید نشد") && !text().includes("6219"));
  mode = "matched";
  await cb("kyc:start"); await fill();
  assert.ok(text().includes("با موفقیت") && text().includes("6219-8610-1111-2222") && text().includes("250,"));
  assert.equal(await invoices(), 1);
  await toCard(); // بار دوم مستقیم
  assert.ok(text().includes("6219") && !text().includes("احراز هویت"));

  id = 900; // ادمین معاف
  await toCard();
  assert.ok(text().includes("6219") && !text().includes("احراز هویت"));
  assert.equal(await row(), null);

  id = 911; // کسی که برای خرید سرور احراز شده، برای کارت‌به‌کارت دوباره پرسیده نمی‌شود
  await toCard();
  assert.ok(text().includes("6219") && !text().includes("احراز هویت"));

  await query("DELETE FROM plans WHERE id=$1", [plan!.id]);
  await query("DELETE FROM card_invoices WHERE user_id IN (900, 911, 912, 913)");
  await query("DELETE FROM users WHERE id IN (900, 911, 912, 913)");
  console.log("✅ identity: همه‌ی آزمون‌ها موفق");
  await pool.end();
  srv.close();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
