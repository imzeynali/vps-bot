import { InlineKeyboard } from "grammy";
import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { config } from "@/lib/config";
import { query, queryOne } from "@/lib/db";
import { getState, setState } from "@/lib/state";
import { getGroup, payerInfo, report, stamp } from "@/lib/adminGroup";
import { addReply, createTicket, getTicket, setTicketStatus, ticketMessages, type Ticket } from "@/lib/tickets";
import { uid } from "../helpers";
import { btn, editRichAt, esc, showRich, splitButtons, type Block } from "../rich";

const MAX_BODY = 3000;
const MAX_PHOTOS = 10;
const SIGNATURE = process.env.TICKET_SIGNATURE ?? "با تشکر، تیم پشتیبانی";
const STATUS = { open: "🟢 باز", answered: "🔵 پاسخ داده‌شده", closed: "🔒 بسته" };

interface Draft { subject: string; body: string; photos: string[]; ticketId?: number; msgId?: number }

const date = (d: Date) =>
  new Intl.DateTimeFormat("fa-IR-u-nu-latn", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d).replace(/[,،]/, "");
const br = (s: string) => esc(s).replace(/\n/g, "<br>");
const cancelKb = (text = "⬅️ انصراف") => new InlineKeyboard().text(text, "tk:x");

async function homeScreen(ctx: BotContext) {
  const rows = await query<Ticket>("SELECT * FROM tickets WHERE user_id=$1 ORDER BY (status='closed'), updated_at DESC LIMIT 10", [uid(ctx)]);
  const kb = new InlineKeyboard().text("➕ تیکت جدید", "tk:new").primary().row();
  for (const t of rows) kb.text(`#${t.id} | ${t.subject.slice(0, 30)} | ${STATUS[t.status]}`, `tk:v:${t.id}`).row();
  kb.text("⬅️ بازگشت به منوی اصلی", "home");
  await showRich(ctx, [
    { t: "h", text: "🎫 پشتیبانی و تیکت‌ها" },
    { t: "p", html: "برای ثبت مشکل، سؤالات فنی یا پیگیری سرویس‌ها، تیکت جدید ایجاد کنید." },
  ], { kb });
}

async function viewScreen(t: Ticket) {
  const last = (await ticketMessages(t.id)).at(-1)!;
  const blocks: Block[] = [
    { t: "h", text: `🎫 تیکت #${t.id} — ${t.subject}` },
    { t: "table", kv: true, rows: [["📌 وضعیت", STATUS[t.status]], ["🗓 ثبت", date(t.created_at)]] },
    { t: "h", size: 4, text: `🟢 آخرین پیام (${last.admin_id ? "👨‍💻 پشتیبانی" : "👤 شما"} · ${date(last.created_at)}):` },
    { t: "p", html: br(last.body.slice(0, 1500) || "—") + (last.photos.length ? `<br>📎 ${last.photos.length} عکس` : "") },
    { t: "p", html: `<i>❞ ${esc(SIGNATURE)}</i>` },
  ];
  const kb = new InlineKeyboard();
  if (t.status !== "closed") kb.text("💬 ارسال پاسخ", `tk:r:${t.id}`).primary().row().text("🔒 بستن تیکت", `tk:c:${t.id}`).row();
  kb.text("⬅️ لیست تیکت‌ها", "support");
  return { blocks, kb };
}

function draftScreen(d: Draft) {
  const filled = d.body || d.photos.length;
  const blocks: Block[] = [
    { t: "h", text: d.ticketId ? `💬 پاسخ به تیکت #${d.ticketId}` : `🎫 پیش‌نویس تیکت: ${d.subject}` },
    { t: "p", html: filled
      ? (d.body ? `📝 متن پیام:<br>${br(d.body)}` : "") + (d.photos.length ? `${d.body ? "<br>" : ""}📎 عکس‌های ضمیمه: ${d.photos.length}` : "")
      : "✍️ لطفاً متن پیام یا عکس‌های ضمیمه خود را ارسال کنید:" },
    { t: "p", html: "💡 شما می‌توانید پیام متنی یا عکس‌های بیشتری بفرستید، سپس دکمه ارسال را بزنید." },
  ];
  const kb = new InlineKeyboard();
  if (filled) kb.text(d.ticketId ? "✅ تأیید و ارسال پاسخ" : "✅ تأیید نهایی و ثبت تیکت", "tk:ok").primary().row().text("✏️ پاک کردن متن", "tk:clr").row();
  kb.text("❌ انصراف", "tk:x");
  return { blocks, kb };
}

async function notifyAdmins(ctx: BotContext, ticketId: number, isNew: boolean, d: Draft) {
  const head = `🎫 <b>${isNew ? "تیکت جدید" : "پاسخ کاربر"}</b> — #${ticketId}\n📌 ${esc(d.subject)}\n🕒 ${stamp()}\n${await payerInfo(uid(ctx))}\n\n${esc(d.body.slice(0, 1000))}${d.photos.length ? `\n📎 ${d.photos.length} عکس (در پنل مدیریت)` : ""}`;
  if ((await getGroup()).topics.followup && (await report(ctx.api, "followup", head))) return;
  for (const a of config.admins) await ctx.api.sendMessage(a, head, { parse_mode: "HTML" }).catch(() => {});
}

export function registerTickets(bot: Bot<BotContext>) {
  bot.callbackQuery("support", async (ctx) => {
    await setState(uid(ctx), null);
    await homeScreen(ctx);
  });

  bot.callbackQuery("tk:new", async (ctx) => {
    await setState(uid(ctx), "tk_subject", { msgId: ctx.callbackQuery.message?.message_id });
    await showRich(ctx, [{ t: "p", html: "📝 لطفاً موضوع تیکت را ارسال کنید:" }], { kb: cancelKb(), native: true });
  });

  bot.callbackQuery("tk:x", async (ctx) => {
    await setState(uid(ctx), null);
    await homeScreen(ctx);
  });

  bot.callbackQuery(/^tk:(v|r|c):(\d{1,9})$/, async (ctx) => {
    const [, action, id] = ctx.match as RegExpMatchArray;
    let t = await getTicket(Number(id));
    if (!t || t.user_id !== uid(ctx)) return void ctx.answerCallbackQuery({ text: "تیکت پیدا نشد", show_alert: true });
    await setState(uid(ctx), null);
    if (action === "r" && t.status !== "closed") {
      const d: Draft = { subject: t.subject, body: "", photos: [], ticketId: t.id, msgId: ctx.callbackQuery.message?.message_id };
      await setState(uid(ctx), "tk_draft", { ...d });
      const s = draftScreen(d);
      return showRich(ctx, s.blocks, { kb: s.kb, native: true });
    }
    if (action === "c") {
      await setTicketStatus(t.id, "closed");
      t = (await getTicket(t.id))!;
    }
    const s = await viewScreen(t);
    await showRich(ctx, s.blocks, { kb: s.kb, native: true });
  });

  bot.callbackQuery("tk:clr", async (ctx) => {
    const st = await getState(uid(ctx));
    if (st.state !== "tk_draft") return void ctx.answerCallbackQuery({ text: "پیش‌نویسی وجود ندارد" });
    const d = { ...(st.data as unknown as Draft), body: "" };
    await setState(uid(ctx), "tk_draft", { ...d });
    const s = draftScreen(d);
    await showRich(ctx, s.blocks, { kb: s.kb, native: true });
  });

  bot.callbackQuery("tk:ok", async (ctx) => {
    // برداشتن اتمیک پیش‌نویس: دو بار کلیک، دو تیکت نمی‌سازد
    const row = await queryOne<{ d: Draft }>(
      `WITH old AS (SELECT id, state_data FROM users WHERE id=$1 AND state='tk_draft' FOR UPDATE)
       UPDATE users u SET state=NULL, state_data=NULL FROM old WHERE u.id=old.id RETURNING old.state_data AS d`,
      [uid(ctx)],
    );
    const d = row?.d;
    if (!d || (!d.body && !d.photos.length)) return void ctx.answerCallbackQuery({ text: "پیش‌نویس خالی یا قبلاً ارسال شده است" });
    let id = d.ticketId;
    if (!id) id = await createTicket(uid(ctx), d.subject, d.body, d.photos);
    else if (!(await addReply(id, null, d.body, d.photos))) return void ctx.answerCallbackQuery({ text: "این تیکت بسته شده است", show_alert: true });
    await ctx.answerCallbackQuery({ text: d.ticketId ? "پاسخ شما ثبت شد!" : "تیکت با موفقیت ثبت شد!", show_alert: true });
    const s = await viewScreen((await getTicket(id))!);
    const sp = splitButtons(s.blocks, s.kb);
    const msg = ctx.callbackQuery.message;
    if (msg) await editRichAt(ctx, msg.chat.id, msg.message_id, sp.body, sp.kb);
    await notifyAdmins(ctx, id, !d.ticketId, d);
  });

  bot.on("message", async (ctx, next) => {
    if (ctx.chat.type !== "private" || ctx.message.text?.startsWith("/")) return next();
    const st = await getState(uid(ctx));
    if (st.state !== "tk_subject" && st.state !== "tk_draft") return next();
    const text = (ctx.message.text ?? ctx.message.caption ?? "").trim();
    const photo = ctx.message.photo?.at(-1)?.file_id;

    if (st.state === "tk_subject") {
      if (!ctx.message.text || !text) return void ctx.reply("❌ موضوع تیکت را به‌صورت متن بفرستید.", { reply_markup: cancelKb() });
      const d: Draft = { subject: text.replace(/\s+/g, " ").slice(0, 80), body: "", photos: [] };
      const s = draftScreen(d);
      await ctx.deleteMessage().catch(() => {});
      d.msgId = await showRich(ctx, s.blocks, { kb: s.kb, native: true });
      await setState(uid(ctx), "tk_draft", { ...d });
      return;
    }

    if (!text && !photo) return void ctx.reply("❌ فقط متن یا عکس بفرستید.");
    // افزودن اتمیک: عکس‌های آلبوم هم‌زمان می‌رسند و نباید همدیگر را پاک کنند
    const row = await queryOne<{ d: Draft }>(
      `UPDATE users SET state_data = state_data || jsonb_build_object(
         'body',   left(concat_ws(E'\\n', NULLIF(state_data->>'body',''), NULLIF($2::text,'')), ${MAX_BODY}),
         'photos', CASE WHEN $3::text IS NULL OR jsonb_array_length(state_data->'photos') >= ${MAX_PHOTOS}
                        THEN state_data->'photos' ELSE state_data->'photos' || to_jsonb($3::text) END)
       WHERE id=$1 AND state='tk_draft' RETURNING state_data AS d`,
      [uid(ctx), text, photo ?? null],
    );
    if (!row) return next();
    await ctx.deleteMessage().catch(() => {});
    const s = draftScreen(row.d);
    const sp = splitButtons(s.blocks, s.kb);
    if (row.d.msgId) await editRichAt(ctx, ctx.chat.id, row.d.msgId, sp.body, sp.kb);
  });
}
