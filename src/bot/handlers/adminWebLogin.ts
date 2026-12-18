import { InlineKeyboard } from "grammy";
import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { config, query, queryOne } from "@/core";
import { esc, uid } from "../helpers";

/**
 * تأیید ورود به پنل وب از داخل تلگرام: /start wl_<id>
 * فقط شناسه‌ی عددی موجود در ADMIN_IDS می‌تواند تأیید کند؛ برای دیگران پاسخ عمومی «نامعتبر» است.
 */
const ID_RE = /^[a-f0-9]{32}$/;
const isAdmin = (ctx: BotContext) => config.admins.includes(uid(ctx));

export function registerAdminWebLogin(bot: Bot<BotContext>) {
  bot.command("start", async (ctx, next) => {
    const arg = typeof ctx.match === "string" ? ctx.match : "";
    if (!arg.startsWith("wl_")) return next();
    if (ctx.chat?.type !== "private" || !isAdmin(ctx)) return void ctx.reply("❌ این لینک معتبر نیست.");
    const id = arg.slice(3);
    const r = ID_RE.test(id)
      ? await queryOne<{ ip: string | null; ua: string | null; created_at: Date }>(
          "SELECT ip, ua, created_at FROM admin_login_requests WHERE id=$1 AND status='pending' AND expires_at > now()",
          [id],
        )
      : null;
    if (!r) return void ctx.reply("⌛️ این درخواست ورود منقضی شده یا قبلاً استفاده شده است. از صفحه‌ی ورود پنل دوباره شروع کنید.");
    const kb = new InlineKeyboard().text("✅ تأیید ورود", `wlok:${id}`).text("❌ رد", `wlno:${id}`);
    await ctx.reply(
      `🔐 <b>درخواست ورود به پنل مدیریت وب</b>\n\n🌐 IP: <code>${esc(r.ip ?? "?")}</code>\n💻 مرورگر: <code>${esc((r.ua ?? "?").slice(0, 120))}</code>\n\n` +
        `اگر خودتان این ورود را شروع کرده‌اید «تأیید» را بزنید؛ در غیر این صورت «رد» کنید.`,
      { parse_mode: "HTML", reply_markup: kb },
    );
  });

  bot.callbackQuery(/^wl(ok|no):([a-f0-9]{32})$/, async (ctx) => {
    if (!isAdmin(ctx)) return void ctx.answerCallbackQuery({ text: "دسترسی ندارید", show_alert: true });
    const ok = ctx.match[1] === "ok";
    const rows = await query(
      "UPDATE admin_login_requests SET status=$3, admin_id=$2 WHERE id=$1 AND status='pending' AND expires_at > now() RETURNING id",
      [ctx.match[2], uid(ctx), ok ? "approved" : "denied"],
    );
    await ctx.answerCallbackQuery();
    const text = rows.length === 0 ? "⌛️ درخواست منقضی شده یا قبلاً بررسی شده است." : ok ? "✅ ورود تأیید شد؛ به مرورگر برگردید." : "❌ درخواست ورود رد شد.";
    await ctx.editMessageText(text).catch(() => {});
  });
}
