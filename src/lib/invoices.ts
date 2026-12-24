import { query, queryOne } from "./db";
import type { LedgerKind } from "./ledger";

/** صورت‌حساب‌های کیف پول از روی balance_ledger. کسرهای ساعتیِ هر سرور در هر روز (به وقت تهران) یک ردیف می‌شوند. */
export const INVOICE_DAYS = [30, 90, 365] as const;
export const INVOICE_PAGE = 8;

export interface InvoiceRow {
  kind: LedgerKind;
  ref_id: number | null;
  label: string | null; // نام سرور
  n: number; // تعداد کسرهای تجمیع‌شده
  amount: number;
  at: Date;
}

const GROUPED = `
  SELECT kind, ref_id, count(*)::int AS n, sum(amount)::bigint AS amount, max(created_at) AS at, max(id) AS last_id
    FROM balance_ledger
   WHERE user_id = $1 AND created_at >= now() - make_interval(days => $2::int)
   GROUP BY kind, ref_id,
            CASE WHEN kind IN ('hourly','traffic') THEN (created_at AT TIME ZONE 'Asia/Tehran')::date::text ELSE id::text END`;

export async function invoicePage(userId: number, days: number, page: number) {
  const sum = (await queryOne<{ total: number; income: number; spent: number }>(
    `SELECT count(*)::int AS total,
            COALESCE(sum(amount) FILTER (WHERE amount > 0), 0)::bigint AS income,
            COALESCE(-sum(amount) FILTER (WHERE amount < 0), 0)::bigint AS spent
       FROM (${GROUPED}) g`,
    [userId, days],
  ))!;
  const pages = Math.max(1, Math.ceil(sum.total / INVOICE_PAGE));
  const current = Math.min(Math.max(page, 0), pages - 1);
  const rows = await query<InvoiceRow>(
    `SELECT g.kind, g.ref_id, g.n, g.amount, g.at, s.dc_meta->>'label' AS label
       FROM (${GROUPED}) g
       LEFT JOIN services s ON s.id = g.ref_id AND s.user_id = $1 AND g.kind NOT IN ('deposit','referral')
      ORDER BY g.at DESC, g.last_id DESC
      LIMIT $3 OFFSET $4`,
    [userId, days, INVOICE_PAGE, current * INVOICE_PAGE],
  );
  return { rows, pages, page: current, total: sum.total, income: sum.income, spent: sum.spent };
}
