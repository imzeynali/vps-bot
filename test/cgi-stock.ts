/** ناموجودی CGI: پنهان شدن پلن/ریجن و برگشتن بعد از مهلت */
import assert from "node:assert/strict";
import { query, pool } from "@/core";
import { clearNoStock, markNoStock, stockChecker } from "@/datacenters/cgi/stock";

async function main() {
  await markNoStock("us-east", "a");
  const ok = await stockChecker();
  assert.equal(ok("us-east", "b"), false, "اولین شکست ← کل ریجن");
  assert.ok(ok("eu-west", "a"));
  await clearNoStock("us-east", "a");
  assert.ok((await stockChecker())("us-east", "b"));
  await markNoStock("us-east", "a");
  await query("UPDATE settings SET value='1' WHERE key LIKE 'cgi_nostock:%'");
  assert.ok((await stockChecker())("us-east", "a"), "بعد از مهلت دوباره موجود");
  console.log("✔ موجودی CGI");
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
