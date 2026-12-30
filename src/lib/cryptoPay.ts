import type { Api } from "grammy";
import { codes, payerInfo, report, stamp } from "./adminGroup";
import { config } from "./config";
import { query, queryOne, withTx } from "./db";
import { applyApprovalTx } from "./payments";
import { invoiceNo, sendReceipt } from "./receipt";
import { getSettings } from "./settings";
import { INVOICE_SECONDS, createInvoice, getInvoice, payUrl, zypherConfigured, zypherTestMode } from "./zypher";

const fmt = (n: number) => n.toLocaleString("en-US");

/** در حالت آزمایشی هر کسی می‌تواند فاکتور را «پرداخت‌شده» کند؛ پس فقط ادمین‌ها اجازه دارند */
export async function cryptoAvailable(userId: number): Promise<boolean> {
  if (!zypherConfigured() || (await getSettings()).usdtRate <= 0) return false;
  return !zypherTestMode() || config.admins.includes(userId);
}

export async function createCryptoTopup(userId: number, amount: number): Promise<{ id: number; url: string; usd: string; createdAt: Date; expiresAt: Date } | { error: string }> {
  if (!(await cryptoAvailable(userId))) return { error: "پرداخت کریپتو فعلاً غیرفعال است." };
  const recent = await queryOne<{ n: number }>(
    "SELECT count(*)::int AS n FROM zypher_invoices WHERE user_id=$1 AND created_at > now() - interval '10 minutes'",
    [userId],
  );
  if ((recent?.n ?? 0) >= 5) return { error: "تعداد درخواست‌ها زیاد است؛ چند دقیقه دیگر دوباره امتحان کنید." };

  const { usdtRate } = await getSettings();
  const usd = (Math.ceil((amount * 100) / usdtRate) / 100).toFixed(2);
  const row = (await queryOne<{ id: number; created_at: Date }>(
    "INSERT INTO zypher_invoices (user_id, amount, fiat_usd) VALUES ($1,$2,$3) RETURNING id, created_at",
    [userId, amount, usd],
  ))!;
  try {
    const inv = await createInvoice({ fiatAmount: usd, orderId: `tp-${row.id}` });
    const url = payUrl(inv.paymentUrl);
    await query("UPDATE zypher_invoices SET invoice_id=$1 WHERE id=$2", [inv.id, row.id]);
    return { id: row.id, url, usd, createdAt: row.created_at, expiresAt: new Date(row.created_at.getTime() + INVOICE_SECONDS * 1000) };
  } catch (e) {
    console.error("zypher create invoice failed", e);
    await query("UPDATE zypher_invoices SET status='failed' WHERE id=$1", [row.id]);
    return { error: "ساخت فاکتور ناموفق بود. کمی بعد دوباره امتحان کنید." };
  }
}

export type SettleResult = "credited" | "already" | "waiting" | "underpaid" | "expired" | "unknown";

/**
 * وضعیت فاکتور را از خود API می‌پرسد (به محتوای وبهوک اعتماد نمی‌کند) و در صورت پرداخت، کیف پول را یک‌بار شارژ می‌کند.
 * مشترک بین وبهوک، دکمه‌ی «بررسی پرداخت» و cron.
 */
export async function settleInvoice(api: Api, invoiceId: string): Promise<SettleResult> {
  const row = await queryOne<{ id: number; user_id: number; amount: number; fiat_usd: string; status: string; created_at: Date }>(
    "SELECT id, user_id, amount, fiat_usd, status, created_at FROM zypher_invoices WHERE invoice_id=$1",
    [invoiceId],
  );
  if (!row) return "unknown";
  if (row.status === "paid") return "already";

  const inv = await getInvoice(invoiceId);
  await query("UPDATE zypher_invoices SET checked_at=now() WHERE id=$1", [row.id]);
  if (inv.status === "EXPIRED") {
    await query("UPDATE zypher_invoices SET status='expired' WHERE id=$1 AND status='pending'", [row.id]);
    return "expired";
  }
  if (inv.status === "UNDERPAID") return "underpaid";
  if (inv.status !== "PAID" && inv.status !== "OVERPAID") return "waiting";
  if (inv.orderId !== `tp-${row.id}` || inv.fiatCurrency !== "USD" || Number(inv.fiatAmount) !== Number(row.fiat_usd)) {
    throw new Error(`Zypher invoice ${invoiceId} does not match order tp-${row.id}`);
  }

  const { refPercent } = await getSettings();
  const out = await withTx(async (c) => {
    // قفل ردیف: وبهوک تکراری یا دکمه‌ی هم‌زمان دوباره شارژ نمی‌کند
    const cur = (await c.query<{ status: string }>("SELECT status FROM zypher_invoices WHERE id=$1 FOR UPDATE", [row.id])).rows[0];
    if (!cur || cur.status === "paid") return null;
    const pid = (await c.query<{ id: number }>("INSERT INTO payments (user_id, amount) VALUES ($1,$2) RETURNING id", [row.user_id, row.amount])).rows[0]!.id;
    const done = await applyApprovalTx(c, pid, refPercent);
    await c.query("UPDATE zypher_invoices SET status='paid', payment_id=$1 WHERE id=$2", [pid, row.id]);
    return done;
  });
  if (!out) return "already";

  // ساعت پرداخت = لحظه‌ی تأیید (API زمان تراکنش نمی‌دهد)
  await sendReceipt(api, out.p.user_id, {
    kind: "crypto", id: row.id, amount: out.p.amount, usd: row.fiat_usd, createdAt: row.created_at,
    paid: { at: new Date(), code: codes.deposit(out.p.id) },
  }).catch((e) => console.error("crypto receipt failed", e));
  if (out.ref && out.bonus > 0) {
    await api.sendMessage(out.ref, `🎉 مبلغ ${fmt(out.bonus)} تومان پورسانت زیرمجموعه به حساب شما اضافه شد.`).catch(() => {});
  }
  void (async () =>
    report(
      api,
      "finance",
      `🪙 <b>واریز کریپتو (Zypher)</b> — کد <code>${codes.deposit(out.p.id)}</code>\n🕒 ${stamp()}\n` +
        `💵 مبلغ: <b>${fmt(out.p.amount)}</b> تومان (${row.fiat_usd} USD)\n${await payerInfo(out.p.user_id)}\n` +
        `🧾 فاکتور: <code>${invoiceNo("crypto", row.id)}</code>\n🔗 Zypher: <code>${invoiceId}</code>`,
    ))().catch(() => {});
  return "credited";
}

/** پشتیبان وبهوک (از cron): فاکتورهای باز را بررسی می‌کند؛ محدود، به‌خاطر سقف درخواست Zypher */
export async function reconcileCrypto(api: Api): Promise<number> {
  if (!zypherConfigured()) return 0;
  const rows = await query<{ invoice_id: string }>(
    `SELECT invoice_id FROM zypher_invoices
      WHERE status='pending' AND invoice_id IS NOT NULL AND created_at > now() - interval '7 days'
      ORDER BY checked_at NULLS FIRST LIMIT 10`,
  );
  const until = Date.now() + 15_000;
  let credited = 0;
  for (const r of rows) {
    if (Date.now() > until) break;
    try {
      if ((await settleInvoice(api, r.invoice_id)) === "credited") credited++;
    } catch (e) {
      console.error("zypher reconcile failed", r.invoice_id, e);
      await query("UPDATE zypher_invoices SET checked_at=now() WHERE invoice_id=$1", [r.invoice_id]);
    }
    await new Promise((res) => setTimeout(res, 400));
  }
  return credited;
}
