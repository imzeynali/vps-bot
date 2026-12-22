/** ناموجودی CGI: پنهان شدن پلن/ریجن و برگشتن بعد از مهلت */
import assert from "node:assert/strict";
import { query, pool } from "@/core";
import { clearNoStock, markNoStock, stockChecker } from "@/datacenters/cgi/stock";

async function main() {
  await markNoStock("us-east", "a");
  let ok = await stockChecker();
  assert.equal(ok("us-east", "a"), false);
  assert.ok(ok("us-east", "b") && ok("eu-west", "a"));
  await markNoStock("us-east", "b");
  await markNoStock("us-east", "c");
  assert.equal((await stockChecker())("us-east", "d"), false, "سه پلن ناموجود ← کل ریجن");
  await clearNoStock("us-east", "c");
  assert.ok((await stockChecker())("us-east", "d"));
  await query("UPDATE settings SET value='1' WHERE key LIKE 'cgi_nostock:%'");
  assert.ok((await stockChecker())("us-east", "a"), "بعد از مهلت دوباره موجود");
  console.log("✔ موجودی CGI");
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
