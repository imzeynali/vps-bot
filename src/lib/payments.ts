import type { PoolClient } from "pg";
import { query, withTx } from "@/core";
import { getSettings } from "@/core/settings";
import { tagLedger } from "./ledger";

/** تأیید/رد پرداخت (تراکنش دیتابیس) — مشترک بین ربات و پنل وب؛ ایدمپوتنت: دومین تأیید null برمی‌گرداند */
export interface ApprovedPayment { p: { id: number; user_id: number; amount: number }; ref: number | null; bonus: number }

export async function approvePaymentTx(pid: number): Promise<ApprovedPayment | null> {
  // قبل از تراکنش خوانده می‌شود: داخل تراکنش، گرفتن اتصال دوم از استخر باعث قفل‌شدن (deadlock) می‌شود
  const { refPercent } = await getSettings();
  return withTx((c) => applyApprovalTx(c, pid, refPercent));
}

/** هسته‌ی تأیید داخل یک تراکنش باز — پرداخت کریپتو هم از همین استفاده می‌کند */
export async function applyApprovalTx(c: PoolClient, pid: number, refPercent: number): Promise<ApprovedPayment | null> {
  const p = (
    await c.query<{ id: number; user_id: number; amount: number }>(
      "UPDATE payments SET status='approved', approved_at=now() WHERE id=$1 AND status='pending' RETURNING id, user_id, amount",
      [pid],
    )
  ).rows[0];
  if (!p) return null;
  await tagLedger(c, "deposit", p.id);
  await c.query("UPDATE users SET balance = balance + $1 WHERE id=$2", [p.amount, p.user_id]);
  const ref = (await c.query<{ referrer_id: number | null }>("SELECT referrer_id FROM users WHERE id=$1", [p.user_id])).rows[0]?.referrer_id ?? null;
  let bonus = 0;
  if (ref) {
    bonus = Math.floor((p.amount * refPercent) / 100);
    await tagLedger(c, "referral", p.id);
    await c.query("UPDATE users SET balance = balance + $1 WHERE id=$2", [bonus, ref]);
    await c.query("INSERT INTO referral_earnings (referrer_id, referred_id, amount) VALUES ($1,$2,$3)", [ref, p.user_id, bonus]);
  }
  return { p, ref, bonus };
}

export async function rejectPaymentTx(pid: number): Promise<{ user_id: number } | null> {
  const rows = await query<{ user_id: number }>("UPDATE payments SET status='rejected' WHERE id=$1 AND status='pending' RETURNING user_id", [pid]);
  return rows[0] ?? null;
}
