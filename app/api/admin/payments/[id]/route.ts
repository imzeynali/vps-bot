import { getBot } from "@/bot";
import { getSettings } from "@/core";
import { codes, payerInfo, report, stamp } from "@/lib/adminGroup";
import { approvePaymentTx, rejectPaymentTx } from "@/lib/payments";
import { HttpError, audit } from "@/web/auth";
import { adminApi, idParam } from "@/web/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fmt = (x: number) => Number(x).toLocaleString("en-US");

/** تأیید/رد واریز — همان منطق دکمه‌های ربات (ایدمپوتنت؛ پیام به کاربر/معرف و گزارش گروه مدیریتی) */
export const POST = adminApi<{ action?: unknown }>(async ({ adminId, params, body }) => {
  const pid = idParam(params);
  const api = getBot().api;
  if (body.action === "approve") {
    const out = await approvePaymentTx(pid);
    if (!out) throw new HttpError(409, "قبلاً بررسی شده");
    void (async () =>
      report(api, "finance", `✅ <b>واریز تأیید شد (پنل وب)</b> — کد <code>${codes.deposit(out.p.id)}</code>\n🕒 ${stamp()}\n💵 مبلغ: <b>${fmt(out.p.amount)}</b> تومان\n${await payerInfo(out.p.user_id)}\n👮 تأییدکننده: <code>${adminId}</code>` +
        (out.ref && out.bonus > 0 ? `\n🎁 پورسانت معرف <code>${out.ref}</code>: ${fmt(out.bonus)} تومان` : "")))().catch(() => {});
    await api.sendMessage(out.p.user_id, `✅ حساب شما به مبلغ ${fmt(out.p.amount)} تومان شارژ شد.`).catch(() => {});
    if (out.ref && out.bonus > 0) await api.sendMessage(out.ref, `🎉 مبلغ ${fmt(out.bonus)} تومان پورسانت زیرمجموعه به حساب شما اضافه شد.`).catch(() => {});
    await audit(adminId, "payment_approve", String(pid), { amount: out.p.amount });
    return {};
  }
  if (body.action === "reject") {
    const rej = await rejectPaymentTx(pid);
    if (!rej) throw new HttpError(409, "قبلاً بررسی شده");
    void (async () => report(api, "finance", `❌ <b>واریز رد شد (پنل وب)</b> — کد <code>${codes.deposit(pid)}</code>\n🕒 ${stamp()}\n${await payerInfo(rej.user_id)}\n👮 ردکننده: <code>${adminId}</code>`))().catch(() => {});
    await api.sendMessage(rej.user_id, `❌ پرداخت #${pid} تأیید نشد. با پشتیبانی تماس بگیرید: ${(await getSettings()).support}`).catch(() => {});
    await audit(adminId, "payment_reject", String(pid));
    return {};
  }
  throw new HttpError(400, "عملیات نامعتبر");
});
