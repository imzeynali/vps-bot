import { queryOne, withTx } from "@/core";
import { getBot } from "@/bot";
import { HttpError, audit } from "@/web/auth";
import { adminApi, idParam, int } from "@/web/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** افزایش/کاهش موجودی (مبلغ منفی = کاهش)؛ موجودی هرگز منفی نمی‌شود و در balance_adjustments ثبت می‌شود */
export const POST = adminApi<{ amount?: unknown; notify?: unknown }>(async ({ adminId, params, body }) => {
  const userId = idParam(params);
  const amount = int(body.amount, "مبلغ", -10_000_000_000, 10_000_000_000);
  if (amount === 0) throw new HttpError(400, "مبلغ نمی‌تواند صفر باشد");
  if (!(await queryOne("SELECT 1 FROM users WHERE id=$1", [userId]))) throw new HttpError(404, "کاربر پیدا نشد");
  const after = await withTx(async (c) => {
    const r = (await c.query<{ balance: number }>("UPDATE users SET balance = balance + $1 WHERE id=$2 AND balance + $1 >= 0 RETURNING balance", [amount, userId])).rows[0];
    if (!r) return null;
    await c.query("INSERT INTO balance_adjustments (admin_id, user_id, amount, balance_after) VALUES ($1,$2,$3,$4)", [adminId, userId, amount, r.balance]);
    return r.balance;
  });
  if (after === null) throw new HttpError(400, "موجودی کاربر برای این کاهش کافی نیست");
  await audit(adminId, "balance", String(userId), { amount, after });
  if (body.notify === true) {
    const n = Math.abs(amount).toLocaleString("en-US");
    await getBot().api.sendMessage(userId, amount > 0 ? `✅ مبلغ ${n} تومان به حساب شما اضافه شد.` : `ℹ️ مبلغ ${n} تومان از حساب شما کسر شد.`).catch(() => {});
  }
  return { balance: after };
});
