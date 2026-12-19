import { InlineKeyboard } from "grammy";
import type { Bot } from "grammy";
import type { BotContext } from "./context";
import { config } from "@/core";

/**
 * پنل مدیریت به‌صورت مینی‌اپ تلگرام: دکمه‌ی web_app فقط برای ADMIN_IDS ساخته می‌شود و سرور هم هر ورود را
 * با امضای initData (توکن ربات) و شناسه‌ی عددی ادمین می‌سنجد (src/web/telegram.ts).
 * مینی‌اپ فقط روی HTTPS کار می‌کند؛ اگر APP_URL https نباشد null برمی‌گردد و ربات به پنل متنی قدیمی برمی‌گردد.
 */
export function panelUrl(): string | null {
  const base = (process.env.APP_URL ?? "").trim().replace(/\/+$/, "");
  return base.startsWith("https://") ? `${base}/admin` : null;
}

/** دکمه‌ی مینی‌اپ را (اگر ممکن باشد) به کیبورد اضافه می‌کند */
export function withPanelApp(kb: InlineKeyboard, text = "🛠 پنل مدیریت"): InlineKeyboard {
  const url = panelUrl();
  return url ? kb.webApp(text, url) : kb.text(text, "admin");
}

/** دکمه‌ی منوی کنار کادر پیام در چت خصوصی هر ادمین → مینی‌اپ (یک‌بار در هر اجرا برای هر ادمین) */
export function registerAdminMiniApp(bot: Bot<BotContext>) {
  const done = new Set<number>();
  bot.use(async (ctx, next) => {
    const id = ctx.from?.id;
    const url = panelUrl();
    if (id && url && ctx.chat?.type === "private" && config.admins.includes(id) && !done.has(id)) {
      done.add(id);
      bot.api
        .setChatMenuButton({ chat_id: id, menu_button: { type: "web_app", text: "مدیریت", web_app: { url } } })
        .catch(() => done.delete(id));
    }
    await next();
  });
}
