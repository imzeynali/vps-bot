/**
 * تست منوی خرید UpCloud با ربات واقعی (تلگرام شبیه‌ساز) + API شبیه‌ساز UpCloud + Postgres:
 * seed (همه‌ی زون‌ها/پلن‌ها/تمپلیت‌ها + قیمت تصادفی)، کشور ← لوکیشن ← سرور (صفحه‌بندی) ← توزیع/نسخه (فیلتر اندازه‌ی دیسک) ← نام ← دوره ← ساخت.
 * اجرا: npm run test:upcloudmenu
 */
import assert from "node:assert/strict";
import http from "node:http";

async function main() {
  // ── API شبیه‌ساز UpCloud ──
  const creates: any[] = [];
  const servers = new Map<string, { hostname: string; zone: string; polls: number; title: string }>();
  const plan = (name: string, cores: number, mem: number, disk: number, tier: string, family = "general") => ({ name, core_number: cores, memory_amount: mem, storage_size: disk, storage_tier: tier, family, public_traffic_out: 1024 });
  const PLANS = [
    plan("DEV-1xCPU-1GB", 1, 1024, 20, "standard", "developer"), plan("STARTER-1xCPU-1GB", 1, 1024, 10, "standard", "starter"), plan("1xCPU-1GB", 1, 1024, 25, "maxiops"),
    plan("1xCPU-2GB", 1, 2048, 50, "maxiops"), plan("STARTER-1xCPU-2GB", 1, 2048, 20, "standard"), plan("2xCPU-2GB", 2, 2048, 60, "maxiops"), plan("2xCPU-4GB", 2, 4096, 80, "maxiops"),
    plan("PREMIUM-2xCPU-4GB", 2, 4096, 50, "maxiops"), plan("4xCPU-8GB", 4, 8192, 160, "maxiops"), plan("PREMIUM-4xCPU-8GB", 4, 8192, 100, "maxiops"),
    plan("HIMEM-2xCPU-8GB", 2, 8192, 100, "maxiops"), plan("6xCPU-16GB", 6, 16384, 320, "maxiops"), plan("8xCPU-32GB", 8, 32768, 640, "maxiops"), plan("HIMEM-2xCPU-16GB", 2, 16384, 100, "maxiops"),
    plan("12xCPU-48GB", 12, 49152, 960, "maxiops"), plan("16xCPU-64GB", 16, 65536, 1280, "maxiops"), plan("HICPU-8xCPU-16GB", 8, 16384, 100, "maxiops"),
    plan("HICPU-16xCPU-32GB", 16, 32768, 200, "maxiops"), plan("20xCPU-96GB", 20, 98304, 1920, "maxiops"), plan("32xCPU-128GB", 32, 131072, 2048, "maxiops"),
    plan("GPU-12xCPU-128GB-1xL40S", 12, 131072, 100, "maxiops", "gpu"), plan("custom", 0, 0, 0, "maxiops"),
  ];
  const tpl = (uuid: string, title: string, size: number, type = "cloud-init") => ({ uuid, title, size, type: "template", access: "public", state: "online", template_type: type });
  const TEMPLATES = [
    tpl("T-U24", "Ubuntu Server 24.04 LTS (Noble Numbat)", 10), tpl("T-U22", "Ubuntu Server 22.04 LTS (Jammy Jellyfish)", 10), tpl("T-U24N", "Ubuntu Server 24.04 LTS (with NVIDIA drivers & CUDA)", 30),
    tpl("T-D12", "Debian 12 (Bookworm)", 10), tpl("T-D11", "Debian 11 (Bullseye)", 10, "native"), tpl("T-R9", "Rocky Linux 9", 10), tpl("T-A9", "AlmaLinux 9", 12), tpl("T-F45", "Fedora 45", 10),
    tpl("T-W", "Windows Server 2022", 50), tpl("T-RHEL", "Red Hat Enterprise Linux 9", 10),
  ];
  const ZONES = [["fi-hel1", "Helsinki #1"], ["fi-hel2", "Helsinki #2"], ["nl-ams1", "Amsterdam #1"], ["uk-lon1", "London #1"], ["us-nyc1", "New York #1"], ["us-chi1", "Chicago #1"], ["de-fra1", "Frankfurt #1"], ["au-syd1", "Sydney #1"], ["dk-cph1", "Copenhagen #1"]];
  let restrictZones = false; // آزمون زون‌های هر پلن: STARTER-1xCPU-2GB فقط در fi-hel1
  const send = (res: http.ServerResponse, code: number, o?: unknown) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(o === undefined ? "" : JSON.stringify(o)); };
  const srv = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const u = new URL(req.url!, "http://x");
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      if (req.headers.authorization !== "Bearer ucat_T") return send(res, 401, { error: { error_code: "AUTHENTICATION_FAILED", error_message: "no" } });
      const p = u.pathname.replace(/^\/1\.3/, "");
      if (p === "/account") return send(res, 200, { account: { credits: 10000, username: "me" } });
      if (p === "/zone") return send(res, 200, { zones: { zone: [...ZONES.map(([id, description]) => ({ id, description, public: "yes" })), { id: "x-private", description: "Private", public: "no" }] } });
      if (p === "/plan") return send(res, 200, { plans: { plan: PLANS.map((x) => (restrictZones && x.name === "STARTER-1xCPU-2GB" ? { ...x, zones: { zone: ["fi-hel1"] } } : x)) } });
      if (p === "/storage/template") return send(res, 200, { storages: { storage: TEMPLATES } });
      if (p === "/server" && req.method === "POST") {
        creates.push(body.server);
        const id = `srv-${creates.length}`;
        servers.set(id, { hostname: body.server.hostname, zone: body.server.zone, polls: 0, title: body.server.title });
        return send(res, 202, { server: { uuid: id, state: "maintenance", zone: body.server.zone } });
      }
      if (p === "/server" && req.method === "GET") {
        const q = u.searchParams.get("search");
        return send(res, 200, { servers: { server: [...servers].filter(([, s]) => !q || s.hostname.includes(q)).map(([uuid, s]) => ({ uuid, hostname: s.hostname, zone: s.zone, state: "started", title: s.title })) } });
      }
      const m = /^\/server\/([\w-]+)(?:\/(\w+))?$/.exec(p);
      if (m && servers.has(m[1]!)) {
        const s = servers.get(m[1]!)!;
        if (!m[2] && req.method === "GET") { s.polls++; return send(res, 200, { server: { uuid: m[1], hostname: s.hostname, zone: s.zone, state: s.polls < 2 ? "maintenance" : "started" } }); }
        if (m[2] === "networking") return send(res, 200, { networking: { interfaces: { interface: [{ type: "public", ip_addresses: { ip_address: [{ address: `203.0.113.${10 + creates.length}`, family: "IPv4" }] } }] } } });
        if (m[2] === "stop") return send(res, 200, { server: { state: "maintenance" } });
        if (!m[2] && req.method === "DELETE") { servers.delete(m[1]!); return send(res, 204); }
      }
      return send(res, 404, { error: { error_code: "NOT_FOUND", error_message: "x" } });
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const port = (srv.address() as any).port;

  Object.assign(process.env, {
    BOT_TOKEN: "123456:TESTTOKEN", ADMIN_IDS: "900", UPCLOUD_API_URL: `http://127.0.0.1:${port}/1.3`, UPCLOUD_TOKEN: "ucat_T",
    UPCLOUD_TIMEOUT_MS: "3000", UPCLOUD_BUILD_TIMEOUT_MS: "5000", UPCLOUD_POLL_MS: "50", UPCLOUD_ZONES: "",
  });
  const { getBot } = await import("../src/bot/index");
  const { query, queryOne, pool } = await import("../src/core");
  const { seedCatalog, randomPrice } = await import("../src/datacenters/upcloud/seed");

  await query("TRUNCATE services, locations, os_templates, settings RESTART IDENTITY CASCADE");
  await query("DELETE FROM plans");
  await query("DELETE FROM users WHERE id IN (900, 901)");
  await query("INSERT INTO users (id, balance) VALUES (901, 50000000)");
  let seq = 0;
  const rnd = () => ((seq++ * 0.37) % 1); // تصادفی قابل‌تکرار برای تست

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
  const cb = async (data: string) => {
    out.length = 0;
    await bot.handleUpdate({ update_id: n++, callback_query: { id: String(n), from: user, chat_instance: "x", data, message: { message_id: 5, date: 0, chat: { id: 901, type: "private" }, text: "m" } } } as any);
  };
  const say = async (textMsg: string) => {
    out.length = 0;
    await bot.handleUpdate({ update_id: n++, message: { message_id: n, date: 0, chat: { id: 901, type: "private" }, from: user, text: textMsg } } as any);
  };
  const lastRich = () => [...out].reverse().find((o) => (o.method === "sendRichMessage" || o.method === "editMessageText") && o.payload.rich_message);
  const html = () => (lastRich()?.payload.rich_message.html as string) ?? "";
  const plain = () => html().replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/&amp;/g, "&").trim();
  const rb = () => [...html().matchAll(/<tg-button type="callback_data" data="([^"]*)"(?: style="(\w+)")?>([^<]*)<\/tg-button>/g)].map((m) => ({ data: m[1]!, style: m[2], text: m[3]!.replace(/&amp;/g, "&") }));
  const rbBy = (text: string) => rb().find((b) => b.text === text);
  const last = () => [...out].reverse().find((o) => o.method === "sendMessage" || o.method === "editMessageText");
  const labels = () => ((last()?.payload.reply_markup?.inline_keyboard ?? []) as any[][]).map((r) => r.map((b) => b.text));
  const toast = () => out.find((o) => o.method === "answerCallbackQuery")?.payload.text as string | undefined;
  const planRow = async (name: string) => (await queryOne<any>("SELECT * FROM plans WHERE datacenter='upcloud' AND name=$1", [name]))!;
  const planCount = async () => (await query<any>("SELECT count(*)::int AS n FROM plans WHERE datacenter='upcloud'"))[0].n as number;

  const tests: [string, () => Promise<void>][] = [];
  const t = (name: string, f: () => Promise<void>) => tests.push([name, f]);

  t("randomPrice: متناسب با مشخصات، گرد به ۱۰ تومان، ضریب ۰٫۹ تا ۱٫۲۵", async () => {
    const small = { name: "a", cores: 1, ramMb: 1024, diskGb: 25, tier: "maxiops" };
    const base = 1500 + 1000 + 25 * 15;
    assert.equal(randomPrice(small, () => 0), Math.round((base * 0.9) / 10) * 10);
    assert.equal(randomPrice(small, () => 1), Math.round((base * 1.25) / 10) * 10);
    assert.ok(randomPrice({ ...small, cores: 32, ramMb: 131072, diskGb: 2048 }, () => 0.5) > randomPrice(small, () => 0.5) * 10);
    assert.equal(randomPrice(small) % 10, 0);
  });

  t("seed: همه‌ی زون‌های عمومی لوکیشن، همه‌ی پلن‌ها (GPU/custom نه)، تمپلیت‌های لینوکسی با اندازه؛ بدون قیمت = غیرفعال", async () => {
    const r = await seedCatalog({ prices: {} });
    assert.equal(r.plans.created, 20);
    assert.equal(r.plans.activated, 0);
    assert.equal((await query<any>("SELECT count(*)::int AS n FROM plans WHERE datacenter='upcloud' AND active"))[0].n, 0);
    assert.equal(r.locations.active.length, 9); // x-private (public=no) ساخته نمی‌شود
    const loc = Object.fromEntries((await query<any>("SELECT key, title, dc_ref FROM locations WHERE datacenter='upcloud'")).map((l) => [l.key, l]));
    assert.deepEqual([loc["up_fi-hel1"].title, loc["up_uk-lon1"].title, loc["up_au-syd1"].title], ["🇫🇮 Helsinki #1", "🇬🇧 London #1", "🇦🇺 Sydney #1"]);
    const oses = (await query<any>("SELECT key, name, osid, dc_ref, active FROM os_templates WHERE datacenter='upcloud' ORDER BY name")).map((o) => [o.key.startsWith("up_") && o.key.length <= 24, o.name, o.osid, o.dc_ref, o.active]);
    assert.deepEqual(oses, [
      [true, "AlmaLinux 9", 12, "T-A9", true], [true, "Debian 12", 10, "T-D12", true], [true, "Fedora 45", 10, "T-F45", true],
      [true, "Rocky Linux 9", 10, "T-R9", true], [true, "Ubuntu 22.04 LTS", 10, "T-U22", true], [true, "Ubuntu 24.04 LTS", 10, "T-U24", true],
    ]); // بدون: NVIDIA/CUDA، ویندوز، RHEL، و Debian 11 (غیر cloud-init)
    assert.equal((await queryOne<any>("SELECT key FROM os_templates WHERE dc_ref='T-U24'"))!.key, "up_ubuntu_2404");
  });

  t("قیمت تصادفی: همه‌ی پلن‌های بدون قیمت فعال و قیمت‌دار (ماهانه = ساعتی × ۷۲۰)؛ قیمت ادمین و قیمت صریح بازنویسی نمی‌شود", async () => {
    await query("UPDATE plans SET hourly_price=777, monthly_price=559440, active=TRUE WHERE name='2xCPU-2GB' AND datacenter='upcloud'"); // قیمت ادمین
    const r = await seedCatalog({ randomPrices: true, prices: { "1xCPU-1GB": 4321 }, rnd });
    assert.equal(r.plans.created, 0);
    assert.equal(r.plans.activated, 19); // ۲۰ پلن منهای قیمت‌ادمین
    assert.equal(r.plans.random, 18); // یکی صریح، یکی ادمین
    assert.equal(await planCount(), 20);
    assert.equal((await query<any>("SELECT count(*)::int AS n FROM plans WHERE datacenter='upcloud' AND active AND hourly_price>0 AND monthly_price=hourly_price*720"))[0].n, 20); // ۲۰ پلن: ۱۸ تصادفی + ۱ صریح + ۱ ادمین، همه فعال و ماهانه = ساعتی × ۷۲۰
    assert.deepEqual([(await planRow("1xCPU-1GB")).hourly_price, (await planRow("2xCPU-2GB")).hourly_price], [4321, 777]);
    const before = (await query<any>("SELECT name, hourly_price FROM plans WHERE datacenter='upcloud' ORDER BY name")).map((p) => [p.name, p.hourly_price]);
    await seedCatalog({ randomPrices: true, rnd });
    assert.deepEqual((await query<any>("SELECT name, hourly_price FROM plans WHERE datacenter='upcloud' ORDER BY name")).map((p) => [p.name, p.hourly_price]), before); // idempotent
    assert.ok((await planRow("32xCPU-128GB")).hourly_price > (await planRow("STARTER-1xCPU-1GB")).hourly_price * 10);
  });

  t("بین‌الملل ← UpCloud: ۷ کشور = ۵ کشور + «سایر»؛ کشورهای دو‌لوکیشنه با شمارش؛ ترتیب ثابت", async () => {
    await cb("intl");
    assert.ok(labels().flat().includes("🇪🇺 UpCloud"));
    await cb("dc:upcloud");
    assert.ok(plain().includes("دیتاسنتر UpCloud دارای 9 لوکیشن فعال در 7 کشور است."));
    assert.deepEqual(rb().map((b) => [b.text, b.data]), [
      ["🇫🇮 فنلاند (2)", "uc:c:fi"], ["🇳🇱 هلند", "uc:c:nl"], ["🇩🇪 آلمان", "uc:c:de"], ["🇺🇸 آمریکا (2)", "uc:c:us"], ["🇬🇧 انگلستان", "uc:c:gb"], ["🌐 سایر کشورها...", "uc:cm"],
    ]);
    await cb("uc:cm");
    assert.deepEqual(rb().map((b) => b.data), ["uc:c:au", "uc:c:dk", "uc:cl"]);
  });

  t("فنلاند ← Helsinki #1/#2؛ هلند (یک لوکیشن) مستقیم به سرورها؛ انگلستان با پیشوند uk درست به gb می‌رسد", async () => {
    await cb("uc:c:fi");
    assert.deepEqual(rb().map((b) => [b.text, b.data]), [["Helsinki #1 📍", "uc:p:up_fi-hel1:0:0"], ["Helsinki #2 📍", "uc:p:up_fi-hel2:0:0"], ["⬅️ بازگشت به لیست کشورها", "uc:cl"]]);
    await cb("uc:c:nl");
    assert.ok(html().includes("⚡ انتخاب سرور — 🇪🇺 UpCloud") && plain().includes("لوکیشن: 🇳🇱 Amsterdam #1 | 20 سرور فعال"));
    await cb("uc:c:gb");
    assert.ok(plain().includes("🇬🇧 London #1"));
  });

  t("سرورها: جدول مثل CGI با ترافیک «نامحدود»، فیلتر ترافیک روی «نامحدود»، دکمه‌ی خرید با مشخصات، صفحه‌بندی، فیلتر هسته/رم", async () => {
    await cb("uc:p:up_nl-ams1:0:0");
    assert.ok(html().includes("<tr><th>قیمت ماهانه</th><th>رم</th><th>هسته</th><th>هارد</th><th>ترافیک</th></tr>"));
    assert.ok(html().includes("<td>نامحدود</td>"));
    assert.ok(plain().includes("ترافیک ماهانه") && rb().some((b) => b.text === "نامحدود 🔘" && b.style === "success"));
    assert.equal((html().match(/🛒 خرید /g) ?? []).length, 15);
    assert.ok(plain().includes("صفحه 1 از 2 (20 سرور)"));
    assert.ok(!html().includes("<th>پلن</th>"));
    assert.deepEqual([rbBy("همه 🔘")?.style, rbBy("همه 🔘")?.data], ["primary", "uc:p:up_nl-ams1:0:0:0:999999"]);
    const buyId = (await planRow("1xCPU-1GB")).id;
    const buy = rb().find((b) => b.data === `uc:o:up_nl-ams1:${buyId}`)!;
    assert.ok(buy.text.startsWith("🛒 خرید پلن 1C - 1GB "));
    assert.equal(buy.style, "success");
    assert.equal(buy.data, `uc:o:up_nl-ams1:${(await planRow("1xCPU-1GB")).id}`);
    assert.ok(buy.text.includes(`(${(4321 * 720).toLocaleString("en-US")} ت)`));
    assert.deepEqual(rb().filter((b) => /^(◀️|بعدی)/.test(b.text) || b.text.startsWith("بعدی")).map((b) => b.data), ["uc:p:up_nl-ams1:0:0:1:999999"]);
    await cb("uc:p:up_nl-ams1:0:0:1");
    assert.equal((html().match(/🛒 خرید /g) ?? []).length, 5);
    assert.ok(plain().includes("صفحه 2 از 2") && rb().some((b) => b.text === "◀️ قبلی" && b.data === "uc:p:up_nl-ams1:0:0:0:999999"));
    assert.equal((html().match(/<th>قیمت ماهانه<\/th>/g) ?? []).length, 1); // سرستون برای اولین پلن هر صفحه
    await cb("uc:p:up_nl-ams1:0:1"); // رم ۱GB ← سه پلن (DEV/STARTER/1xCPU)
    assert.equal((html().match(/🛒 خرید /g) ?? []).length, 3);
    assert.ok(!html().includes("صفحه "));
    await cb("uc:p:up_nl-ams1:0:0:9"); // صفحه‌ی خارج از بازه ← آخرین صفحه
    assert.ok(plain().includes("صفحه 2 از 2"));
  });

  t("توزیع‌ها: پلن با دیسک ۱۰GB، تمپلیت AlmaLinux (۱۲GB) را نمی‌بیند؛ پلن ۲۵GB می‌بیند", async () => {
    const small = await planRow("STARTER-1xCPU-1GB"), big = await planRow("1xCPU-1GB");
    await cb(`uc:o:up_nl-ams1:${small.id}`);
    assert.ok(plain().includes("پلن انتخابی: STARTER-1xCPU-1GB (1-1)"));
    assert.deepEqual(rb().map((b) => b.text), ["Ubuntu (2) 🐧", "Debian (1) 🔴", "Rocky Linux (1) 🏔", "Fedora (1) 🔵", "⬅️ بازگشت به پلن‌ها"]);
    await cb(`uc:o:up_nl-ams1:${big.id}`);
    assert.ok(rb().some((b) => b.text === "AlmaLinux (1) ⚪"));
    await cb(`uc:f:up_nl-ams1:${big.id}:ubuntu`);
    assert.deepEqual(rb().slice(0, 2).map((b) => [b.text, b.data]), [["Ubuntu 24.04 LTS 🐧", `uc:v:up_nl-ams1:${big.id}:up_ubuntu_2404`], ["Ubuntu 22.04 LTS 🐧", `uc:v:up_nl-ams1:${big.id}:up_ubuntu_2204`]]);
    await cb(`uc:v:up_nl-ams1:${small.id}:${(await queryOne<any>("SELECT key FROM os_templates WHERE name='AlmaLinux 9'"))!.key}`);
    assert.equal(toast(), "انتخاب نامعتبر"); // AlmaLinux روی دیسک ۱۰GB
  });

  t("callback_data با کلید زون (خط‌تیره‌دار) و کلید OS هیچ‌جا از ۶۴ بایت بیشتر نمی‌شود", async () => {
    const longest = (await query<any>("SELECT key FROM os_templates WHERE datacenter='upcloud'")).map((r) => r.key as string).sort((a, b) => b.length - a.length)[0]!;
    for (const p of ["uc:b:m", "uc:v", "uc:s", "uc:f"]) assert.ok(Buffer.byteLength(`${p}:up_fi-hel2:99999:${longest}`) <= 64, p);
  });

  t("ورودی دستکاری‌شده: لوکیشن CGI/زون ناموجود/پلن ناموجود/OS ناموجود رد می‌شود و پولی کسر نمی‌شود", async () => {
    const big = await planRow("1xCPU-1GB");
    const bal = (await queryOne<any>("SELECT balance FROM users WHERE id=901"))!.balance;
    for (const d of [`uc:b:h:cgi_fi:${big.id}:up_ubuntu_2404`, `uc:b:h:up_zz-nope1:${big.id}:up_ubuntu_2404`, `uc:b:h:up_nl-ams1:99999:up_ubuntu_2404`, `uc:b:h:up_nl-ams1:${big.id}:nope`]) {
      await cb(d);
      assert.equal(toast(), "انتخاب نامعتبر", d);
    }
    assert.equal((await queryOne<any>("SELECT count(*)::int AS n FROM services"))!.n, 0);
    assert.equal((await queryOne<any>("SELECT balance FROM users WHERE id=901"))!.balance, bal);
  });

  t("خرید ساعتی کامل: نام دلخواه، کسر قیمت پلن، ساخت روی زون درست با تمپلیت/اندازه/tier/user_data، تحویل IP/یوزر/پسورد", async () => {
    const big = await planRow("1xCPU-1GB");
    await cb(`uc:v:up_nl-ams1:${big.id}:up_ubuntu_2404`);
    await say("my-upcloud-1");
    assert.ok(html().includes("<h3>⏱ دوره خرید سرور — 🇪🇺 UpCloud</h3>") && html().includes("<td>my-upcloud-1</td>") && html().includes("<td>Ubuntu 24.04 LTS</td>"));
    assert.deepEqual(rb().filter((b) => b.data.startsWith("uc:b:")).map((b) => [b.text, b.style]), [[`⏱ ساعتی — ${(4321).toLocaleString("en-US")} ت`, "primary"], [`📅 ماهانه — ${(4321 * 720).toLocaleString("en-US")} ت`, "success"]]);
    await cb(`uc:b:h:up_nl-ams1:${big.id}:up_ubuntu_2404`);
    assert.equal((await queryOne<any>("SELECT balance FROM users WHERE id=901"))!.balance, 50000000 - 4321);
    let row: any;
    for (let i = 0; i < 120; i++) {
      row = await queryOne<any>("SELECT id, status, ip, dc_meta, login_pass, hourly_price, external_id FROM services ORDER BY id DESC LIMIT 1");
      if (row.status !== "provisioning") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(row.status, "active");
    assert.match(row.ip, /^203\.0\.113\./);
    assert.deepEqual([row.dc_meta.label, row.dc_meta.region, row.hourly_price, row.external_id], ["my-upcloud-1", "nl-ams1", 4321, "srv-1"]);
    const c = creates[0];
    assert.equal(c.zone, "nl-ams1");
    assert.equal(c.plan, "1xCPU-1GB");
    assert.deepEqual(c.storage_devices.storage_device[0], { action: "clone", storage: "T-U24", title: `${c.hostname}-disk0`, size: 25, tier: "maxiops" });
    assert.match(c.user_data, new RegExp(`root:${row.login_pass}`));
    assert.equal(c.metadata, "yes");
    const delivered = out.length ? "" : "";
    void delivered;
  });

  t("پلنِ استاندارد (STARTER): دیسک و tier از خود پلن (۱۰GB، standard) نه پیش‌فرض maxiops", async () => {
    const small = await planRow("STARTER-1xCPU-1GB");
    await cb(`uc:s:up_fi-hel2:${small.id}:up_ubuntu_2204`);
    await cb(`uc:b:h:up_fi-hel2:${small.id}:up_ubuntu_2204`);
    for (let i = 0; i < 120; i++) {
      if ((await queryOne<any>("SELECT status FROM services ORDER BY id DESC LIMIT 1"))!.status !== "provisioning") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const c = creates[1];
    assert.deepEqual([c.zone, c.plan, c.storage_devices.storage_device[0].size, c.storage_devices.storage_device[0].tier], ["fi-hel2", "STARTER-1xCPU-1GB", 10, "standard"]);
    assert.match((await queryOne<any>("SELECT dc_meta FROM services ORDER BY id DESC LIMIT 1"))!.dc_meta.label, /^up-901-usr-[0-9a-f]{4}$/);
  });

  t("زون‌های هر پلن: پلنی که API فقط در fi-hel1 اعلام کرده در هلند نمایش داده نمی‌شود و خریدش در هلند رد می‌شود", async () => {
    restrictZones = true;
    await seedCatalog({ prices: {} });
    const pid = (await planRow("STARTER-1xCPU-2GB")).id;
    assert.deepEqual((await planRow("STARTER-1xCPU-2GB")).dc_data, { zones: ["fi-hel1"] });
    await cb("uc:p:up_fi-hel1:0:0");
    assert.ok(plain().includes("20 سرور فعال") && rb().some((b) => b.data === `uc:o:up_fi-hel1:${pid}`));
    await cb("uc:p:up_nl-ams1:0:0");
    assert.ok(plain().includes("19 سرور فعال") && !rb().some((b) => b.data.endsWith(`:${pid}`)));
    await cb(`uc:o:up_nl-ams1:${pid}`);
    assert.equal(toast(), "انتخاب نامعتبر");
    await cb(`uc:o:up_fi-hel1:${pid}`);
    assert.ok(plain().includes("پلن انتخابی: STARTER-1xCPU-2GB (1-2)"));
    restrictZones = false;
    await seedCatalog({ prices: {} }); // بدون محدودیت ← دوباره در همه‌ی زون‌ها
    assert.deepEqual((await planRow("STARTER-1xCPU-2GB")).dc_data, { zones: null });
  });

  t("فیلتر نام پلن (^STARTER-): فقط STARTERها وارد/فعال می‌ماند، بقیه از منو برداشته می‌شوند ولی ردیف‌شان می‌ماند", async () => {
    const r = await seedCatalog({ prices: {}, planFilter: "^STARTER-" });
    assert.deepEqual([r.plans.list.length, r.plans.filteredOut, r.plans.deactivated], [2, 18, 18]);
    assert.deepEqual((await query<any>("SELECT name FROM plans WHERE datacenter='upcloud' AND active ORDER BY name")).map((p) => p.name), ["STARTER-1xCPU-1GB", "STARTER-1xCPU-2GB"]);
    assert.equal(await planCount(), 20); // ردیف‌ها حذف نشد (سرویس‌های موجود)
    await cb("uc:p:up_nl-ams1:0:0");
    assert.ok(plain().includes("2 سرور فعال") && (html().match(/🛒 خرید /g) ?? []).length === 2 && !html().includes("صفحه "));
    assert.deepEqual(rb().filter((b) => b.text.startsWith("🛒")).map((b) => b.text.split(" (")[0]), ["🛒 خرید پلن 1C - 1GB", "🛒 خرید پلن 1C - 2GB"]);
    // سرویس‌های قبلی روی پلن غیر STARTER دست‌نخورده‌اند
    assert.ok((await query<any>("SELECT count(*)::int AS n FROM services"))[0].n >= 2);
    // فیلتر با حروف کوچک هم کار می‌کند؛ regex نامعتبر و فیلتر بدون نتیجه خطای واضح می‌دهند
    assert.equal((await seedCatalog({ prices: {}, planFilter: "^starter-1xcpu-1gb$" })).plans.list.length, 1);
    await assert.rejects(() => seedCatalog({ prices: {}, planFilter: "(" }), /regex معتبر نیست/);
    await assert.rejects(() => seedCatalog({ prices: {}, planFilter: "^NOPE-" }), /هیچ پلنی با فیلتر/);
    await seedCatalog({ prices: {}, planFilter: "" }); // خالی = همه
    assert.equal((await query<any>("SELECT count(*)::int AS n FROM plans WHERE datacenter='upcloud' AND active"))[0].n, 20);
  });

  t("مدیریت سرور: لیست و صفحه‌ی rich مثل CGI؛ بدون مصرف ترافیک و خرید ترافیک", async () => {
    const s = (await queryOne<any>("SELECT id FROM services WHERE dc_meta->>'label'=$1", ["my-upcloud-1"]))!;
    const keys = () => ((lastRich()?.payload.reply_markup?.inline_keyboard ?? []).flat() as any[]).map((b) => b.callback_data as string); // دکمه‌ها زیر پیام‌اند (native)
    await cb("services");
    assert.ok(html().includes("<h3>🖥 سرورهای من</h3>") && keys().includes(`svc:${s.id}`));
    await cb(`svc:${s.id}`);
    assert.ok(html().includes("<h3>🖥 مدیریت سرور — my-upcloud-1</h3>") && html().includes("<tr><th>🏢 دیتاسنتر</th><td>UpCloud</td></tr>"));
    assert.ok(!plain().includes("مصرف ترافیک") && !keys().some((d) => d.startsWith("ctr:")));
    assert.equal(keys().includes(`rb:${s.id}`), false);
    for (const d of [`pw:${s.id}:off`, `pw:${s.id}:reboot`, `del:${s.id}`]) assert.ok(keys().includes(d), d);
  });

  let failed = 0;
  for (const [name, f] of tests) {
    try { await f(); console.log("✔", name); } catch (e) { failed++; console.log("✘", name, "\n  ", e instanceof Error ? e.message : e); }
  }
  srv.closeAllConnections?.(); srv.close();
  await pool.end();
  console.log(failed ? `\n${failed} TEST(S) FAILED` : "\nUPCLOUD MENU TESTS PASSED");
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
