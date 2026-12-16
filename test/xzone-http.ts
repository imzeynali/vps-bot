/**
 * تست لایه‌ی HTTP دیتاسنتر X-ZoneServers (Reseller API) روی یک شبیه‌ساز کوچک (بدون دیتابیس):
 * هدر Bearer rsk_ + پاکت success/data، امضای HMAC V2 (سرور شبیه‌ساز امضا را مستقل دوباره حساب می‌کند: هدرها، ۶ فیلد، هش بدنه، nonce تازه برای هر تلاش)،
 * GET بدون امضا، externalOrderId (201 ساخت / 200 تکرار)، سهمیه‌ی ساعتی از هدرها، سقف سفارش، تجزیه‌ی محصول/لوکیشن/ایمیج، خطاهای 401/403/429/502.
 * اجرا: npm run test:xzone
 */
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import http from "node:http";

const SECRET = "a".repeat(32) + "b".repeat(32);

async function main() {
  const calls: Array<{ method: string; path: string; auth?: string; headers: http.IncomingHttpHeaders; raw: string; body: any }> = [];
  const nonces = new Set<string>();
  let remaining = 1000;
  let svcPolls = 0;
  const orders = new Map<string, string>(); // externalOrderId → order id
  const send = (res: http.ServerResponse, code: number, o: unknown) => {
    res.writeHead(code, { "Content-Type": "application/json", "X-RateLimit-Limit": "1000", "X-RateLimit-Remaining": String(--remaining), "X-RateLimit-Reset": "1788305614" });
    res.end(JSON.stringify(o));
  };
  const srv = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const u = new URL(req.url!, "http://x");
      const raw = Buffer.concat(chunks).toString();
      let body: any = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { /* */ }
      calls.push({ method: req.method!, path: u.pathname + u.search, auth: req.headers.authorization, headers: req.headers, raw, body });
      if (req.headers.authorization !== "Bearer rsk_TEST") return send(res, 401, { success: false, error: "Invalid API key" });
      // ── اعتبارسنجی امضا (مستقل از کد کلاینت) ──
      if (req.method !== "GET") {
        const sig = String(req.headers["x-reseller-signature-v2"] ?? "");
        const ts = String(req.headers["x-reseller-timestamp"] ?? "");
        const nonce = String(req.headers["x-reseller-nonce"] ?? "");
        if (!sig) return send(res, 401, { success: false, error: "Request signature required" });
        if (!/^[A-Za-z0-9_-]{16,128}$/.test(nonce)) return send(res, 400, { success: false, error: "Invalid X-Reseller-Nonce" });
        if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return send(res, 401, { success: false, error: "Request timestamp outside the allowed window" });
        const expect = "hmac-sha256=" + createHmac("sha256", SECRET).update(["v2", ts, nonce, req.method, req.url, createHash("sha256").update(raw).digest("hex")].join("\n")).digest("hex");
        if (sig !== expect) return send(res, 401, { success: false, error: "Invalid signature" });
        if (nonces.has(nonce)) return send(res, 401, { success: false, error: "Request already received (nonce reused)" });
        nonces.add(nonce);
      } else if (req.headers["x-reseller-signature-v2"]) {
        return send(res, 400, { success: false, error: "GET must not be signed in this test" });
      }
      const p = u.pathname.replace(/^\/api\/v1\/reseller/, "");
      const ok = (data: unknown, code = 200) => send(res, code, { success: true, data });
      if (p === "/products") return ok({ currency: "EUR", products: [
        { id: "prod-1", name: "VPS 2G", category: "VPS", currency: "EUR", pricing: { hourly: 0.01, monthly: 5, setupFee: 0 }, specs: { cpu: 2, ram: "2 GB", storage: "40 GB" } },
        { id: "prod-ded", name: "Dedicated X", category: "Dedicated Servers", pricing: { monthly: 90 } },
      ] });
      if (p === "/products/prod-1/schema") return ok({
        productId: "prod-1", billingCycles: ["monthly", "hourly"], locationRequired: true,
        osImages: [{ id: "img-desk", name: "Ubuntu 24.04 Desktop" }, { id: "img-2404", name: "Ubuntu 24.04 LTS" }, { id: "img-2204", name: "Ubuntu 22.04" }],
        locationPricing: [{ value: "de1", name: "Frankfurt, Germany", monthly: 0, available: true }, { value: "nl1", name: "Netherlands", monthly: 0, available: false }],
      });
      if (p === "/products/prod-1/availability") return ok({ available: u.searchParams.get("location") !== "nl1", code: u.searchParams.get("location") === "nl1" ? "sold_out" : "available" });
      if (p === "/orders" && req.method === "POST") {
        if (body.productId === "bad-loc") return send(res, 400, { success: false, error: "location not sold here", code: "LOCATION_UNAVAILABLE" });
        if (body.productId === "no-scope") return send(res, 403, { success: false, error: "Missing scope: orders", code: "SCOPE_REQUIRED" });
        if (body.productId === "pay-ok-prov-fail") return send(res, 502, { success: false, error: "provisioning failed", data: { orderId: "ord-9" } });
        const key = body.externalOrderId as string;
        const replay = key && orders.has(key);
        if (key && !replay) orders.set(key, "ord-1");
        return ok({ orderId: "ord-1", externalOrderId: key, status: "paid", services: [{ serviceId: "svc-1", status: "pending" }], ...(replay ? { idempotent: true } : {}) }, replay ? 200 : 201);
      }
      if (p === "/orders" && req.method === "GET") return ok({ orders: orders.has(u.searchParams.get("externalOrderId") ?? "") ? [{ orderId: "ord-1", externalOrderId: u.searchParams.get("externalOrderId"), services: [{ serviceId: "svc-1" }] }] : [] });
      if (p === "/services/svc-1" && req.method === "GET") {
        svcPolls++;
        return ok(svcPolls < 3 ? { serviceId: "svc-1", status: svcPolls < 2 ? "pending" : "installing", serverIp: null } : { serviceId: "svc-1", status: "active", serverIp: "203.0.113.30", hostname: "xz1.example.com", serverLocation: "de1" });
      }
      if (p === "/services/svc-1/password") return ok({ message: "ok" });
      if (p === "/services/svc-1/power") return ok({ message: "ok" });
      if (p === "/services/svc-1" && req.method === "DELETE") return ok({ alreadyTerminated: false });
      if (p === "/limit-test") return send(res, 429, { success: false, error: "slow down", code: "RATE_LIMITED" });
      return send(res, 404, { success: false, error: "not found", code: "NOT_FOUND" });
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const port = (srv.address() as any).port;
  Object.assign(process.env, {
    XZ_API_URL: `http://127.0.0.1:${port}/api/v1/reseller`, XZ_API_KEY: "rsk_TEST", XZ_SIGNING_SECRET: SECRET, XZ_TIMEOUT_MS: "3000", XZ_POLL_MS: "30", XZ_ORDERS_PER_15MIN: "3",
    DATABASE_URL: process.env.DATABASE_URL ?? "postgres://x:y@127.0.0.1:1/z", BOT_TOKEN: process.env.BOT_TOKEN ?? "1:x", ADMIN_IDS: "1",
  });
  const H = await import("../src/datacenters/xzone/http");
  const S = await import("../src/datacenters/xzone/seed");
  const { config } = await import("../src/core");

  const tests: [string, () => Promise<void>][] = [];
  const t = (n: string, f: () => Promise<void>) => tests.push([n, f]);

  t("GET: Bearer rsk_، بدون امضا، باز کردن پاکت؛ سهمیه‌ی ساعتی از هدرها", async () => {
    const r = await H.call<any>("GET", "/products");
    assert.equal(r.currency, "EUR");
    const c = calls[calls.length - 1]!;
    assert.equal(c.auth, "Bearer rsk_TEST");
    assert.equal(c.headers["x-reseller-signature-v2"], undefined);
    assert.ok((H.rateInfo().remaining ?? 0) <= 999 && H.rateInfo().limit === 1000);
  });
  t("امضای V2: signV2 با بردار مستقل برابر است و POST/DELETE درست امضا می‌شوند (path کامل، هش بدنه، nonce یکتا)", async () => {
    const ts = "1735689600", nonce = "4f1c2a9e8b7d6c5a4f3e2d1c0b9a8f7e";
    const want = "hmac-sha256=" + createHmac("sha256", "topsecret").update(["v2", ts, nonce, "POST", "/api/v1/reseller/orders", createHash("sha256").update('{"a":1}').digest("hex")].join("\n")).digest("hex");
    assert.equal(H.signV2("topsecret", "post", "/api/v1/reseller/orders", '{"a":1}', ts, nonce), want);
    // DELETE بدون بدنه (هش رشته‌ی خالی) و POST با query
    await H.call("DELETE", "/services/svc-1");
    const d = calls[calls.length - 1]!;
    assert.match(String(d.headers["x-reseller-signature-v2"]), /^hmac-sha256=[0-9a-f]{64}$/);
    assert.equal(d.raw, "");
    await H.call("POST", "/services/svc-1/power", { body: { action: "restart" } });
    assert.deepEqual(calls[calls.length - 1]!.body, { action: "restart" });
    assert.equal(new Set(calls.filter((c) => c.method !== "GET").map((c) => c.headers["x-reseller-nonce"])).size, calls.filter((c) => c.method !== "GET").length);
  });
  t("Signing secret اشتباه ← 401 با راهنمای secret؛ نبودن secret ← config", async () => {
    const m = config.xzone as { signingSecret: string; apiKey: string };
    m.signingSecret = "f".repeat(64);
    await assert.rejects(() => H.call("POST", "/services/svc-1/power", { body: { action: "start" } }), (e: any) => e.kind === "auth" && e.status === 401 && /Signing secret/.test(e.message));
    m.signingSecret = "";
    await assert.rejects(() => H.call("POST", "/services/svc-1/power", { body: { action: "start" } }), (e: any) => e.kind === "config" && /XZ_SIGNING_SECRET/.test(e.message));
    await H.call("GET", "/products"); // GET بدون secret هم کار می‌کند
    m.signingSecret = SECRET;
    m.apiKey = "rsk_BAD";
    await assert.rejects(() => H.call("GET", "/products"), (e: any) => e.kind === "auth" && /rsk_/.test(e.message));
    m.apiKey = "rsk_TEST";
  });
  t("scope گم‌شده ← config", async () => {
    await assert.rejects(() => H.call("POST", "/orders", { body: { productId: "no-scope" } }), (e: any) => e.kind === "config" && e.code === "SCOPE_REQUIRED");
  });
  t("تجزیه‌ی محصولات: dedicated حذف، قیمت از pricing، مشخصات «2 GB»/«40 GB»", async () => {
    const p = S.parseProducts(await H.call("GET", "/products"));
    assert.equal(p.length, 1);
    assert.deepEqual([p[0]!.id, p[0]!.cpu, p[0]!.ramMb, p[0]!.diskGb, p[0]!.hourly, p[0]!.monthly], ["prod-1", 2, 2048, 40, "0.01", "5"]);
  });
  t("لوکیشن‌ها از locationPricing شِما: کشور از نام، پر بودن", async () => {
    const schema = await H.call<any>("GET", "/products/prod-1/schema");
    const l = S.parseLocations([{ productId: "prod-1", schema }]);
    assert.deepEqual(l.map((x) => [x.value, x.cc, x.flag, x.soldOut]), [["de1", "de", "🇩🇪", false], ["nl1", "nl", "🇳🇱", true]]);
    assert.equal(S.ccOfLocation("usa-dallas", "Dallas"), "us");
    assert.equal(S.ccOfLocation("czechia-prague-1", "Prague"), "cz");
  });
  t("انتخاب ایمیج: Ubuntu ساده (نه Desktop)", async () => {
    const d = await H.call<any>("GET", "/products/prod-1/schema");
    assert.equal(H.pickImage(H.arr(d, "osImages"), "ubuntu-24.04")?.id, "img-2404");
    assert.equal(H.pickImage(H.arr(d, "osImages"), "Ubuntu 22.04")?.id, "img-2204");
  });
  t("externalOrderId: بار اول 201، تکرار 200 با idempotent=true و همان سفارش (هر تلاش امضای تازه)", async () => {
    const body = { productId: "prod-1", billingCycle: "hourly", quantity: 1, externalOrderId: "bot-svc-1", configuration: { hostname: "xz1.example.com", location: "de1", osImageId: "img-2404" } };
    const a = await H.call<any>("POST", "/orders", { body, safeRetry: true });
    assert.equal(a.__status, 201);
    assert.equal(a.services[0].serviceId, "svc-1");
    const b = await H.call<any>("POST", "/orders", { body, safeRetry: true });
    assert.equal(b.__status, 200);
    assert.equal(b.idempotent, true);
  });
  t("پیدا کردن سفارش با externalOrderId و تحویل: pending → installing → active با IP", async () => {
    const o = await H.call<any>("GET", "/orders", { query: { externalOrderId: "bot-svc-1" } });
    assert.equal(o.orders[0].services[0].serviceId, "svc-1");
    svcPolls = 0;
    let v = await H.getVps("svc-1");
    assert.equal(v!.status, "pending");
    assert.equal((await H.getVps("svc-1"))!.status, "installing");
    v = await H.getVps("svc-1");
    assert.deepEqual([v!.status, v!.ip, v!.hostname, v!.location], ["active", "203.0.113.30", "xz1.example.com", "de1"]);
    assert.equal(await H.getVps("nope"), null);
  });
  t("خطای ظرفیت/لوکیشن ← hint کاربر و definitive (4xx)؛ 502 پس از پرداخت ← orderId در پیام و بدون تکرار", async () => {
    await assert.rejects(() => H.call("POST", "/orders", { body: { productId: "bad-loc" } }), (e: any) => e.kind === "http" && e.code === "LOCATION_UNAVAILABLE" && !!e.userHint);
    const before = calls.filter((c) => c.method === "POST" && c.body.productId === "pay-ok-prov-fail").length;
    await assert.rejects(() => H.call("POST", "/orders", { body: { productId: "pay-ok-prov-fail" }, safeRetry: true }), (e: any) => e.status === 502 && /ord-9/.test(e.message));
    assert.equal(calls.filter((c) => c.method === "POST" && c.body.productId === "pay-ok-prov-fail").length, before + 1);
  });
  t("429 ← kind=rate", async () => {
    await assert.rejects(() => H.call("POST", "/limit-test", { body: {} }), (e: any) => e.kind === "rate" && e.status === 429);
  });
  t("سقف سفارش ۳ در ۱۵ دقیقه (تنظیم تست): چهارم با خطای ظرفیت", async () => {
    await H.acquireOrderSlot(50);
    await H.acquireOrderSlot(50);
    await H.acquireOrderSlot(50);
    await assert.rejects(() => H.acquireOrderSlot(50), (e: any) => e.kind === "build" && e.code === "ORDER_RATE" && !!e.userHint);
    assert.equal(H.ordersInWindow(), 3);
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
