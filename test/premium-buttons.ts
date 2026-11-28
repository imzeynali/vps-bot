/**
 * تست ایموجی پرمیوم دکمه‌ها (بدون دیتابیس و تلگرام): یکپارچگی پک ۹۸تایی، تطبیق پیشوند (با/بدون FE0F و ZWJ)،
 * بازنویسی دکمه‌ها، انتخاب مدل، و رفتار مبدل (موفق، رد شدن آیکون ← تکرار بدون آیکون، خطای دیگر، خاموش).
 * اجرا: npm run test:buttons
 */
import assert from "node:assert/strict";
import http from "node:http";
import { Bot, GrammyError, InlineKeyboard } from "grammy";

async function main() {
  Object.assign(process.env, { DATABASE_URL: process.env.DATABASE_URL ?? "postgres://x:y@127.0.0.1:1/z", BOT_TOKEN: process.env.BOT_TOKEN ?? "1:x", ADMIN_IDS: "1" });
  const { PACK } = await import("../src/bot/emojiPack");
  const B = await import("../src/bot/premiumButtons");

  const deps = (over: Partial<import("../src/bot/premiumButtons").Deps> = {}) => ({
    enabled: async () => true, variantOf: async () => 0, irId: async () => null, onRejected: async () => {}, ...over,
  });
  const kb = (...rows: Array<Array<Record<string, unknown>>>) => ({ inline_keyboard: rows });

  const tests: [string, () => Promise<void>][] = [];
  const t = (n: string, f: () => Promise<void>) => tests.push([n, f]);

  t("پک: ۹۸ ورودی، شناسه‌ها یکتا و ۱۹ رقمی، ایموجی‌های چندمدلی درست", async () => {
    assert.equal(PACK.length, 98);
    assert.equal(new Set(PACK.map(([, id]) => id)).size, 98);
    assert.ok(PACK.every(([, id]) => /^\d{19}$/.test(id)));
    const n = (k: string) => B.VARIANTS.get(k)?.length;
    assert.deepEqual([n("🏪"), n("🛒"), n("⚙"), n("✅"), n("✔"), n("📋"), n("📃"), n("↕")], [2, 2, 3, 3, 3, 3, 3, 3]);
    assert.equal(B.VARIANTS.get("🛒")![0], "5345976085735558094"); // شماره 6
    assert.equal(B.VARIANTS.get("⬅")![0], "5348414733806484250"); // شماره 87
    assert.equal(B.VARIANTS.get("\u{1F441}\u200d\u{1F5E8}")![0], "5348183728990468765"); // شماره 9
  });
  t("stripPrefix: با/بدون FE0F، فاصله‌ی ابتدا، بی‌تطبیق و ZWJ", async () => {
    assert.equal(B.stripPrefix("🛒 خرید سرویس", "🛒"), "خرید سرویس");
    assert.equal(B.stripPrefix("⚙️ تنظیمات", "⚙"), "تنظیمات");
    assert.equal(B.stripPrefix("⚙ تنظیمات", "⚙"), "تنظیمات");
    assert.equal(B.stripPrefix("  ⬅️ بازگشت", "⬅"), "بازگشت");
    assert.equal(B.stripPrefix("خرید 🛒", "🛒"), null);
    assert.equal(B.stripPrefix("🛒", "🛒"), "");
    assert.equal(B.stripPrefix("\u{1F441}\u200d\u{1F5E8} مشاهده", "\u{1F441}\u200d\u{1F5E8}"), "مشاهده");
  });
  t("بازنویسی: آیکون پرمیوم + متن بدون ایموجی؛ callback_data و ردیف‌ها دست‌نخورده", async () => {
    const orig = kb([{ text: "🛒 خرید سرویس", callback_data: "buy" }, { text: "👤 حساب من", callback_data: "me" }], [{ text: "⬅️ بازگشت", callback_data: "home" }]);
    const { markup, changed } = await B.rewriteMarkup(orig as never, deps());
    assert.equal(changed, true);
    assert.deepEqual(markup.inline_keyboard[0]![0], { text: "خرید سرویس", callback_data: "buy", icon_custom_emoji_id: "5345976085735558094" });
    assert.deepEqual(markup.inline_keyboard[0]![1], { text: "حساب من", callback_data: "me", icon_custom_emoji_id: "5346136537123801643" });
    assert.deepEqual(markup.inline_keyboard[1]![0], { text: "بازگشت", callback_data: "home", icon_custom_emoji_id: "5348414733806484250" });
    assert.equal(orig.inline_keyboard[0]![0]!.text, "🛒 خرید سرویس"); // ورودی تغییر نمی‌کند
  });
  t("انتخاب مدل: variantOf مدل دوم ⚙️ را می‌دهد و خارج از بازه به آخرین مدل محدود می‌شود", async () => {
    const one = async (v: number) => (await B.rewriteMarkup(kb([{ text: "⚙️ تنظیمات", callback_data: "s" }]) as never, deps({ variantOf: async () => v }))).markup.inline_keyboard[0]![0]!.icon_custom_emoji_id;
    assert.equal(await one(0), "5346115646402869647");
    assert.equal(await one(1), "5348292765325212780");
    assert.equal(await one(2), "5346001318668419220");
    assert.equal(await one(99), "5346001318668419220");
  });
  t("ZWJ: «👁‍🗨» به مدل خودش می‌رسد نه «👁»", async () => {
    const r = await B.rewriteMarkup(kb([{ text: "\u{1F441}\u200d\u{1F5E8} نمایش", callback_data: "a" }, { text: "👁 دیدن", callback_data: "b" }]) as never, deps());
    assert.deepEqual(r.markup.inline_keyboard[0]!.map((b) => b.icon_custom_emoji_id), ["5348183728990468765", "5348461076503609002"]);
  });
  t("دست‌نخورده: ایموجی ناموجود (❌ 🔙)، دکمه‌ی دارای آیکون، فقط‌ایموجی، بدون متن، دکمه‌ی url", async () => {
    const rows = kb(
      [{ text: "❌ انصراف", callback_data: "x" }, { text: "🔙 منو", callback_data: "m" }],
      [{ text: "تنظیمات", callback_data: "t" }, { text: "✅", callback_data: "ok" }],
      [{ text: "رشته", callback_data: "i", icon_custom_emoji_id: "111" }, { text: "🛒 سایت", url: "https://e.com" }],
    );
    const r = await B.rewriteMarkup(rows as never, deps());
    assert.equal(r.markup.inline_keyboard[0]![0]!.icon_custom_emoji_id, undefined);
    assert.equal(r.markup.inline_keyboard[1]![1]!.text, "✅"); // متن خالی نمی‌شود
    assert.equal(r.markup.inline_keyboard[2]![0]!.icon_custom_emoji_id, "111");
    assert.equal(r.markup.inline_keyboard[2]![1]!.url, "https://e.com");
    assert.equal(r.markup.inline_keyboard[2]![1]!.icon_custom_emoji_id, "5345976085735558094");
    assert.equal((await B.rewriteMarkup(kb([{ text: "❌ x", callback_data: "x" }]) as never, deps())).changed, false);
  });
  t("پرچم ایران با شناسه‌ی جدا (/setemoji) هم در همین مبدل اعمال می‌شود", async () => {
    const r = await B.rewriteMarkup(kb([{ text: "🇮🇷 ایران", callback_data: "loc:ir" }]) as never, deps({ irId: async () => "6296527291224695668" }));
    assert.deepEqual(r.markup.inline_keyboard[0]![0], { text: "ایران", callback_data: "loc:ir", icon_custom_emoji_id: "6296527291224695668" });
  });
  t("مبدل: درخواست بازنویسی‌شده ارسال می‌شود و payload اصلی تغییر نمی‌کند", async () => {
    const sent: any[] = [];
    const tf = B.makeTransformer(deps());
    const payload = { chat_id: 1, text: "x", reply_markup: kb([{ text: "🛒 خرید", callback_data: "b" }]) };
    const res = await tf(async (_m, p) => { sent.push(p); return { ok: true }; }, "sendMessage", payload);
    assert.deepEqual(res, { ok: true });
    assert.equal(sent[0].reply_markup.inline_keyboard[0][0].icon_custom_emoji_id, "5345976085735558094");
    assert.equal(payload.reply_markup.inline_keyboard[0]![0]!.text, "🛒 خرید");
  });
  t("مبدل: رد شدن آیکون (400) ← یک‌بار تکرار بدون آیکون + onRejected", async () => {
    const calls: any[] = [];
    let rejected = "";
    const tf = B.makeTransformer(deps({ onRejected: async (d) => { rejected = d; } }));
    const payload = { reply_markup: kb([{ text: "🛒 خرید", callback_data: "b" }]) };
    const res = await tf(async (_m, p) => {
      calls.push(p);
      if (calls.length === 1) throw new GrammyError("x", { ok: false, error_code: 400, description: "Bad Request: BUTTON_ICON_INVALID" } as never, "sendMessage", {});
      return "second";
    }, "sendMessage", payload);
    assert.equal(res, "second");
    assert.equal(calls.length, 2);
    assert.equal(calls[1].reply_markup.inline_keyboard[0][0].text, "🛒 خرید"); // نسخه‌ی اصلی
    assert.match(rejected, /ICON/);
  });
  t("مبدل: خطای نامربوط (مثل message is not modified) بازنویسی نمی‌شود و همان خطا پرتاب می‌شود", async () => {
    let rejected = false;
    const tf = B.makeTransformer(deps({ onRejected: async () => { rejected = true; } }));
    await assert.rejects(
      () => tf(async () => { throw new GrammyError("x", { ok: false, error_code: 400, description: "Bad Request: message is not modified" } as never, "editMessageText", {}); }, "editMessageText", { reply_markup: kb([{ text: "🛒 x", callback_data: "b" }]) }),
      (e: any) => e instanceof GrammyError && /not modified/.test(e.description),
    );
    assert.equal(rejected, false);
  });
  t("مبدل: خاموش، بدون reply_markup یا reply keyboard ← عبور بدون تغییر", async () => {
    const seen: any[] = [];
    const prev = async (_m: string, p: any) => { seen.push(p); return 1; };
    const payload = { reply_markup: kb([{ text: "🛒 خرید", callback_data: "b" }]) };
    await B.makeTransformer(deps({ enabled: async () => false }))(prev, "sendMessage", payload);
    await B.makeTransformer(deps())(prev, "sendMessage", { text: "x" });
    const reply = { reply_markup: { keyboard: [[{ text: "🛒 خرید" }]] } };
    await B.makeTransformer(deps())(prev, "sendMessage", reply);
    assert.equal(seen[0], payload);
    assert.deepEqual(seen[1], { text: "x" });
    assert.equal(seen[2], reply);
  });

  t("یکپارچگی با grammY: ctx.reply با InlineKeyboard واقعی از مبدل رد می‌شود و بدنه‌ی HTTP آیکون دارد", async () => {
    const bodies: any[] = [];
    const srv = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        bodies.push({ url: req.url, body: JSON.parse(Buffer.concat(chunks).toString() || "{}") });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, result: { message_id: 1, date: 1, chat: { id: 1, type: "private" } } }));
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as any).port;
    const bot = new Bot("1:TEST", { botInfo: { id: 1, is_bot: true, first_name: "b", username: "b", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false } as never, client: { apiRoot: `http://127.0.0.1:${port}` } });
    bot.api.config.use(B.makeTransformer(deps()) as never);
    bot.on("message", (ctx) => ctx.reply("منو", { reply_markup: new InlineKeyboard().text("🛒 خرید سرویس", "buy").text("⚙️ تنظیمات", "s").row().text("❌ انصراف", "x") }));
    await bot.handleUpdate({ update_id: 1, message: { message_id: 5, date: 1, chat: { id: 1, type: "private" }, from: { id: 1, is_bot: false, first_name: "u" }, text: "hi" } } as never);
    srv.closeAllConnections?.(); srv.close();
    const sent = bodies.find((b) => /sendMessage/.test(b.url))!;
    const rm = typeof sent.body.reply_markup === "string" ? JSON.parse(sent.body.reply_markup) : sent.body.reply_markup;
    assert.deepEqual(rm.inline_keyboard[0], [
      { text: "خرید سرویس", callback_data: "buy", icon_custom_emoji_id: "5345976085735558094" },
      { text: "تنظیمات", callback_data: "s", icon_custom_emoji_id: "5346115646402869647" },
    ]);
    assert.deepEqual(rm.inline_keyboard[1], [{ text: "❌ انصراف", callback_data: "x" }]);
  });

  let failed = 0;
  for (const [name, f] of tests) {
    try { await f(); console.log("✅", name); } catch (e) { failed++; console.log("❌", name, "\n   ", e instanceof Error ? e.message : e); }
  }
  console.log(failed ? `\n${failed} تست ناموفق` : `\nهمه‌ی ${tests.length} تست ایموجی دکمه‌ها سبز است`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
