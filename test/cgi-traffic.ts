/**
 * تست منطق ترافیک CGI (نیازمند دیتابیس): npm run test:cgitraffic
 * شمارنده‌ی تجمعی، ریست شمارنده، دوره‌ی جدید، خرید با کیف پول و کمبود موجودی.
 */
import assert from "node:assert/strict";
import { pool, query, queryOne } from "../src/core";
import { applyReading, buyTraffic, pollService } from "../src/lib/cgiTraffic";
import { parseNovaDiagnostics } from "../src/datacenters/cgi/traffic";

const GB = 1024 ** 3;
async function main() {
  // پارس diagnostics (قالب جدید و قدیمی)
  assert.deepEqual(parseNovaDiagnostics({ nic_details: [{ tx_octets: 10, rx_octets: 4 }, { tx_octets: 5, rx_octets: 1 }] }), { tx: 15, rx: 5 });
  assert.deepEqual(parseNovaDiagnostics({ vnet0_tx: 7, vnet0_rx: 3, vnet0_tx_packets: 99 }), { tx: 7, rx: 3 });
  assert.equal(parseNovaDiagnostics({ cpu0_time: 1 }), null);
  console.log("✔ diagnostics parser");

  await query("INSERT INTO users (id, username, balance) VALUES (777001,'t_rich',1000000),(777002,'t_poor',100) ON CONFLICT (id) DO UPDATE SET balance=EXCLUDED.balance");
  const plan = (await queryOne<{ id: number }>("INSERT INTO plans (name,cpu,ram_gb,disk_gb,hourly_price,datacenter,dc_ref,active) VALUES ('t-plan',1,1,10,1410,'cgi','t-plan',TRUE) RETURNING id"))!;
  const mk = async (uid: number, ageH: number) => (await queryOne<{ id: number }>(
    "INSERT INTO services (user_id, plan_id, hourly_price, status, datacenter, external_id, created_at, location, os, login_user, login_pass, panel_pass) VALUES ($1,$2,1410,'active','cgi','srv-x', now() - ($3||' hours')::interval,'x','x','root','p','p') RETURNING id", [uid, plan.id, String(ageH)]))!.id;
  const sid = await mk(777001, 5), poor = await mk(777002, 5);

  const created = new Date(Date.now() - 5 * 3600_000);
  // سرور قدیمی: اولین قرائت فقط مبنا
  let info = (await pollService(sid, 99999))!; // ensureRow
  assert.equal(info.baseGb, 512);
  await applyReading(sid, 40 * GB, "nova", created);
  info = (await pollService(sid, 99999))!;
  assert.equal(info.usedBytes, 0, "first reading on old server = baseline");
  await applyReading(sid, 41 * GB, "nova", created);
  await applyReading(sid, 43 * GB, "nova", created);
  info = (await pollService(sid, 99999))!;
  assert.equal(info.usedBytes, 3 * GB);
  console.log("✔ cumulative counter delta");
  await applyReading(sid, 0.5 * GB, "nova", created); // ریبوت: شمارنده صفر شد
  info = (await pollService(sid, 99999))!;
  assert.equal(info.usedBytes, 3.5 * GB);
  console.log("✔ counter reset detected (no loss)");

  await query("UPDATE traffic_usage SET period_start = now() - interval '31 days' WHERE service_id=$1", [sid]);
  await applyReading(sid, 1 * GB, "nova", created);
  info = (await pollService(sid, 99999))!;
  assert.ok(info.usedBytes <= 1 * GB && info.extraGb === 0);
  console.log("✔ new period resets usage");

  // خرید با کیف پول
  const r = await buyTraffic(777001, sid, 2); // ۱ ترا = ۳۷۰٬۰۰۰
  assert.ok(r.ok && r.amount === 370_000 && r.balance === 630_000 && r.info.extraGb === 1024 && r.info.quotaGb === 1536, JSON.stringify(r));
  console.log("✔ wallet purchase (1 TB = 370,000)");
  const bad = await buyTraffic(777002, poor, 1);
  assert.ok(!bad.ok && bad.lowBalance);
  assert.equal((await queryOne<{ balance: number }>("SELECT balance FROM users WHERE id=777002"))!.balance, 100);
  const other = await buyTraffic(777002, sid, 1); // سرور کاربر دیگر
  assert.ok(!other.ok);
  console.log("✔ insufficient balance / foreign service rejected, no debit");

  await query("DELETE FROM services WHERE id = ANY($1)", [[sid, poor]]);
  await query("DELETE FROM plans WHERE id=$1", [plan.id]);
  await query("DELETE FROM users WHERE id IN (777001,777002)");
  console.log("ALL OK");
  await pool.end();
}
main().catch(async (e) => { console.error(e); await pool.end(); process.exit(1); });
