/**
 * تست منطق مدیریت API از پنل ادمین (بدون دیتابیس و تلگرام):
 * ذخیره‌ی اتمیک در .env.local، ماسک و اعتبارسنجی، «تست قبل از ذخیره + برگشت»، ذخیره‌ی اجباری، تنظیم‌نشده، حذف کلیدها،
 * ذخیره‌های هم‌زمان، و درست بودن get/set همه‌ی فیلدهای واقعی دیتاسنترها.
 * اجرا: npm run test:apiadmin
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

async function main() {
  const dir = mkdtempSync(path.join(tmpdir(), "apiadmin-"));
  const envFile = path.join(dir, ".env.local");
  writeFileSync(envFile, 'BOT_TOKEN="abc"\nFAKE_KEY="old-key-1234"\nFAKE_URL="https://old.example.com"\n# comment\nOTHER=1\n', { mode: 0o600 });
  Object.assign(process.env, {
    ENV_FILE: envFile, DATABASE_URL: process.env.DATABASE_URL ?? "postgres://x:y@127.0.0.1:1/z", BOT_TOKEN: process.env.BOT_TOKEN ?? "1:x", ADMIN_IDS: "1",
  });
  const A = await import("../src/lib/apiAdmin");
  const R = await import("../src/datacenters/registry");
  const { config } = await import("../src/core");

  // دیتاسنتر ساختگی با health کنترل‌پذیر
  const st = { key: "old-key-1234", url: "https://old.example.com", healthCalls: 0 };
  R.registerDatacenter({
    id: "fakedc", title: "Fake", region: "intl", implemented: true,
    isConfigured: () => !!st.key && !!st.url,
    health: async () => { st.healthCalls++; return st.key === "good-key-9999" ? { ok: true, detail: "OK fake", ms: 5 } : { ok: false, detail: "HTTP 401 رد شد" }; },
    provision: async () => { throw new Error("x"); }, power: async () => {}, rebuild: async () => ({ password: "x" }), remove: async () => {}, refreshIp: async () => null,
    isDefinitiveFailure: () => false, removeOrphan: async () => {}, findExisting: async () => null,
  } as never);
  A.defineFields("fakedc", [
    { env: "FAKE_KEY", label: "کلید", secret: true, core: true, pattern: /^[^\s"'`$\\]{8,400}$/, hint: "کلید", get: () => st.key, set: (v) => (st.key = v) },
    { env: "FAKE_URL", label: "آدرس", core: true, pattern: /^https?:\/\/[^\s"'`$\\]+$/, hint: "URL", get: () => st.url, set: (v) => (st.url = v) },
    { env: "FAKE_NOTE", label: "یادداشت", pattern: /^[A-Za-z0-9 ]{1,20}$/, hint: "اختیاری", get: () => "", set: () => {} },
  ]);
  const file = () => readFileSync(envFile, "utf8");

  const tests: [string, () => Promise<void>][] = [];
  const t = (n: string, f: () => Promise<void>) => tests.push([n, f]);

  t("ذخیره‌ی اتمیک: کلید موجود جایگزین، کلید تازه اضافه، بقیه‌ی خطوط و کامنت دست‌نخورده، دسترسی 600", async () => {
    const r = A.persistEnv({ FAKE_KEY: "new-key-5555", ADDED: "yes" });
    assert.equal(r.ok, true);
    const c = file();
    assert.match(c, /^BOT_TOKEN="abc"$/m);
    assert.match(c, /^# comment$/m);
    assert.match(c, /^OTHER=1$/m);
    assert.equal(c.match(/^FAKE_KEY=/gm)!.length, 1);
    assert.match(c, /^FAKE_KEY="new-key-5555"$/m);
    assert.match(c, /^ADDED="yes"$/m);
    assert.equal((statSync(envFile).mode & 0o777).toString(8), "600");
    assert.equal(existsSync(`${envFile}.tmp${process.pid}`), false);
    A.persistEnv({ FAKE_KEY: "old-key-1234" });
  });
  t("مقدار/کلید خطرناک (نقل‌قول، $، خط جدید) هرگز در فایل نوشته نمی‌شود", async () => {
    const before = file();
    for (const bad of [{ K: 'a"b' }, { K: "a$b" }, { K: "a\nb" }, { K: "a`b" }, { "bad key": "x" }] as Array<Record<string, string>>) assert.equal(A.persistEnv(bad).ok, false);
    assert.equal(file(), before);
  });
  t("ماسک: راز فقط ۴ کاراکتر اول و طول؛ غیرراز کامل؛ خالی «—»", async () => {
    const [key, url] = A.fieldsOf("fakedc");
    assert.equal(A.mask(key!, "abcdef123456"), "abcd••••••• (12)");
    assert.equal(A.mask(url!, "https://x.io"), "https://x.io");
    assert.equal(A.mask(key!, ""), "—");
  });
  t("اعتبارسنجی: فرمت نامعتبر رد، فیلد اصلی خالی رد، فیلد اختیاری خالی مجاز", async () => {
    const [key, url, note] = A.fieldsOf("fakedc");
    assert.ok(A.validate(key!, "short"));
    assert.ok(A.validate(key!, "has space 123456"));
    assert.equal(A.validate(key!, "good-key-9999"), null);
    assert.ok(A.validate(url!, "ftp://x"));
    assert.ok(A.validate(url!, ""));
    assert.equal(A.validate(note!, ""), null);
  });
  t("جایگزینی موفق: تست می‌شود، اعمال و در فایل و process.env ذخیره می‌شود", async () => {
    const r = await A.applyAndVerify("fakedc", { FAKE_KEY: "good-key-9999" });
    assert.deepEqual([r.ok, r.saved, r.persisted, r.tested], [true, true, true, true]);
    assert.equal(st.key, "good-key-9999");
    assert.equal(process.env.FAKE_KEY, "good-key-9999");
    assert.match(file(), /^FAKE_KEY="good-key-9999"$/m);
  });
  t("جایگزینی با کلید خراب: تست رد می‌شود ← مقدار قبلی برمی‌گردد و فایل تغییر نمی‌کند", async () => {
    const before = file();
    const r = await A.applyAndVerify("fakedc", { FAKE_KEY: "bad-key-0000" });
    assert.deepEqual([r.ok, r.saved, r.tested], [false, false, true]);
    assert.match(r.detail, /401/);
    assert.equal(st.key, "good-key-9999");
    assert.equal(file(), before);
  });
  t("ذخیره‌ی اجباری (force): با تست ناموفق هم ذخیره می‌شود", async () => {
    const r = await A.applyAndVerify("fakedc", { FAKE_KEY: "bad-key-0000" }, true);
    assert.deepEqual([r.saved, r.persisted, r.ok], [true, true, false]);
    assert.match(file(), /^FAKE_KEY="bad-key-0000"$/m);
    await A.applyAndVerify("fakedc", { FAKE_KEY: "good-key-9999" });
  });
  t("ذخیره‌های هم‌زمان گم نمی‌شوند (قفل ترتیبی روی فایل)", async () => {
    await Promise.all([A.applyAndVerify("fakedc", { FAKE_URL: "https://a.example.com" }), A.applyAndVerify("fakedc", { FAKE_URL: "https://b.example.com" }), A.applyAndVerify("fakedc", { FAKE_KEY: "good-key-9999" })]);
    const c = file();
    assert.equal(c.match(/^FAKE_URL=/gm)!.length, 1);
    assert.equal(c.match(/^FAKE_KEY=/gm)!.length, 1);
    assert.match(c, /^FAKE_URL="https:\/\/(a|b)\.example\.com"$/m);
  });
  t("حذف کلیدها: فیلدهای اصلی خالی می‌شوند، دیتاسنتر «تنظیم‌نشده»، فایل KEY=\"\"", async () => {
    const r = await A.clearCredentials("fakedc");
    assert.equal(r.saved, true);
    assert.equal(st.key, "");
    assert.match(file(), /^FAKE_KEY=""$/m);
    assert.match(file(), /^FAKE_URL=""$/m);
  });
  t("دیتاسنتر هنوز کامل تنظیم‌نشده: ذخیره می‌شود ولی تست ممکن نیست (tested=false)", async () => {
    const r = await A.applyAndVerify("fakedc", { FAKE_KEY: "good-key-9999" }); // url هنوز خالی است
    assert.deepEqual([r.saved, r.tested], [true, false]);
  });
  t("دیتاسنتر نامعتبر رد می‌شود", async () => {
    assert.equal((await A.applyAndVerify("nope", { X: "1" })).saved, false);
  });
  t("همه‌ی فیلدهای واقعی (virtualizor/cgi/h3c/virtua/upcloud/xzone): get/set هم‌خوان و روی config اثر می‌گذارد", async () => {
    for (const dc of ["virtualizor", "cgi", "h3c", "virtua", "upcloud", "xzone"]) {
      assert.ok(A.fieldsOf(dc).length > 0, dc);
      assert.ok(A.coreFields(dc).length > 0, `${dc} بدون فیلد اصلی`);
      for (const d of A.fieldsOf(dc)) {
        const orig = d.get();
        const probe = d.env === "VIRT_INSECURE_TLS" ? "1" : d.env === "UPCLOUD_PASSWORD_MODE" ? "api" : d.env.endsWith("_LOCATIONS") || d.env.endsWith("_ZONES") ? "aa-bb1,cc-dd2" : d.env.endsWith("_URL") ? "https://probe.example.com" : d.env === "VIRTUA_PROJECT" ? "abcdef12-3456-7890" : d.env === "CGI_APP_CRED_ID" ? "abcdef1234567890" : "probeValue12345";
        assert.equal(A.validate(d, probe), null, `${d.env} probe معتبر نیست`);
        d.set(probe);
        assert.ok(d.get().length > 0, `${d.env} پس از set خالی است`);
        d.set(orig);
        assert.equal(d.get(), orig, `${d.env} برنگشت`);
      }
    }
  });
  t("config یک singleton سراسری است (مسیرهای مختلف Next یک شیء را می‌بینند)", async () => {
    assert.equal((globalThis as { __botConfig?: unknown }).__botConfig, config);
  });

  let failed = 0;
  for (const [name, f] of tests) {
    try { await f(); console.log("✅", name); } catch (e) { failed++; console.log("❌", name, "\n   ", e instanceof Error ? e.message : e); }
  }
  console.log(failed ? `\n${failed} تست ناموفق` : `\nهمه‌ی ${tests.length} تست مدیریت API سبز است`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
