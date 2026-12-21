/**
 * تست منوی خرید X-ZoneServers با ربات واقعی (تلگرام شبیه‌ساز) + Reseller API شبیه‌ساز X-Zone + Postgres:
 * seed (محصولات/لوکیشن‌ها/ایمیج‌ها + قیمت تصادفی)، کشور ← لوکیشن ← سرور (دسترس‌پذیری هر پلن در لوکیشن) ← توزیع (ایمیج‌های همان محصول)
 * ← نام ← دوره ← سفارش واقعی (externalOrderId، رمز، تحویل). اجرا: npm run test:xzonemenu
 */
import assert from "node:assert/strict";
import http from "node:http";

async function main() {
  const orders: any[] = [];
  const passwords: string[] = [];
  let remaining = 1000;
  let vpsPolls = 0;
  const pid = (n: number) => `p${String(n).padStart(2, "0")}`;
  const RAMS = [1, 2, 2, 4, 4, 8, 8, 16, 16, 32, 1, 2, 4, 8, 16, 32, 64, 64];
  const CPUS = [1, 1, 2, 2, 4, 4, 8, 8, 12, 16, 1, 2, 2, 4, 6, 8, 16, 24];
  const PRODUCTS = RAMS.map((ram, i) => ({ id: pid(i + 1), name: `VPS-${i + 1}`, category: "VPS", pricing: { monthly: 5 + i, hourly: 0.01 + i / 1000 }, specs: { cpu: CPUS[i], ram: `${ram} GB`, storage: `${20 + i * 10} GB` } }));
  const ALL = PRODUCTS.map((p) => p.id);
  const LOCS = [
    { value: "romania", name: "Romania", product_ids: ALL },
    { value: "germany", name: "Germany", product_ids: ALL.filter((x) => x !== "p03" && x !== "p18") },
    { value: "netherlands", name: "Netherlands", product_ids: [] as string[] }, // پر
    { value: "usa-dallas", name: "Dallas", product_ids: ALL.filter((x) => x !== "p18") },
    { value: "usa-miami", name: "Miami", product_ids: ["p01", "p02"] },
    { value: "bulgaria", name: "Bulgaria", product_ids: ALL },
    { value: "france", name: "France", product_ids: ALL },
    { value: "czechia-prague-1", name: "Prague", product_ids: ALL },
    { value: "poland", name: "Poland", product_ids: ALL },
  ];
  const IMG = [["i1", "Ubuntu 24.04 LTS"], ["i2", "Ubuntu 22.04 LTS"], ["i3", "Debian 12"], ["i4", "Rocky Linux 9"], ["i5", "AlmaLinux 9"], ["i6", "Ubuntu 24.04 Desktop"], ["i7", "Windows Server 2022"], ["i8", "Fedora 41"]];
  const imagesOf = (id: string) => (id === "p03" ? IMG.slice(0, 2) : IMG).map(([i, name]) => ({ id: i, name }));
  const send = (res: http.ServerResponse, code: number, o: unknown) => { res.writeHead(code, { "Content-Type": "application/json", "X-RateLimit-Limit": "1000", "X-RateLimit-Remaining": String(--remaining) }); res.end(JSON.stringify(o)); };
  const srv = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const u = new URL(req.url!, "http://x");
      const raw = Buffer.concat(chunks).toString();
      const body = raw ? JSON.parse(raw) : {};
      if (req.headers.authorization !== "Bearer rsk_T") return send(res, 401, { success: false, error: "Invalid API key" });
      if (req.method !== "GET" && !String(req.headers["x-reseller-signature-v2"] ?? "").startsWith("hmac-sha256=")) return send(res, 401, { success: false, error: "Request signature required" });
      const p = u.pathname.replace(/^\/api\/v1\/reseller/, "");
      const ok = (data: unknown, code = 200) => send(res, code, { success: true, data });
      if (p === "/products") return ok({ products: [...PRODUCTS, { id: "ded1", name: "Dedicated X", category: "Dedicated Servers", pricing: { monthly: 90 } }] });
      let m = /^\/products\/(\w+)\/schema$/.exec(p);
      if (m) return ok({ productId: m[1], billingCycles: ["monthly", "hourly"], osImages: imagesOf(m[1]!), locationPricing: LOCS.map((l) => ({ value: l.value, name: l.name, monthly: 0, available: l.product_ids.includes(m![1]!) })) });
      if (/^\/products\/\w+\/availability$/.test(p)) return ok({ available: true, code: "available" });
      if (p === "/orders" && req.method === "POST") { orders.push({ body }); return ok({ orderId: "ord-1", externalOrderId: body.externalOrderId, status: "paid", services: [{ serviceId: "svc-1", status: "pending" }] }, 201); }
      if (p === "/services/svc-1" && req.method === "GET") { vpsPolls++; return ok(vpsPolls < 3 ? { serviceId: "svc-1", status: "installing", serverIp: null } : { serviceId: "svc-1", status: "active", serverIp: "203.0.113.50" }); }
      if (p === "/services/svc-1/password") { passwords.push(body.password); return ok({ message: "ok" }); }
      if (p === "/services/svc-1" && req.method === "DELETE") return ok({ alreadyTerminated: false });
      return send(res, 404, { success: false, error: "not found", code: "NOT_FOUND" });
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const port = (srv.address() as any).port;
  Object.assign(process.env, {
    BOT_TOKEN: "123456:TESTTOKEN", ADMIN_IDS: "900", XZ_API_URL: `http://127.0.0.1:${port}/api/v1/reseller`, XZ_API_KEY: "rsk_T", XZ_SIGNING_SECRET: "c".repeat(64), XZ_TIMEOUT_MS: "3000",
    XZ_POLL_MS: "50", XZ_BUILD_TIMEOUT_MS: "8000", XZ_ORDERS_PER_15MIN: "100", XZ_RATE_RESERVE: "0", XZ_LOCATIONS: "",
  });
  const { getBot } = await import("../src/bot/index");
  const { query, queryOne, pool } = await import("../src/core");
  const { seedCatalog } = await import("../src/datacenters/xzone/seed");

  await query("TRUNCATE services, locations, os_templates, settings RESTART IDENTITY CASCADE");
  await query("DELETE FROM plans");
  await query("DELETE FROM users WHERE id IN (900, 901)");
  await query("INSERT INTO users (id, balance) VALUES (901, 50000000)");
  let seq = 0;
  const rnd = () => ((seq++ * 0.37) % 1);

  const bot = getBot();
  const out: { method: string; payload: any }[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    out.push({ method, payload });
    if (method === "getMe") return { ok: true, result: { id: 1, is_bot: true, first_name: "t", username: "tbot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false } } as any;
    if (method === "sendMessage" || method === "sendRichMessage" || method.startsWith("edit")) return { ok: true, result: { message_id: 1, chat: { id: 901 }, date: 0 } } as any;
    return { ok: true, result: true } as any;
  });
  await bot.init();
  let n = 1;
  const user = { id: 901, is_bot: false, first_name: "u", username: "usr" };
  const cb = async (data: string) => { out.length = 0; await bot.handleUpdate({ update_id: n++, callback_query: { id: String(n), from: user, chat_instance: "x", data, message: { message_id: 5, date: 0, chat: { id: 901, type: "private" }, text: "m" } } } as any); };
  const say = async (textMsg: string) => { out.length = 0; await bot.handleUpdate({ update_id: n++, message: { message_id: n, date: 0, chat: { id: 901, type: "private" }, from: user, text: textMsg } } as any); };
  const lastRich = () => [...out].reverse().find((o) => (o.method === "sendRichMessage" || o.method === "editMessageText") && o.payload.rich_message);
  const html = () => (lastRich()?.payload.rich_message.html as string) ?? "";
  const plain = () => html().replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/&amp;/g, "&").trim();
  const rb = () => [...html().matchAll(/<tg-button type="callback_data" data="([^"]*)"(?: style="(\w+)")?>([^<]*)<\/tg-button>/g)].map((m) => ({ data: m[1]!, style: m[2], text: m[3]!.replace(/&amp;/g, "&") }));
  const toast = () => out.find((o) => o.method === "answerCallbackQuery")?.payload.text as string | undefined;
  const plan = async (dcRef: string) => (await queryOne<any>("SELECT * FROM plans WHERE datacenter='xzone' AND dc_ref=$1", [dcRef]))!;
  const locKey = async (value: string) => (await queryOne<any>("SELECT key FROM locations WHERE dc_ref=$1", [value]))!.key as string;

  const tests: [string, () => Promise<void>][] = [];
  const t = (name: string, f: () => Promise<void>) => tests.push([name, f]);

  t("seed: ۱۸ پلن VPS (dedicated نه)، ۸ لوکیشن (sold_out نه)، ۶ سیستم‌عامل (Desktop/ویندوز نه)؛ بدون قیمت = غیرفعال", async () => {
    const r = await seedCatalog({ prices: {} });
    assert.deepEqual([r.plans.created, r.plans.activated, r.os.upserted, r.locations.active.length, r.locations.skipped], [18, 0, 6, 8, ["netherlands"]]);
    assert.equal((await query<any>("SELECT count(*)::int AS n FROM plans WHERE datacenter='xzone' AND active"))[0].n, 0);
    const keys = (await query<any>("SELECT key, title, dc_ref FROM locations WHERE datacenter='xzone' ORDER BY key")).map((l) => [l.key, l.title]);
    assert.ok(keys.some(([k, ti]) => k === "xz_us_usa-dallas" && ti === "🇺🇸 Dallas"));
    assert.ok(keys.every(([k]) => /^xz_[a-z]{2}_[\w-]+$/.test(k) && k.length <= 20), JSON.stringify(keys));
    assert.ok(keys.some(([k]) => k.startsWith("xz_cz_czechia-")) && keys.some(([k, ti]) => k === "xz_bg_bulgaria" && ti === "🇧🇬 Bulgaria"));
    const oses = (await query<any>("SELECT key, name, dc_ref FROM os_templates WHERE datacenter='xzone' AND active ORDER BY name")).map((o) => [o.name, o.dc_ref, o.key.length <= 24]);
    assert.deepEqual(oses.map((o) => o[0]), ["AlmaLinux 9", "Debian 12", "Fedora 41", "Rocky Linux 9", "Ubuntu 22.04 LTS", "Ubuntu 24.04 LTS"]);
    assert.ok(oses.every((o) => o[2] && o[0] === o[1]));
    assert.equal((await queryOne<any>("SELECT key FROM os_templates WHERE name='Ubuntu 24.04 LTS'"))!.key, "xz_ubuntu_2404");
    const p3 = await plan("p03");
    assert.deepEqual(p3.dc_data.os, ["xz_ubuntu_2404", "xz_ubuntu_2204"]);
    assert.ok(!p3.dc_data.locations.includes("germany") && p3.dc_data.locations.includes("romania"));
    assert.deepEqual((await plan("p01")).dc_data.locations.sort(), LOCS.map((l) => l.value).sort());
  });

  t("قیمت تصادفی: همه‌ی ۱۸ پلن فعال و قیمت‌دار؛ قیمت صریح و قیمت ادمین بازنویسی نمی‌شود؛ idempotent", async () => {
    await query("UPDATE plans SET hourly_price=777, monthly_price=559440, active=TRUE WHERE dc_ref='p02'"); // قیمت ادمین
    const r = await seedCatalog({ randomPrices: true, prices: { "VPS-1": 4321 }, rnd });
    assert.deepEqual([r.plans.created, r.plans.activated, r.plans.random], [0, 17, 16]);
    assert.deepEqual([(await plan("p01")).hourly_price, (await plan("p02")).hourly_price], [4321, 777]);
    assert.equal((await query<any>("SELECT count(*)::int AS n FROM plans WHERE datacenter='xzone' AND active AND hourly_price>0 AND monthly_price=hourly_price*720"))[0].n, 18);
    const before = (await query<any>("SELECT dc_ref, hourly_price FROM plans WHERE datacenter='xzone' ORDER BY dc_ref")).map((p) => [p.dc_ref, p.hourly_price]);
    await seedCatalog({ randomPrices: true, rnd });
    assert.deepEqual((await query<any>("SELECT dc_ref, hourly_price FROM plans WHERE datacenter='xzone' ORDER BY dc_ref")).map((p) => [p.dc_ref, p.hourly_price]), before);
    assert.ok((await plan("p17")).hourly_price > (await plan("p11")).hourly_price * 5);
  });

  t("بین‌الملل ← X-Zone: ۷ کشور (۵ + «سایر»)؛ نام فارسی/پرچم از country_code (حتی کشورهای خارج از جدول)", async () => {
    await cb("intl");
    assert.ok(out.some((o) => JSON.stringify(o.payload.reply_markup ?? "").includes("X-ZoneServers")));
    await cb("dc:xzone");
    assert.ok(plain().includes("دیتاسنتر X-ZoneServers دارای 8 لوکیشن فعال در 7 کشور است."));
    const b = rb();
    assert.deepEqual(b.slice(0, 3).map((x) => [x.text, x.data]), [["🇩🇪 آلمان", "xz:c:de"], ["🇫🇷 فرانسه", "xz:c:fr"], ["🇺🇸 آمریکا (2)", "xz:c:us"]]);
    assert.ok(b[3]!.text.startsWith("🇧🇬 ") && b[3]!.text.length > 5 && b[3]!.data === "xz:c:bg"); // نام فارسی از Intl
    assert.ok(b[4]!.text.startsWith("🇨🇿 ") && b[5]!.data === "xz:cm");
    await cb("xz:cm");
    assert.deepEqual(rb().map((x) => x.data), ["xz:c:pl", "xz:c:ro", "xz:cl"]);
  });

  t("آمریکا ← Dallas/Miami؛ پلن‌ها فقط در لوکیشن‌هایی که product_ids اعلام کرده", async () => {
    await cb("xz:c:us");
    assert.deepEqual(rb().slice(0, 2).map((x) => x.text), ["Dallas 📍", "Miami 📍"]);
    await cb(`xz:p:${await locKey("usa-miami")}:0:0`);
    assert.ok(plain().includes("🇺🇸 Miami | 2 سرور فعال"));
    await cb(`xz:p:${await locKey("usa-dallas")}:0:0`);
    assert.ok(plain().includes("17 سرور فعال")); // p18 در دالاس نیست
    await cb(`xz:p:${await locKey("romania")}:0:0`);
    assert.ok(plain().includes("18 سرور فعال") && plain().includes("صفحه 1 از 2 (18 سرور)"));
    assert.ok(html().includes("<th>قیمت ماهانه</th><th>رم</th><th>هسته</th><th>هارد</th><th>ترافیک</th>") && !html().includes("<th>پلن</th>")); // جدول مثل CGI
    assert.ok(html().includes("<td>نامحدود</td>") && rb().some((x) => x.text.startsWith("🛒 خرید VPS-1 ")));
    assert.ok(plain().includes("ترافیک ماهانه") && rb().some((x) => x.text === "نامحدود 🔘" && x.style === "success")); // فیلتر ترافیک از ابتدا روی «نامحدود»
    await cb(`xz:p:${await locKey("germany")}:0:0`);
    assert.ok(plain().includes("16 سرور فعال")); // p03 و p18 در آلمان نیستند
    const p3 = (await plan("p03")).id;
    const de = await locKey("germany");
    assert.ok(!rb().some((x) => x.data === `xz:o:${de}:${p3}`));
  });

  t("توزیع‌ها فقط از ایمیج‌های همان محصول: p01 همه (۵ خانواده)، p03 فقط Ubuntu", async () => {
    const ro = await locKey("romania");
    await cb(`xz:o:${ro}:${(await plan("p01")).id}`);
    assert.deepEqual(rb().slice(0, 5).map((x) => x.text), ["Ubuntu (2) 🐧", "Debian (1) 🔴", "AlmaLinux (1) ⚪", "Rocky Linux (1) 🏔", "Fedora (1) 🔵"]);
    await cb(`xz:o:${ro}:${(await plan("p03")).id}`);
    assert.deepEqual(rb().slice(0, 1).map((x) => x.text), ["Ubuntu (2) 🐧"]);
    assert.ok(!rb().some((x) => x.text.startsWith("Debian")));
    await cb(`xz:v:${ro}:${(await plan("p03")).id}:${(await queryOne<any>("SELECT key FROM os_templates WHERE name='Debian 12'"))!.key}`);
    assert.equal(toast(), "انتخاب نامعتبر"); // Debian روی p03 موجود نیست
    await cb(`xz:b:h:${await locKey("germany")}:${(await plan("p03")).id}:xz_ubuntu_2404`);
    assert.equal(toast(), "انتخاب نامعتبر"); // p03 در آلمان نیست
  });

  t("callback_data با کلید لوکیشن (حتی نام طولانی) و کلید OS از ۶۴ بایت بیشتر نمی‌شود", async () => {
    const lk = (await query<any>("SELECT key FROM locations WHERE datacenter='xzone'")).map((r) => r.key as string).sort((a, b) => b.length - a.length)[0]!;
    const ok = (await query<any>("SELECT key FROM os_templates WHERE datacenter='xzone'")).map((r) => r.key as string).sort((a, b) => b.length - a.length)[0]!;
    for (const p of ["xz:b:m", "xz:v", "xz:s", "xz:f"]) assert.ok(Buffer.byteLength(`${p}:${lk}:99999:${ok}`) <= 64, p);
  });

  t("خرید ساعتی کامل: نام دلخواه، کسر قیمت، سفارش با externalOrderId و ایمیج درست، رمز ربات روی سرور، تحویل", async () => {
    const ro = await locKey("romania");
    const p1 = await plan("p01");
    await cb(`xz:v:${ro}:${p1.id}:xz_ubuntu_2404`);
    await say("my-xzone-1");
    assert.ok(html().includes("<td>my-xzone-1</td>") && html().includes("<td>Ubuntu 24.04 LTS</td>") && html().includes("<td>🇷🇴 Romania</td>"));
    await cb(`xz:b:h:${ro}:${p1.id}:xz_ubuntu_2404`);
    assert.equal((await queryOne<any>("SELECT balance FROM users WHERE id=901"))!.balance, 50000000 - 4321);
    let row: any;
    for (let i = 0; i < 160; i++) {
      row = await queryOne<any>("SELECT id, status, ip, dc_meta, login_pass, external_id FROM services ORDER BY id DESC LIMIT 1");
      if (row.status !== "provisioning") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(row.status, "active");
    assert.deepEqual([row.ip, row.external_id, row.dc_meta.label, row.dc_meta.region], ["203.0.113.50", "svc-1", "my-xzone-1", "romania"]);
    assert.equal(orders.length, 1);
    assert.equal(orders[0].body.externalOrderId, `bot-svc-${row.id}`);
    assert.deepEqual([orders[0].body.productId, orders[0].body.configuration.location, orders[0].body.billingCycle, orders[0].body.configuration.osImageId], ["p01", "romania", "hourly", "i1"]);
    assert.deepEqual(passwords, [row.login_pass]);
  });

  t("مدیریت سرور: لیست و صفحه‌ی rich مثل CGI؛ بدون مصرف ترافیک و خرید ترافیک", async () => {
    const s = (await queryOne<any>("SELECT id FROM services WHERE dc_meta->>'label'=$1", ["my-xzone-1"]))!;
    const keys = () => ((lastRich()?.payload.reply_markup?.inline_keyboard ?? []).flat() as any[]).map((b) => b.callback_data as string); // دکمه‌ها زیر پیام‌اند (native)
    await cb("services");
    assert.ok(html().includes("<h3>🖥 سرورهای من</h3>") && keys().includes(`svc:${s.id}`));
    await cb(`svc:${s.id}`);
    assert.ok(html().includes("<h3>🖥 مدیریت سرور — my-xzone-1</h3>") && html().includes("<tr><th>🏢 دیتاسنتر</th><td>X-ZoneServers</td></tr>"));
    assert.ok(!plain().includes("مصرف ترافیک") && !keys().some((d) => d.startsWith("ctr:")));
    assert.equal(keys().includes(`rb:${s.id}`), true);
    for (const d of [`pw:${s.id}:off`, `pw:${s.id}:reboot`, `del:${s.id}`]) assert.ok(keys().includes(d), d);
  });

  let failed = 0;
  for (const [name, f] of tests) {
    try { await f(); console.log("✔", name); } catch (e) { failed++; console.log("✘", name, "\n  ", e instanceof Error ? e.message : e); }
  }
  srv.closeAllConnections?.(); srv.close();
  await pool.end();
  console.log(failed ? `\n${failed} TEST(S) FAILED` : "\nXZONE MENU TESTS PASSED");
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
