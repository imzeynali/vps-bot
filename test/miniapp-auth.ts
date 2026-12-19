/**
 * تست اعتبارسنجی initData مینی‌اپ (بدون دیتابیس): npm run test:miniapp
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyInitData } from "../src/web/telegram";

const TOKEN = "123456:TEST-TOKEN";
function sign(fields: Record<string, string>, token = TOKEN) {
  const check = Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", secret).update(check).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}
const now = Date.now();
const base = (over: Record<string, string> = {}) => ({ auth_date: String(Math.floor(now / 1000) - 30), query_id: "AAH", user: JSON.stringify({ id: 900, first_name: "Admin", username: "adm" }), ...over });

const ok = verifyInitData(sign(base()), TOKEN, now);
assert.ok(ok.ok && ok.user.id === 900);
console.log("✔ valid initData accepted");

assert.deepEqual(verifyInitData(sign(base(), "999:OTHER"), TOKEN, now), { ok: false, reason: "bad" });
console.log("✔ signed with another token rejected");

const tampered = sign(base()).replace("900", "901");
assert.equal(verifyInitData(tampered, TOKEN, now).ok, false);
console.log("✔ tampered user id rejected");

const noHash = new URLSearchParams(base()).toString();
assert.equal(verifyInitData(noHash, TOKEN, now).ok, false);
assert.equal(verifyInitData("", TOKEN, now).ok, false);
assert.equal(verifyInitData(sign(base()), "", now).ok, false);
console.log("✔ missing hash / empty input / empty token rejected");

const old = sign(base({ auth_date: String(Math.floor(now / 1000) - 7200) }));
assert.deepEqual(verifyInitData(old, TOKEN, now), { ok: false, reason: "expired" });
console.log("✔ stale initData → expired");

const future = sign(base({ auth_date: String(Math.floor(now / 1000) + 3600) }));
assert.equal(verifyInitData(future, TOKEN, now).ok, false);
console.log("✔ future auth_date rejected");

assert.equal(verifyInitData(sign(base({ user: "not-json" })), TOKEN, now).ok, false);
assert.equal(verifyInitData(sign(base({ user: JSON.stringify({ id: -5 }) })), TOKEN, now).ok, false);
console.log("✔ malformed user rejected");
console.log("ALL OK");
