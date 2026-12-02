/**
 * تست ماژول پیام‌های Rich (بدون دیتابیس): تولید HTML جدول/دکمه، escape، تقسیم ردیف‌های بیش از ۸ دکمه،
 * نسخه‌ی fallback (متن + کیبورد) و رفتار showRich: ویرایش در callback، پیام تازه در دستور، fallback روی ۴۰۴ (و حافظه‌ی ۵ دقیقه‌ای).
 * اجرا: npm run test:rich
 */
import assert from "node:assert/strict";
import { GrammyError, InlineKeyboard } from "grammy";

async function main() {
  Object.assign(process.env, { DATABASE_URL: process.env.DATABASE_URL ?? "postgres://x:y@127.0.0.1:1/z", BOT_TOKEN: process.env.BOT_TOKEN ?? "1:x", ADMIN_IDS: "1" });
  const R = await import("../src/bot/rich");

  const tests: [string, () => Promise<void>][] = [];
  const t = (n: string, f: () => Promise<void>) => tests.push([n, f]);

  t("toHtml: عنوان، پاراگراف، جدول با سرستون، جدول key-value و escape متن خانه‌ها", async () => {
    const h = R.toHtml([
      { t: "h", text: "⚡ انتخاب <سرور>" },
      { t: "p", html: "لوکیشن: <b>x</b><br>خط دوم" },
      { t: "table", head: ["هارد", "رم"], rows: [["10GB SSD", "1GB & more"]] },
      { t: "table", kv: true, rows: [["🏢 دیتاسنتر", "CGI"]] },
    ]);
    assert.equal(h,
      "<h3>⚡ انتخاب &lt;سرور&gt;</h3><p>لوکیشن: <b>x</b><br>خط دوم</p>" +
      "<table bordered compact><tr><th>هارد</th><th>رم</th></tr><tr><td>10GB SSD</td><td>1GB &amp; more</td></tr></table>" +
      "<table bordered compact><tr><th>🏢 دیتاسنتر</th><td>CGI</td></tr></table>");
  });
  t("toHtml: دکمه‌ها داخل tg-button-row با data/style؛ attributeها escape می‌شوند؛ بیش از ۸ دکمه به چند ردیف تقسیم می‌شود", async () => {
    const h = R.toHtml([{ t: "btns", btns: [R.btn("🇫🇮 فنلاند", "cg:c:fi"), R.btn('A"B <x>', 'd"1', "success")] }]);
    assert.equal(h, '<tg-button-row><tg-button type="callback_data" data="cg:c:fi">🇫🇮 فنلاند</tg-button><tg-button type="callback_data" data="d&quot;1" style="success">A"B &lt;x&gt;</tg-button></tg-button-row>');
    const many = R.toHtml([{ t: "btns", btns: Array.from({ length: 10 }, (_, i) => R.btn(String(i), `d${i}`)) }]);
    assert.equal((many.match(/<tg-button-row>/g) ?? []).length, 2);
    assert.equal((many.match(/<tg-button /g) ?? []).length, 10);
    assert.ok(/<tg-button-row>(<tg-button [^>]+>\d<\/tg-button>){8}<\/tg-button-row>/.test(many)); // ردیف اول دقیقاً ۸
  });
  t("toFallback: متن (عنوان bold، جدول با «|»)، دکمه‌ها به کیبورد، و کیبورد اضافه (بازگشت) در انتها", async () => {
    const f = R.toFallback(
      [{ t: "h", text: "عنوان" }, { t: "p", html: "a<br>b" }, { t: "table", head: ["x", "y"], rows: [["1", "2"]] }, { t: "btns", btns: [R.btn("A", "a", "primary"), R.btn("B", "b"), R.btn("C", "c"), R.btn("D", "d")] }],
      new InlineKeyboard().text("🏢 بازگشت", "intl"),
    );
    assert.equal(f.text, "<b>عنوان</b>\n\na\nb\n\n<b>x | y</b>\n1 | 2");
    assert.deepEqual(f.kb.inline_keyboard.map((r) => r.map((b) => (b as any).callback_data)), [["a", "b", "c"], ["d"], ["intl"]]);
    assert.equal((f.kb.inline_keyboard[0]![0] as any).style, "primary");
  });

  const fakeCtx = (opts: { callback: boolean; fail?: (method: string) => unknown }) => {
    const calls: Array<{ m: string; p: any }> = [];
    const raw = new Proxy({}, { get: (_t, m: string) => async (p: any) => { calls.push({ m, p }); const e = opts.fail?.(m); if (e) throw e; return { message_id: 9 }; } });
    const api: any = { raw, deleteMessage: async (c: number, m: number) => { calls.push({ m: "deleteMessage", p: { c, m } }); return true; }, sendMessage: async (c: number, tx: string, o: any) => { calls.push({ m: "sendMessage", p: { c, tx, o } }); return {}; } };
    const ctx: any = {
      chat: { id: 7 }, api,
      callbackQuery: opts.callback ? { message: { message_id: 5, chat: { id: 7 } } } : undefined,
      answerCallbackQuery: async (a: any) => { calls.push({ m: "answerCallbackQuery", p: a }); return true; },
      editMessageText: async (tx: string, o: any) => { calls.push({ m: "FALLBACK_edit", p: { tx, o } }); return true; },
      reply: async (tx: string, o: any) => { calls.push({ m: "FALLBACK_reply", p: { tx, o } }); return {}; },
    };
    return { ctx, calls };
  };
  const blocks: any[] = [{ t: "h", text: "x" }];
  const noMod = new GrammyError("x", { ok: false, error_code: 400, description: "Bad Request: message is not modified" } as any, "editMessageText", {});
  const notFound = new GrammyError("x", { ok: false, error_code: 404, description: "Not Found" } as any, "sendRichMessage", {});
  const cantEdit = new GrammyError("x", { ok: false, error_code: 400, description: "Bad Request: message can't be edited" } as any, "editMessageText", {});

  t("showRich در callback: همان پیام با editMessageText و rich_message (+is_rtl و reply_markup) ویرایش می‌شود", async () => {
    R.resetRichState();
    const { ctx, calls } = fakeCtx({ callback: true });
    await R.showRich(ctx, blocks, { kb: new InlineKeyboard().text("b", "intl") });
    const e = calls.find((c) => c.m === "editMessageText")!;
    assert.deepEqual([e.p.chat_id, e.p.message_id, e.p.rich_message], [7, 5, { html: "<h3>x</h3>", is_rtl: true }]);
    assert.ok(e.p.reply_markup);
    assert.ok(calls.some((c) => c.m === "answerCallbackQuery"));
    assert.ok(!calls.some((c) => c.m === "sendRichMessage"));
  });
  t("showRich: «message is not modified» خطا نیست؛ پیام تازه نمی‌فرستد", async () => {
    R.resetRichState();
    const { ctx, calls } = fakeCtx({ callback: true, fail: (m) => (m === "editMessageText" ? noMod : null) });
    await R.showRich(ctx, blocks);
    assert.ok(!calls.some((c) => c.m === "sendRichMessage" || c.m.startsWith("FALLBACK")));
  });
  t("showRich: ویرایش ممکن نیست (مثلاً پیام معمولی) ← پیام rich تازه + حذف پیام قبلی", async () => {
    R.resetRichState();
    const { ctx, calls } = fakeCtx({ callback: true, fail: (m) => (m === "editMessageText" ? cantEdit : null) });
    await R.showRich(ctx, blocks);
    assert.ok(calls.some((c) => c.m === "sendRichMessage"));
    assert.ok(calls.some((c) => c.m === "deleteMessage" && c.p.m === 5));
  });
  t("showRich بدون callback (دستور): sendRichMessage", async () => {
    R.resetRichState();
    const { ctx, calls } = fakeCtx({ callback: false });
    await R.showRich(ctx, blocks);
    assert.equal(calls[0]!.m, "sendRichMessage");
    assert.ok(!calls.some((c) => c.m === "deleteMessage"));
  });
  t("showRich: متد ناشناخته (404) ← fallback متنی + کیبورد؛ بعدی‌ها تا ۵ دقیقه rich را دوباره امتحان نمی‌کنند", async () => {
    R.resetRichState();
    const a = fakeCtx({ callback: false, fail: (m) => (m === "sendRichMessage" ? notFound : null) });
    const origErr = console.error; console.error = () => {};
    await R.showRich(a.ctx, [{ t: "h", text: "x" }, { t: "btns", btns: [R.btn("A", "a")] }]);
    console.error = origErr;
    assert.ok(a.calls.some((c) => c.m === "FALLBACK_reply" || c.m === "sendMessage" || c.m === "FALLBACK_edit"));
    const b = fakeCtx({ callback: false });
    await R.showRich(b.ctx, blocks);
    assert.ok(!b.calls.some((c) => c.m === "sendRichMessage"), "نباید دوباره rich امتحان شود");
    R.resetRichState();
  });
  t("editRichAt: پیام مشخص را ویرایش می‌کند؛ اگر نشد پیام تازه", async () => {
    R.resetRichState();
    const a = fakeCtx({ callback: false });
    await R.editRichAt(a.ctx, 7, 33, blocks);
    assert.deepEqual([a.calls[0]!.m, a.calls[0]!.p.message_id], ["editMessageText", 33]);
    const b = fakeCtx({ callback: false, fail: (m) => (m === "editMessageText" ? cantEdit : null) });
    await R.editRichAt(b.ctx, 7, 33, blocks);
    assert.ok(b.calls.some((c) => c.m === "sendRichMessage"));
  });

  let failed = 0;
  for (const [name, f] of tests) {
    try { await f(); console.log("✅", name); } catch (e) { failed++; console.log("❌", name, "\n   ", e instanceof Error ? e.message : e); }
  }
  console.log(failed ? `\n${failed} تست ناموفق` : `\nهمه‌ی ${tests.length} تست پیام Rich سبز است`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
