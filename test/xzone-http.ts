/**
 * تست لایه‌ی HTTP دیتاسنتر X-ZoneServers روی یک شبیه‌ساز کوچک (نمونه‌های مستندات API v1؛ بدون دیتابیس):
 * هدر Bearer + پاکت success/data، Idempotency-Key (201 ساخت / 200 تکرار)، سهمیه‌ی ساعتی از هدرها، سقف ۳۰ سفارش در ۱۵ دقیقه،
 * تجزیه‌ی محصول/لوکیشن/ایمیج، رمز با /password (409 تا running)، لغو (400 تا پایان ساخت)، خطاهای scope/ظرفیت.
 * اجرا: npm run test:xzone
 */
import assert from "node:assert/strict";
import http from "node:http";

async function main() {
  const calls: Array<{ method: string; path: string; auth?: string; idem?: string; body: any }> = [];
  let remaining = 1000;
  let vpsPolls = 0;
  let pwTries = 0;
  const orders = new Map<string, string>(); // Idempotency-Key → order id
  const send = (res: http.ServerResponse, code: number, o: unknown) => {
    res.writeHead(code, { "Content-Type": "application/json", "X-RateLimit-Limit": "1000", "X-RateLimit-Remaining": String(--remaining), "X-RateLimit-Reset": "1788305614" });
    res.end(JSON.stringify(o));
  };
  const srv = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const u = new URL(req.url!, "http://x");
      let body: any = {};
      try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}; } catch { /* */ }
      calls.push({ method: req.method!, path: u.pathname + u.search, auth: req.headers.authorization, idem: req.headers["idempotency-key"] as string | undefined, body });
      if (req.headers.authorization !== "Bearer fbk_TEST") return send(res, 401, { success: false, error: "bad key", code: "UNAUTHORIZED" });
      const p = u.pathname.replace(/^\/api\/v1/, "");
      if (p === "/") return send(res, 200, { success: true, data: { user: { email: "a@b.c" }, key: { label: "bot", scopes: ["read", "services", "orders"], project: null }, rate_limit: { limit: 1000, remaining } } });
      if (p === "/account") return send(res, 200, { success: true, data: { credit_balance: 25.5, currency: "EUR" } });
      if (p === "/locations") return send(res, 200, { success: true, data: { locations: [{ value: "romania", name: "Romania", flag: "🇷🇴", country_code: "RO" }, { value: "netherlands", name: "Netherlands", flag: "🇳🇱", sold_out: true }] } });
      if (p === "/products") return send(res, 200, { success: true, data: { products: [
        { id: "prod-1", name: "VPS 2G", type: "vps", monthly_price: 5, hourly_price: 0.01, specs: { cpu: 2, ram: "2 GB", storage: "40 GB" } },
        { id: "prod-ded", name: "Dedicated X", type: "dedicated", monthly_price: 90 },
      ] } });
      if (p === "/products/prod-1") return send(res, 200, { success: true, data: { product: { id: "prod-1", os_images: [{ id: "img-desk", name: "Ubuntu 24.04 Desktop", orderable: true }, { id: "img-2404", name: "Ubuntu 24.04 LTS", orderable: true }, { id: "img-2204", name: "Ubuntu 22.04", orderable: false }], location_required: true } } });
      if (p === "/products/prod-1/availability") return send(res, 200, { success: true, data: { available: u.searchParams.get("location") !== "netherlands", code: u.searchParams.get("location") === "netherlands" ? "sold_out" : "available" } });
      if (p === "/orders" && req.method === "POST") {
        if (body.productId === "bad-loc") return send(res, 400, { success: false, error: "location not sold here", code: "LOCATION_UNAVAILABLE" });
        if (body.productId === "no-scope") return send(res, 403, { success: false, error: "need orders", code: "SCOPE_REQUIRED", scope: "orders" });
        const key = req.headers["idempotency-key"] as string;
        const replay = key && orders.has(key);
        if (key && !replay) orders.set(key, "ord-1");
        return send(res, replay ? 200 : 201, { success: true, data: { order: { id: "ord-1" }, services: [{ id: "svc-1", status: "pending" }], document: null, settled: true, ...(replay ? { idempotent: true } : {}) } });
      }
      if (p === "/orders" && req.method === "GET") return send(res, 200, { success: true, data: { orders: orders.has(u.searchParams.get("idempotencyKey") ?? "") ? [{ id: "ord-1", services: [{ id: "svc-1" }] }] : [] } });
      if (p === "/vps/svc-1" && req.method === "GET") {
        vpsPolls++;
        return send(res, 200, { success: true, data: vpsPolls < 3 ? { id: "svc-1", status: "pending", instance: null, primary_ip: null } : { id: "svc-1", status: "active", instance: { state: "running" }, primary_ip: "203.0.113.30", os_installation_status: "completed" } });
      }
      if (p === "/vps/svc-1/password") {
        if (++pwTries === 1) return send(res, 409, { success: false, error: "VM not running", code: "CONFLICT" });
        return send(res, 200, { success: true, data: { available: true, job_id: "j1", user: "root" } });
      }
      if (p === "/vps/svc-1/reboot") return send(res, 200, { success: true, data: { completed: true } });
      if (p === "/services/svc-1/cancel") {
        if (vpsPolls < 3) return send(res, 400, { success: false, error: "still building", code: "BAD_REQUEST" });
        return send(res, 200, { success: true, data: { immediate: true } });
      }
      if (p === "/limit-test") return send(res, 429, { success: false, error: "slow down", code: "ACTION_RATE_LIMITED", retry_after_seconds: 7 });
      return send(res, 404, { success: false, error: "not found", code: "NOT_FOUND" });
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const port = (srv.address() as any).port;
  Object.assign(process.env, {
    XZ_API_URL: `http://127.0.0.1:${port}/api/v1`, XZ_API_KEY: "fbk_TEST", XZ_TIMEOUT_MS: "3000", XZ_POLL_MS: "30", XZ_ORDERS_PER_15MIN: "3",
    DATABASE_URL: process.env.DATABASE_URL ?? "postgres://x:y@127.0.0.1:1/z", BOT_TOKEN: process.env.BOT_TOKEN ?? "1:x", ADMIN_IDS: "1",
  });
  const H = await import("../src/datacenters/xzone/http");
  const S = await import("../src/datacenters/xzone/seed");
  const { config } = await import("../src/core");

  const tests: [string, () => Promise<void>][] = [];
  const t = (n: string, f: () => Promise<void>) => tests.push([n, f]);

  t("هدر Bearer و باز کردن پاکت {success,data}؛ سهمیه‌ی ساعتی از هدرها", async () => {
    const me = await H.call<any>("GET", "/");
    assert.equal(me.user.email, "a@b.c");
    assert.equal(calls[0]!.auth, "Bearer fbk_TEST");
    assert.ok((H.rateInfo().remaining ?? 0) <= 999 && H.rateInfo().limit === 1000);
  });
  t("کلید اشتباه ← auth؛ scope گم‌شده ← config با نام scope", async () => {
    const m = config.xzone as { apiKey: string };
    m.apiKey = "fbk_BAD";
    await assert.rejects(() => H.call("GET", "/"), (e: any) => e.kind === "auth" && e.status === 401);
    m.apiKey = "fbk_TEST";
    await assert.rejects(() => H.call("POST", "/orders", { body: { productId: "no-scope" } }), (e: any) => e.kind === "config" && e.code === "SCOPE_REQUIRED" && /orders/.test(e.message));
  });
  t("تجزیه‌ی محصولات: dedicated حذف، مشخصات «2 GB»/«40 GB» خوانده می‌شود", async () => {
    const p = S.parseProducts(await H.call("GET", "/products"));
    assert.equal(p.length, 1);
    assert.deepEqual([p[0]!.id, p[0]!.cpu, p[0]!.ramMb, p[0]!.diskGb, p[0]!.hourly], ["prod-1", 2, 2048, 40, "0.01"]);
  });
  t("لوکیشن‌ها با پرچم و sold_out", async () => {
    const l = S.parseLocations(await H.call("GET", "/locations"));
    assert.deepEqual(l.map((x) => [x.value, x.flag, x.soldOut]), [["romania", "🇷🇴", false], ["netherlands", "🇳🇱", true]]);
  });
  t("انتخاب ایمیج: Ubuntu ساده و قابل‌سفارش (نه Desktop و نه orderable:false)", async () => {
    const d = await H.call<any>("GET", "/products/prod-1");
    assert.equal(H.pickImage(H.arr(d.product, "os_images"), "ubuntu-24.04")?.id, "img-2404");
    assert.equal(H.pickImage(H.arr(d.product, "os_images"), "ubuntu-22.04"), null);
  });
  t("Idempotency-Key: بار اول 201، تکرار 200 با idempotent=true و همان سفارش", async () => {
    const body = { productId: "prod-1", billingCycle: "hourly", hostname: "xz1.example.com", location: "romania", configOptions: { os_image_id: "img-2404" } };
    const a = await H.call<any>("POST", "/orders", { body, headers: { "Idempotency-Key": "bot-svc-1" }, safeRetry: true });
    assert.equal(a.__status, 201);
    const b = await H.call<any>("POST", "/orders", { body, headers: { "Idempotency-Key": "bot-svc-1" }, safeRetry: true });
    assert.equal(b.__status, 200);
    assert.equal(b.idempotent, true);
    assert.equal(calls.filter((c) => c.path === "/api/v1/orders" && c.method === "POST" && c.body.productId === "prod-1").every((c) => c.idem === "bot-svc-1"), true);
  });
  t("پیدا کردن سفارش با idempotencyKey و تحویل: pending → active/running با IP", async () => {
    const o = await H.call<any>("GET", "/orders", { query: { idempotencyKey: "bot-svc-1" } });
    assert.equal(o.orders[0].services[0].id, "svc-1");
    let v = await H.getVps("svc-1");
    assert.equal(v!.status, "pending");
    await H.getVps("svc-1");
    v = await H.getVps("svc-1");
    assert.deepEqual([v!.status, v!.state, v!.ip], ["active", "running", "203.0.113.30"]);
  });
  t("رمز: 409 تا running شدن، بعد 200 (منطق تکرار)", async () => {
    await assert.rejects(() => H.call("POST", "/vps/svc-1/password", { body: { password: "Abcd1234xyz" } }), (e: any) => e.status === 409);
    const r = await H.call<any>("POST", "/vps/svc-1/password", { body: { password: "Abcd1234xyz" } });
    assert.equal(r.user, "root");
  });
  t("خطای ظرفیت/لوکیشن ← hint کاربر و definitive (4xx)", async () => {
    await assert.rejects(() => H.call("POST", "/orders", { body: { productId: "bad-loc" } }), (e: any) => e.kind === "http" && e.code === "LOCATION_UNAVAILABLE" && !!e.userHint);
  });
  t("429 با retry_after ← kind=rate (برای GET تا دو بار تکرار نمی‌شود چون همان 429 می‌ماند)", async () => {
    await assert.rejects(() => H.call("POST", "/limit-test", { body: {} }), (e: any) => e.kind === "rate" && e.code === "ACTION_RATE_LIMITED");
  });
  t("سقف سفارش ۳ در ۱۵ دقیقه (تنظیم تست): سوم رد می‌شود، چهارم با خطای ظرفیت", async () => {
    await H.acquireOrderSlot(50);
    await H.acquireOrderSlot(50);
    await H.acquireOrderSlot(50);
    await assert.rejects(() => H.acquireOrderSlot(50), (e: any) => e.kind === "build" && e.code === "ORDER_RATE" && !!e.userHint);
    assert.equal(H.ordersInWindow(), 3);
  });
  t("لغو سرویس در حال ساخت 400 می‌دهد؛ بعد از آماده شدن 200", async () => {
    vpsPolls = 0; // دوباره «در حال ساخت»
    await assert.rejects(() => H.call("POST", "/services/svc-1/cancel", { body: { immediate: true } }), (e: any) => e.status === 400);
    vpsPolls = 5;
    const r = await H.call<any>("POST", "/services/svc-1/cancel", { body: { immediate: true } });
    assert.equal(r.immediate, true);
  });
  t("تجزیه‌ی قیمت‌ها", async () => {
    assert.deepEqual(S.parsePrices("VPS 2G=2500,x=0,VPS 4G=9000"), { "VPS 2G": 2500, "VPS 4G": 9000 });
  });

  let failed = 0;
  for (const [name, f] of tests) {
    try { await f(); console.log("✅", name); } catch (e) { failed++; console.log("❌", name, "\n   ", e instanceof Error ? e.message : e); }
  }
  srv.closeAllConnections?.(); srv.close();
  console.log(failed ? `\n${failed} تست ناموفق` : `\nهمه‌ی ${tests.length} تست X-Zone (HTTP) سبز است`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
