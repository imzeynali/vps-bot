import { InlineKeyboard } from "grammy";
import { query } from "@/core";
import { getBot } from "@/bot";
import { esc } from "@/bot/helpers";
import { DEPTS, PRIORITIES, addReply, getTicket, setTicketStatus } from "@/lib/tickets";
import { HttpError, audit } from "@/web/auth";
import { adminApi, idParam, str } from "@/web/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = adminApi<{ action?: unknown; text?: unknown; dept?: unknown; priority?: unknown }>(async ({ adminId, params, body }) => {
  const t = await getTicket(idParam(params));
  if (!t) throw new HttpError(404, "تیکت پیدا نشد");
  const api = getBot().api;
  const view = new InlineKeyboard().text("👁 مشاهده تیکت", `tk:v:${t.id}`);
  const notify = (html: string) => api.sendMessage(t.user_id, html, { parse_mode: "HTML", reply_markup: view }).then(() => true, () => false);

  if (body.action === "reply") {
    const text = str(body.text, "متن پاسخ", 3000);
    if (!(await addReply(t.id, adminId, text))) throw new HttpError(409, "تیکت بسته است؛ اول آن را باز کنید");
    const sent = await notify(`📩 <b>پاسخ جدید به تیکت #${t.id}</b>\n📌 ${esc(t.subject)}\n\n${esc(text)}`);
    await audit(adminId, "ticket_reply", String(t.id));
    return { message: sent ? "پاسخ ارسال شد" : "پاسخ ثبت شد، ولی پیام تلگرام به کاربر نرسید" };
  }
  if (body.action === "close" || body.action === "reopen") {
    await setTicketStatus(t.id, body.action === "close" ? "closed" : "open");
    if (body.action === "close") await notify(`🔒 تیکت #${t.id} توسط پشتیبانی بسته شد.`);
    await audit(adminId, `ticket_${body.action}`, String(t.id));
    return {};
  }
  if (body.action === "meta" && DEPTS.includes(String(body.dept)) && PRIORITIES.includes(String(body.priority))) {
    await query("UPDATE tickets SET dept=$2, priority=$3 WHERE id=$1", [t.id, body.dept, body.priority]);
    return {};
  }
  throw new HttpError(400, "عملیات نامعتبر");
});
