/**
 * کارت‌به‌کارت خودکار با حساب بلو.
 * به هر درخواست شارژ یک «مبلغ یکتا» داده می‌شود؛ واریزی با همان مبلغ در بازه‌ی مهلت،
 * از روی تراکنش‌های حساب (سرویس blu/bridge.js) پیدا و کیف پول خودکار شارژ می‌شود.
 */
import { randomInt } from "node:crypto";
import type { Api } from "grammy";
import { config } from "./config";
import { query, queryOne, withTx } from "./db";
import { applyApprovalTx, type ApprovedPayment } from "./payments";
import { getSettings } from "./settings";
import { invoiceNo, sendReceipt } from "./receipt";
import { codes, payerInfo, report, reportError, stamp } from "./adminGroup";

export const INVOICE_MINUTES = 30;
const fmt = (x: number) => Number(x).toLocaleString("en-US");

export interface Deposit { id: string; rial: number; at: number; type?: string }
export interface CardInvoice { id: number; userId: number; amount: number; payAmount: number; createdAt: Date; expiresAt: Date }

export async function bluCardReady(): Promise<boolean> {
  const S = await getSettings();
  return Boolean(config.blu.apiKey && S.bluCard.replace(/\D/g, "").length === 16);
}

const COLS = `id, user_id AS "userId", amount, pay_amount AS "payAmount", created_at AS "createdAt", expires_at AS "expiresAt"`;

export async function createCardInvoice(userId: number, amount: number): Promise<CardInvoice | { error: string }> {
  return withTx(async (c) => {
    // تخصیص مبلغ یکتا باید سریالی باشد
    await c.query("SELECT pg_advisory_xact_lock(hashtext('card_invoices'))");
    const open = (
      await c.query<CardInvoice>(
        `SELECT ${COLS} FROM card_invoices WHERE user_id=$1 AND status='waiting' AND expires_at > now() ORDER BY id DESC`,
        [userId],
      )
    ).rows;
    const same = open.find((i) => Number(i.amount) === amount);
    if (same) return same;
    if (open.length >= 3) return { error: "چند درخواست باز دارید؛ ابتدا یکی را واریز کنید یا منتظر پایان مهلت بمانید." };

    // مبلغ‌های ۲۴ ساعت اخیر دوباره داده نمی‌شوند تا واریز دیرهنگام به درخواست دیگری نخورد
    const used = new Set(
      (
        await c.query<{ p: number }>(
          "SELECT pay_amount AS p FROM card_invoices WHERE created_at > now() - interval '24 hours' AND pay_amount > $1::bigint AND pay_amount < $1::bigint + 1000",
          [amount],
        )
      ).rows.map((r) => Number(r.p)),
    );
    const free = Array.from({ length: 999 }, (_, i) => amount + i + 1).filter((x) => !used.has(x));
    if (!free.length) return { error: "فعلاً برای این مبلغ ظرفیت نیست؛ مبلغ دیگری وارد کنید." };
    const pay = free[randomInt(free.length)]!;
    return (
      await c.query<CardInvoice>(
        `INSERT INTO card_invoices (user_id, amount, pay_amount, expires_at)
         VALUES ($1,$2,$3, now() + make_interval(mins => $4)) RETURNING ${COLS}`,
        [userId, amount, pay, INVOICE_MINUTES],
      )
    ).rows[0]!;
  });
}

async function fetchDeposits(since: number): Promise<Deposit[]> {
  const res = await fetch(`${config.blu.apiUrl}/deposits?since=${since}`, {
    headers: { "x-api-key": config.blu.apiKey },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`blu bridge: HTTP ${res.status}`);
  const body = (await res.json()) as { deposits?: Deposit[] };
  if (!Array.isArray(body.deposits)) throw new Error("blu bridge: bad response");
  return body.deposits;
}

/** اتصال یک واریز بانکی به درخواست؛ هر تراکنش بانک و هر درخواست فقط یک بار */
async function settle(dep: Deposit, refPercent: number): Promise<(ApprovedPayment & { invoice: { id: number; createdAt: Date } }) | null> {
  if (dep.rial % 10 !== 0) return null;
  return withTx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('card_invoices'))");
    if ((await c.query("SELECT 1 FROM card_invoices WHERE bank_tx_id=$1", [dep.id])).rowCount) return null;
    const inv = (
      await c.query<{ id: number; user_id: number; pay_amount: number; created_at: Date }>(
        `SELECT id, user_id, pay_amount, created_at FROM card_invoices
          WHERE status='waiting' AND pay_amount=$1
            AND to_timestamp($2) BETWEEN created_at - interval '1 minute' AND expires_at
          ORDER BY id LIMIT 1 FOR UPDATE`,
        [dep.rial / 10, dep.at],
      )
    ).rows[0];
    if (!inv) return null;
    const pid = (
      await c.query<{ id: number }>("INSERT INTO payments (user_id, amount) VALUES ($1,$2) RETURNING id", [inv.user_id, inv.pay_amount])
    ).rows[0]!.id;
    await c.query("UPDATE card_invoices SET status='paid', bank_tx_id=$2, payment_id=$3, paid_at=now() WHERE id=$1", [inv.id, dep.id, pid]);
    const done = await applyApprovalTx(c, pid, refPercent);
    return done && { ...done, invoice: { id: inv.id, createdAt: inv.created_at } };
  });
}

let lastAlert = 0;

/** واریزها را می‌خواند و درخواست‌های باز را تسویه می‌کند؛ خروجی = تعداد شارژشده. خطای بانک throw می‌شود. */
export async function reconcileCards(api: Api): Promise<number> {
  // تا ۲ ساعت بعد از مهلت هم بررسی می‌شود (قطعی موقت بانک/سرور)؛ زمان خود واریز باید داخل مهلت باشد
  const row = await queryOne<{ since: number | null }>(
    `SELECT (floor(extract(epoch FROM min(created_at))) - 60)::bigint AS since FROM card_invoices
      WHERE status='waiting' AND expires_at > now() - interval '2 hours'`,
  );
  let credited = 0;
  if (row?.since && config.blu.apiKey) {
    let deposits: Deposit[];
    try {
      deposits = await fetchDeposits(Number(row.since));
    } catch (e) {
      if (Date.now() - lastAlert > 3_600_000) {
        lastAlert = Date.now();
        await reportError(api, "⚠️ اتصال به حساب بلو برقرار نیست؛ شارژ کارت‌به‌کارت انجام نمی‌شود. روی سرور: <code>vpsbot blu</code>").catch(() => {});
      }
      throw e;
    }
    const { refPercent } = await getSettings();
    for (const dep of deposits) {
      const out = await settle(dep, refPercent);
      if (!out) continue;
      credited++;
      await sendReceipt(api, out.p.user_id, {
        kind: "card", id: out.invoice.id, amount: out.p.amount, createdAt: out.invoice.createdAt,
        paid: { at: new Date(dep.at * 1000), code: codes.deposit(out.p.id) },
      }).catch((e) => console.error("card receipt failed", e));
      if (out.ref && out.bonus > 0) await api.sendMessage(out.ref, `🎉 مبلغ ${fmt(out.bonus)} تومان پورسانت زیرمجموعه به حساب شما اضافه شد.`).catch(() => {});
      void (async () =>
        report(api, "finance", `✅ <b>واریز کارت‌به‌کارت (خودکار)</b> — کد <code>${codes.deposit(out.p.id)}</code>\n🕒 ${stamp()}\n🧾 فاکتور: <code>${invoiceNo("card", out.invoice.id)}</code>\n💵 مبلغ: <b>${fmt(out.p.amount)}</b> تومان\n${await payerInfo(out.p.user_id)}` +
          (out.ref && out.bonus > 0 ? `\n🎁 پورسانت معرف <code>${out.ref}</code>: ${fmt(out.bonus)} تومان` : "")))().catch(() => {});
    }
  }
  await query("UPDATE card_invoices SET status='expired' WHERE status='waiting' AND expires_at <= now() - interval '2 hours'");
  return credited;
}

export async function cardInvoiceStatus(id: number, userId: number) {
  return queryOne<{ status: string; expired: boolean }>(
    "SELECT status, expires_at <= now() AS expired FROM card_invoices WHERE id=$1 AND user_id=$2",
    [id, userId],
  );
}
