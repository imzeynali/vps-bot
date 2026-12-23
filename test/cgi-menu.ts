/**
 * تست منوی خرید CGI با ربات واقعی (تلگرام شبیه‌سازی‌شده) + OpenStack شبیه‌ساز:
 * پیام‌های Rich: کشور ← (لوکیشن) ← سرور (فیلتر + جدول) ← توزیع ← نسخه ← نام ← دوره ← ساخت و تحویل. اجرا: npm run test:cgimenu
 */
import assert from "node:assert/strict";
import { GrammyError } from "grammy";
import { startMockOS } from "./mock-openstack";

async function main() {
  const os = await startMockOS();
  Object.assign(process.env, {
    BOT_TOKEN: "123456:TESTTOKEN", ADMIN_IDS: "900",
    CGI_AUTH_URL: `http://127.0.0.1:${os.port}/identity/v3`, CGI_APP_CRED_ID: "CID", CGI_APP_CRED_SECRET: "CSEC",
    CGI_REGION: "r1", CGI_SECURITY_GROUP: "allow_all", CGI_TIMEOUT_MS: "3000", CGI_BUILD_TIMEOUT_MS: "3000", CGI_POLL_MS: "50",
  });
  const { getBot } = await import("../src/bot/index");
  const { query, queryOne, pool } = await import("../src/core");
  const DC = await import("../src/datacenters");
  const { seedCatalog } = await import("../src/datacenters/cgi/seed");

  await query("TRUNCATE services, locations, os_templates, settings RESTART IDENTITY CASCADE");
  await query("DELETE FROM plans");
  await query("DELETE FROM users WHERE id IN (900, 901)");
  await query("INSERT INTO users (id, balance) VALUES (901, 5000000)");
  await query("DELETE FROM bandwidth_prices");
  await seedCatalog({ paris: "r1", nl: "r1", lv: "r2", lv2: "r1", fi: "r1" }, { bandwidth: false });

  const bot = getBot();
  const out: { method: string; payload: any }[] = [];
  const all: { method: string; payload: any }[] = [];
  let failRich = false; // شبیه‌سازی سروری که sendRichMessage را نمی‌شناسد
  bot.api.config.use(async (_prev, method, payload) => {
    out.push({ method, payload });
    all.push({ method, payload });
    if (failRich && (method === "sendRichMessage" || (method === "editMessageText" && (payload as any).rich_message))) {
      throw new GrammyError("x", { ok: false, error_code: 404, description: "Not Found" } as any, method, {});
    }
    if (method === "getMe") return { ok: true, result: { id: 1, is_bot: true, first_name: "t", username: "tbot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false } } as any;
    if (method === "sendMessage" || method === "sendRichMessage" || method.startsWith("edit")) return { ok: true, result: { message_id: 1, chat: { id: 901 }, date: 0 } } as any;
    return { ok: true, result: true } as any;
  });
  await bot.init();

  let n = 1;
  const user = { id: 901, is_bot: false, first_name: "u", username: "usr" };
  const cb = async (data: string) => {
    out.length = 0;
    await bot.handleUpdate({ update_id: n++, callback_query: { id: String(n), from: user, chat_instance: "x", data, message: { message_id: 5, date: 0, chat: { id: 901, type: "private" }, text: "m" } } } as any);
  };
  const admin = { id: 900, is_bot: false, first_name: "a", username: "adm" };
  const say = async (from: typeof user, textMsg: string) => {
    out.length = 0;
    const len = textMsg.indexOf(" ") > 0 ? textMsg.indexOf(" ") : textMsg.length;
    await bot.handleUpdate({ update_id: n++, message: { message_id: n, date: 0, chat: { id: from.id, type: "private" }, from, text: textMsg, entities: [{ offset: 0, length: len, type: "bot_command" }] } } as any);
  };
  const lastRich = () => [...out].reverse().find((o) => (o.method === "sendRichMessage" || o.method === "editMessageText") && o.payload.rich_message);
  const html = () => (lastRich()?.payload.rich_message.html as string) ?? "";
  const plain = () => html().replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/&amp;/g, "&").trim();
  /** دکمه‌های داخل پیام Rich */
  const rb = () => [...html().matchAll(/<tg-button type="callback_data" data="([^"]*)"(?: style="(\w+)")?>([^<]*)<\/tg-button>/g)].map((m) => ({ data: m[1]!, style: m[2], text: m[3]!.replace(/&amp;/g, "&") }));
  const rbBy = (text: string) => rb().find((b) => b.text === text);
  /** کیبورد inline زیر پیام */
  const last = () => [...out].reverse().find((o) => o.method === "sendMessage" || o.method === "editMessageText");
  const text = () => (last()?.payload.text as string) ?? "";
  const rows = (): { text: string; callback_data: string; style?: string }[][] => last()?.payload.reply_markup?.inline_keyboard ?? [];
  const labels = () => rows().map((r) => r.map((b) => b.text));
  const toast = () => out.find((o) => o.method === "answerCallbackQuery")?.payload.text as string | undefined;
  const planId = async (name: string) => (await queryOne<{ id: number }>("SELECT id FROM plans WHERE datacenter='cgi' AND name=$1", [name]))!.id;

  const tests: [string, () => Promise<void>][] = [];
  const t = (name: string, f: () => Promise<void>) => tests.push([name, f]);
  const base = (cond: boolean, msg: string) => assert.ok(cond, msg);

  t("بین‌الملل ← CGI: انتخاب کشور (rich): شمارش لوکیشن/کشور، دکمه‌های داخل متن، فقط یک دکمه‌ی inline زیر پیام", async () => {
    await cb("intl");
    assert.ok(labels().flat().includes("🇪🇺 CGI"));
    await cb("dc:cgi");
    assert.equal(lastRich()?.payload.rich_message.is_rtl, true);
    assert.ok(html().includes("<h3>🌍 انتخاب کشور — 🇪🇺 CGI</h3>"));
    assert.ok(plain().includes("دیتاسنتر CGI دارای 5 لوکیشن فعال در 4 کشور است."));
    assert.deepEqual(rb().map((b) => [b.text, b.data]), [["🇫🇮 فنلاند", "cg:c:fi"], ["🇳🇱 هلند", "cg:c:nl"], ["🇱🇻 لتونی (2)", "cg:c:lv"], ["🇫🇷 فرانسه", "cg:c:fr"]]);
    assert.equal((html().match(/<tg-button-row>/g) ?? []).length, 2); // سه‌تا‌سه‌تا
    assert.deepEqual(labels(), [["🏢 بازگشت به لیست دیتاسنترها"]]);
    assert.equal(rows()[0]![0]!.callback_data, "intl");
  });

  t("بیش از ۶ کشور: ۵ کشور + «سایر کشورها...»؛ صفحه‌ی دوم بقیه را نشان می‌دهد", async () => {
    await seedCatalog({ paris: "r1", nl: "r1", lv: "r2", lv2: "r1", fi: "r1", hk: "r1", us: "r1", de: "r1", gb: "r1" }, { bandwidth: false });
    await cb("dc:cgi");
    assert.equal(rb().length, 6);
    assert.deepEqual(rb().slice(0, 5).map((b) => b.data), ["cg:c:fi", "cg:c:nl", "cg:c:lv", "cg:c:de", "cg:c:fr"]);
    assert.deepEqual(rb()[5], { data: "cg:cm", style: undefined, text: "🌐 سایر کشورها..." });
    await cb("cg:cm");
    assert.deepEqual(rb().map((b) => b.data), ["cg:c:hk", "cg:c:us", "cg:c:gb", "cg:cl"]);
    await query("DELETE FROM locations WHERE key IN ('cgi_hk','cgi_us','cgi_de','cgi_gb')");
  });

  t("کشور با دو لوکیشن (لتونی): Riga 1 و Riga 2 + بازگشت به کشورها؛ کشور تک‌لوکیشن مستقیم به سرورها می‌رود", async () => {
    await cb("cg:c:lv");
    assert.ok(html().includes("<h3>📍 انتخاب لوکیشن — 🇱🇻 لتونی — 🇪🇺 CGI</h3>"));
    assert.ok(plain().includes("دیتاسنتر CGI دارای 2 لوکیشن فعال در لتونی است."));
    assert.deepEqual(rb().map((b) => [b.text, b.data]), [["Riga 1 📍", "cg:p:cgi_lv:0:0"], ["Riga 2 📍", "cg:p:cgi_lv2:0:0"], ["⬅️ بازگشت به لیست کشورها", "cg:cl"]]);
    await cb("cg:c:fi"); // یک لوکیشن ← مستقیم مرحله‌ی سرورها (هنوز قیمتی ثبت نشده)
    assert.equal(toast(), "هنوز سرویسی برای این لوکیشن فعال نشده است.");
    await cb("cg:c:zz");
    assert.equal(toast(), "این کشور فعلاً لوکیشن فعالی ندارد.");
  });

  t("پلن بدون قیمتِ پهنای باند در منوی خرید نمایش داده نمی‌شود (تا ادمین قیمت بدهد)", async () => {
    await cb("cg:p:cgi_fi:0:0");
    assert.equal(toast(), "هنوز سرویسی برای این لوکیشن فعال نشده است.");
    await say(admin, "/bw");
    assert.ok(text().includes("هنوز هیچ قیمتی ثبت نشده"));
  });

  t("ادمین با /setbw قیمت می‌دهد (ماهانه = ساعتی × ۷۲۰) و /bw لیست می‌کند؛ غیرادمین رد می‌شود", async () => {
    await say(user, "/setbw hostvds-1 1/2/3");
    assert.equal(out.length, 0);
    await say(admin, "/setbw hostvds-1 2782/3154/3898");
    assert.ok(text().includes("ثبت شد"));
    await say(admin, "/setbw hostvds-2 1000 5000");
    await say(admin, "/setbw nope 1000 5000");
    assert.ok(text().includes("پیدا نشد"));
    const rowsDb = await query<any>("SELECT p.name, b.mbps, b.hourly_price, b.monthly_price FROM bandwidth_prices b JOIN plans p ON p.id=b.plan_id ORDER BY p.name, b.mbps");
    assert.deepEqual(rowsDb.map((r) => [r.name, r.mbps, r.hourly_price, r.monthly_price]), [
      ["hostvds-1", 100, 2782, 2003040], ["hostvds-1", 1000, 3154, 2270880], ["hostvds-1", 10000, 3898, 2806560], ["hostvds-2", 1000, 5000, 3600000],
    ]);
  });

  t("انتخاب سرور: فیلتر «همه» + هسته/رم، جدول (هارد/رم/هسته/قیمت ماهانه)، دکمه‌ی خرید هر پلن، راهنمای خرید، ریست و تغییر لوکیشن", async () => {
    await cb("cg:p:cgi_fi:0:0");
    const p1 = await planId("hostvds-1"), p2 = await planId("hostvds-2");
    assert.ok(html().includes("<h3>⚡ انتخاب سرور — 🇪🇺 CGI</h3>"));
    assert.ok(plain().includes("لوکیشن: 🇫🇮 Helsinki | 2 سرور فعال"));
    assert.ok(html().includes("<table bordered compact><tr><th>هارد</th><th>رم</th><th>هسته</th><th>قیمت ماهانه</th></tr><tr><td>10GB SSD</td><td>1GB</td><td>1 هسته</td><td>2,270,880 ت</td></tr></table>"));
    assert.ok(html().includes("<td>3,600,000 ت</td>"));
    assert.equal((html().match(/<th>قیمت ماهانه<\/th>/g) ?? []).length, 1); // سرستون فقط یک بار
    const buy1 = rb().find((b) => b.data === `cg:o:cgi_fi:${p1}`)!;
    assert.deepEqual([buy1.text, buy1.style], ["🛒 خرید پلن 1C - 1GB (2,270,880 ت)", "success"]);
    assert.ok(rb().some((b) => b.data === `cg:o:cgi_fi:${p2}`));
    assert.ok(!plain().includes("highload")); // غیرفعال
    assert.ok(plain().includes("💡 برای خرید هر سرور، روی دکمه خرید در جدول کلیک کنید."));
    // فیلترها: «همه» انتخاب‌شده آبی با 🔘؛ بقیه‌ی مقدارها موجودند
    assert.deepEqual([rbBy("همه 🔘")?.style, rbBy("همه 🔘")?.data], ["primary", "cg:p:cgi_fi:0:0"]);
    assert.ok(rb().some((b) => b.text === "همه" && b.data === "cg:p:cgi_fi:0:0")); // «همه»ی رم (انتخاب‌نشده)
    assert.ok(rb().some((b) => b.text === "🔄 ریست فیلترها" && b.data === "cg:p:cgi_fi:0:0"));
    assert.ok(rb().some((b) => b.text === "🌍 تغییر لوکیشن / کشور" && b.data === "cg:cl"));
    assert.deepEqual(labels(), [["🏢 بازگشت به لیست دیتاسنترها"]]);
  });

  t("فیلتر: انتخاب مقدار = دکمه‌ی سبز با 🔘 (کلیک دوباره = «همه»)؛ مقدار بدون سرور بی‌رنگ و بدون اثر؛ شمارنده تابع فیلتر", async () => {
    await cb("cg:p:cgi_fi:0:2"); // رم ۲GB ← فقط hostvds-2
    const sel = rbBy("2GB 🔘")!;
    assert.equal(sel.style, "success");
    assert.equal(sel.data, "cg:p:cgi_fi:0:0"); // کلیک دوباره = همه
    assert.deepEqual([rbBy("همه 🔘")?.style, rbBy("همه 🔘")?.data], ["primary", "cg:p:cgi_fi:0:2"]); // «همه»ی هسته انتخاب است (با حفظ فیلتر رم)
    assert.ok(plain().includes("1 سرور فعال"));
    assert.ok(plain().includes("3,600,000 ت") && !plain().includes("2,270,880 ت"));
    await cb("cg:p:cgi_fi:1:0"); // هسته‌ی ۱ ← هر دو پلن
    assert.equal(rbBy("1 🔘")!.style, "success");
    assert.ok(plain().includes("2 سرور فعال") && plain().includes("3,600,000 ت") && plain().includes("2,270,880 ت"));
    await cb("cg:x");
    assert.equal(toast(), "با فیلتر انتخاب‌شده سروری با این مقدار وجود ندارد.");
    await cb("cg:p:cgi_fi:4:0"); // هسته‌ی ۴ ← مقدار اصلاً وجود ندارد
    assert.ok(plain().includes("هیچ سروری با این فیلتر پیدا نشد") && plain().includes("0 سرور فعال"));
    assert.ok(rbBy("🔄 ریست فیلترها"));
  });

  t("پلنی که فلورش در ریجن نیست در آن لوکیشن نمایش داده نمی‌شود (Riga 1 = r2: فقط hostvds-1؛ Riga 2 = r1: هر دو)", async () => {
    await cb("cg:p:cgi_lv:0:0");
    assert.ok(plain().includes("1 سرور فعال") && plain().includes("2,270,880 ت") && !plain().includes("3,600,000 ت"));
    await cb("cg:p:cgi_lv2:0:0");
    assert.ok(plain().includes("2 سرور فعال") && plain().includes("🇱🇻 Riga 2"));
  });

  t("انتخاب توزیع: پلن انتخابی + دکمه‌ی هر توزیع با تعداد نسخه و آیکون؛ توزیع‌های ریجن بر اساس ایمیج‌های موجود", async () => {
    const p1 = await planId("hostvds-1");
    await cb(`cg:o:cgi_fi:${p1}`);
    assert.ok(html().includes("<h3>🐧 انتخاب سیستم‌عامل — 🇪🇺 CGI</h3>"));
    assert.ok(plain().includes("پلن انتخابی: hostvds-1 (1-1)") && plain().includes("لطفاً توزیع سیستم‌عامل مورد نظر خود را انتخاب کنید:"));
    assert.deepEqual(rb().map((b) => [b.text, b.data]), [
      ["Ubuntu (3) 🐧", `cg:f:cgi_fi:${p1}:ubuntu`], ["Debian (1) 🔴", `cg:f:cgi_fi:${p1}:debian`], ["⬅️ بازگشت به پلن‌ها", "cg:p:cgi_fi:0:0"],
    ]);
    await cb(`cg:o:cgi_lv:${p1}`); // r2: فقط یک ایمیج اوبونتو
    assert.deepEqual(rb().slice(0, 1).map((b) => b.text), ["Ubuntu (1) 🐧"]);
    assert.ok(!rb().some((b) => b.text.startsWith("Debian")));
  });

  t("انتخاب نسخه: Ubuntu 24.04 LTS … + بازگشت به پلن‌ها / سایر توزیع‌ها", async () => {
    const p1 = await planId("hostvds-1");
    await cb(`cg:f:cgi_fi:${p1}:ubuntu`);
    assert.ok(html().includes("<h3>🐧 انتخاب نسخه Ubuntu — 🇪🇺 CGI</h3>"));
    assert.ok(plain().includes("نسخه سیستم‌عامل مورد نظر خود را انتخاب کنید:"));
    assert.deepEqual(rb().map((b) => [b.text, b.data]), [
      ["Ubuntu 24.04 LTS 🐧", `cg:v:cgi_fi:${p1}:cg_ubuntu_2404`], ["Ubuntu 22.04 LTS 🐧", `cg:v:cgi_fi:${p1}:cg_ubuntu_2204`], ["Ubuntu 20.04 LTS 🐧", `cg:v:cgi_fi:${p1}:cg_ubuntu_2004`],
      ["⬅️ بازگشت به پلن‌ها", "cg:p:cgi_fi:0:0"], ["🔙 سایر توزیع‌ها", `cg:o:cgi_fi:${p1}`],
    ]);
    await cb(`cg:f:cgi_fi:${p1}:debian`);
    assert.ok(rb()[0]!.text.startsWith("Debian 10"));
    await cb(`cg:f:cgi_fi:${p1}:fedora`);
    assert.equal(toast(), "نسخه‌ای برای این توزیع فعال نیست.");
  });

  t("نام سرور: پیش‌فرض سیستم + دکمه‌ی رد کردن؛ state ذخیره می‌شود", async () => {
    const p1 = await planId("hostvds-1");
    await cb(`cg:v:cgi_fi:${p1}:cg_ubuntu_2404`);
    assert.ok(html().includes("<h3>📝 انتخاب نام سرور — 🇪🇺 CGI</h3>"));
    const def = /<code>(cgi-901-usr-[0-9a-f]{4})<\/code>/.exec(html())?.[1];
    assert.ok(def, "نام پیش‌فرض: cgi-<آیدی>-<یوزرنیم>-<۴hex>");
    assert.deepEqual(rbBy("⏭️ رد کردن و استفاده از نام پیش‌فرض"), { data: `cg:s:cgi_fi:${p1}:cg_ubuntu_2404`, style: "primary", text: "⏭️ رد کردن و استفاده از نام پیش‌فرض" });
    const st = (await queryOne<any>("SELECT state, state_data FROM users WHERE id=901"))!;
    assert.equal(st.state, "cgname");
    assert.equal(st.state_data.def, def);
  });

  t("نام نامعتبر رد می‌شود و حالت می‌ماند؛ نام معتبر پیام کاربر را پاک و همان پیام را به صفحه‌ی دوره ویرایش می‌کند", async () => {
    await say(user, "a");
    assert.ok(text().includes("نام نامعتبر"));
    assert.equal((await queryOne<any>("SELECT state FROM users WHERE id=901"))!.state, "cgname");
    out.length = 0;
    await bot.handleUpdate({ update_id: n++, message: { message_id: 77, date: 0, chat: { id: 901, type: "private" }, from: user, text: "my-server_1" } } as any);
    assert.ok(out.some((o) => o.method === "deleteMessage" && o.payload.message_id === 77), "پیام نام کاربر باید پاک شود");
    const edit = out.find((o) => o.method === "editMessageText" && o.payload.rich_message)!;
    assert.equal(edit.payload.message_id, 5); // همان پیام درخواست نام
    assert.ok(html().includes("<h3>⏱ دوره خرید سرور — 🇪🇺 CGI</h3>"));
    assert.equal((await queryOne<any>("SELECT state, state_data FROM users WHERE id=901"))!.state_data.name, "my-server_1");
  });

  t("دوره خرید: جدول مشخصات (دیتاسنتر/لوکیشن/مشخصات/سیستم‌عامل/نام) + ساعتی (آبی) و ماهانه (سبز) با قیمت همان سرعت", async () => {
    const p1 = await planId("hostvds-1");
    assert.ok(html().includes("<tr><th>🏢 دیتاسنتر</th><td>🇪🇺 CGI</td></tr>"));
    assert.ok(html().includes("<tr><th>🌍 لوکیشن</th><td>🇫🇮 Helsinki</td></tr>"));
    assert.ok(html().includes("<tr><th>🧩 مشخصات سرور</th><td>hostvds-1 (1-1)</td></tr>"));
    assert.ok(html().includes("<tr><th>💿 سیستم‌عامل</th><td>Ubuntu 24.04 LTS</td></tr>"));
    assert.ok(html().includes("<tr><th>🏷 نام سرور</th><td>my-server_1</td></tr>"));
    assert.ok(plain().includes("لطفاً دوره پرداخت سرور را مشخص کنید:"));
    assert.deepEqual(rb().filter((b) => b.data.startsWith("cg:b:")).map((b) => [b.text, b.data, b.style]), [
      ["⏱ ساعتی — 3,154 ت", `cg:b:h:cgi_fi:${p1}:cg_ubuntu_2404`, "primary"], ["📅 ماهانه — 2,270,880 ت", `cg:b:m:cgi_fi:${p1}:cg_ubuntu_2404`, "success"],
    ]);
    assert.ok(rbBy("⬅️ بازگشت به سیستم‌عامل"));
  });

  t("رد کردن نام ← نام پیش‌فرض در صفحه‌ی دوره", async () => {
    const p1 = await planId("hostvds-1");
    await cb(`cg:v:cgi_fi:${p1}:cg_ubuntu_2204`);
    const def = /<code>(cgi-901-usr-[0-9a-f]{4})<\/code>/.exec(html())![1]!;
    await cb(`cg:s:cgi_fi:${p1}:cg_ubuntu_2204`);
    assert.ok(html().includes(`<td>${def}</td>`) && html().includes("<td>Ubuntu 22.04 LTS</td>"));
  });

  t("ورودی نامعتبر (لوکیشن/پلن/سیستم‌عامل دستکاری‌شده) پذیرفته نمی‌شود و پولی کسر نمی‌شود", async () => {
    const pid = await planId("hostvds-1");
    const bal = (await queryOne<any>("SELECT balance FROM users WHERE id=901"))!.balance;
    for (const d of [`cg:b:h:cgi_nope:${pid}:cg_ubuntu_2404`, `cg:b:h:cgi_fi:99999:cg_ubuntu_2404`, `cg:b:h:cgi_fi:${pid}:cg_nope`, `cg:b:h:cgi_fi:${await planId("highload-1")}:cg_ubuntu_2404`, `cg:o:cgi_fi:99999`, `cg:v:cgi_fi:${pid}:nope`, `cg:f:cgi_nope:${pid}:ubuntu`]) {
      await cb(d);
      assert.equal(toast(), "انتخاب نامعتبر", d);
    }
    await cb("cg:p:cgi_nope:0:0");
    assert.equal(toast(), "لوکیشن نامعتبر");
    // OS ای که فقط در ریجن دیگر هست: Debian در r2 (Riga 1) ← نامعتبر
    const deb = (await queryOne<any>("SELECT key FROM os_templates WHERE key LIKE 'cg_debian%'"))!.key;
    await cb(`cg:v:cgi_lv:${pid}:${deb}`);
    assert.equal(toast(), "انتخاب نامعتبر");
    assert.equal((await queryOne<any>("SELECT count(*)::int AS n FROM services"))!.n, 0);
    assert.equal((await queryOne<any>("SELECT balance FROM users WHERE id=901"))!.balance, bal);
  });

  t("callback_data هیچ‌جا از ۶۴ بایت تلگرام بیشتر نمی‌شود (حتی بدترین حالت)", async () => {
    const keys = (await query<any>("SELECT key FROM os_templates WHERE datacenter='cgi'")).map((r) => r.key as string);
    const longest = keys.sort((a, b) => b.length - a.length)[0]!;
    for (const p of ["cg:b:m", "cg:v", "cg:s", "cg:f"]) assert.ok(Buffer.byteLength(`${p}:cgi_paris:99999:${longest}`) <= 64, p);
    assert.ok(Buffer.byteLength("cg:p:cgi_paris:99:99") <= 64);
  });

  let bought = 0;
  t("خرید ساعتی: هزینه = قیمت ردیف ۱۰۰۰ مگابیت، نام دلخواه در سرویس، شبکه‌ی خودکار، تحویل IP/یوزر/پسورد", async () => {
    const pid = await planId("hostvds-1");
    await cb(`cg:v:cgi_fi:${pid}:cg_ubuntu_2404`);
    await say(user, "my-vps-01");
    await cb(`cg:b:h:cgi_fi:${pid}:cg_ubuntu_2404`);
    assert.ok(text().includes("در حال ساخت") && text().includes("3,154"));
    assert.equal((await queryOne<any>("SELECT balance FROM users WHERE id=901"))!.balance, 5000000 - 3154);
    assert.equal((await queryOne<any>("SELECT state FROM users WHERE id=901"))!.state, null);
    let row: any;
    for (let i = 0; i < 100; i++) {
      row = await queryOne<any>("SELECT id, status, ip, dc_meta, login_pass, hourly_price, location FROM services ORDER BY id DESC LIMIT 1");
      if (row.status !== "provisioning") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    bought = row.id;
    assert.equal(row.status, "active");
    assert.equal(row.hourly_price, 3154);
    assert.equal(row.dc_meta.label, "my-vps-01");
    assert.equal(row.dc_meta.bandwidth, 1000);
    assert.equal(row.dc_meta.region, "r1");
    assert.match(row.ip, /^13\.140\.(80|85)\./); // هر رنج دارای آی‌پی آزاد
    assert.equal(row.location, "🇫🇮 Helsinki");
    const delivered = all.filter((o) => o.method === "sendMessage" && o.payload.chat_id === 901).map((o) => String(o.payload.text)).join("\n");
    for (const must of [row.ip, "root", row.login_pass, "hostvds-1", "🇫🇮 Helsinki", "UBUNTU 24"]) assert.ok(delivered.includes(must), `پیام تحویل «${must}» ندارد`);
  });

  t("نام سرور در جزئیات سرویس نمایش داده می‌شود", async () => {
    await cb(`svc:${bought}`);
    assert.ok(text().includes("🏷 نام: <code>my-vps-01</code>"));
  });

  t("صورتحساب ساعتی با قیمت همان پهنای باند کسر می‌شود (۳۱۵۴، نه ۱۳۸۶)", async () => {
    const before = (await queryOne<any>("SELECT balance FROM users WHERE id=901"))!.balance;
    await query("UPDATE services SET last_billed_at = now() - interval '61 minutes' WHERE id=$1", [bought]);
    const { runBilling } = await import("../src/lib/billing");
    await runBilling(bot.api as any);
    assert.equal(before - (await queryOne<any>("SELECT balance FROM users WHERE id=901"))!.balance, 3154);
  });

  t("خرید ماهانه: کسر یک روز از قیمت ماهانه‌ی ردیف ۱۰۰۰ مگابیت؛ بدون نام ← نام پیش‌فرض", async () => {
    const pid = await planId("hostvds-1");
    const before = (await queryOne<any>("SELECT balance FROM users WHERE id=901"))!.balance;
    await cb(`cg:b:m:cgi_fi:${pid}:cg_ubuntu_2204`);
    assert.equal(before - (await queryOne<any>("SELECT balance FROM users WHERE id=901"))!.balance, Math.round(2270880 / 30));
    const row = (await queryOne<any>("SELECT hourly_price, monthly_price, billing_mode, dc_meta FROM services ORDER BY id DESC LIMIT 1"))!;
    assert.deepEqual([row.hourly_price, row.monthly_price, row.billing_mode, row.dc_meta.bandwidth], [3154, 2270880, "monthly", 1000]);
    assert.match(row.dc_meta.label, /^cgi-901-usr-[0-9a-f]{4}$/);
    for (let i = 0; i < 100; i++) {
      if ((await queryOne<any>("SELECT status FROM services ORDER BY id DESC LIMIT 1"))!.status !== "provisioning") break;
      await new Promise((r) => setTimeout(r, 100));
    }
  });

  t("اگر سرور/نسخه‌ی Bot API متد rich را نشناسد: همان صفحه با متن + کیبورد معمولی نمایش داده می‌شود و تا ۵ دقیقه rich امتحان نمی‌شود", async () => {
    const { resetRichState } = await import("../src/bot/rich");
    failRich = true;
    await cb("dc:cgi");
    assert.ok(text().includes("انتخاب کشور — 🇪🇺 CGI") && text().includes("5 لوکیشن") === false || text().includes("انتخاب کشور — 🇪🇺 CGI"));
    const flat = rows().flat().map((b) => b.callback_data);
    assert.ok(flat.includes("cg:c:fi") && flat.includes("cg:c:lv") && flat.includes("intl"));
    out.length = 0;
    await cb("cg:cl");
    assert.ok(!out.some((o) => o.method === "sendRichMessage" || (o.method === "editMessageText" && o.payload.rich_message)), "بعد از شکست نباید دوباره rich امتحان شود");
    failRich = false;
    resetRichState();
    await cb("cg:cl");
    assert.ok(html().includes("انتخاب کشور — 🇪🇺 CGI"));
  });

  t("خاموش شدن CGI از پنل ادمین: دکمه‌ی CGI دیگر قابل ورود نیست", async () => {
    await DC.setEnabled("cgi", false);
    await cb("intl");
    assert.ok(!labels().flat().includes("🇪🇺 CGI"));
    await cb("dc:cgi");
    assert.equal(toast(), "دیتاسنتر نامعتبر");
    await DC.setEnabled("cgi", true);
  });

  let failed = 0;
  for (const [name, f] of tests) {
    try { await f(); console.log("✔", name); } catch (e) { failed++; console.log("✘", name, "\n ", e instanceof Error ? e.stack?.split("\n").slice(0, 5).join("\n  ") : e); }
  }
  await os.close();
  await pool.end();
  if (failed) { console.log(`\n${failed} TEST(S) FAILED`); process.exit(1); }
  console.log("\nCGI MENU TESTS PASSED");
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
