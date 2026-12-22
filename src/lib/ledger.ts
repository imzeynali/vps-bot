import type { PoolClient } from "pg";

/**
 * دفتر تراکنش‌های کیف پول (balance_ledger). هر تغییر users.balance را تریگر دیتابیس (schema.sql) خودکار ثبت می‌کند؛
 * نوع و شناسه‌ی مرجع (شماره‌ی سرویس/پرداخت) را کدِ همان تراکنش قبل از UPDATE با tagLedger مشخص می‌کند.
 * بدون برچسب = «adjust» (تنظیم دستی موجودی توسط مدیریت).
 */
export type LedgerKind = "deposit" | "referral" | "purchase" | "hourly" | "monthly" | "traffic" | "refund" | "adjust";

/** نوع تراکنش بعدیِ موجودی را (فقط تا پایان همین تراکنش دیتابیس) تعیین می‌کند؛ باید قبل از UPDATE users SET balance صدا زده شود */
export async function tagLedger(c: PoolClient, kind: LedgerKind, refId: number | null = null): Promise<void> {
  await c.query("SELECT set_config('app.l_kind', $1, true), set_config('app.l_ref', $2, true)", [kind, refId === null ? "" : String(refId)]);
}
