import { Bot } from "grammy";
import type { BotContext } from "./context";
import { config } from "@/lib/config";
import { query, queryOne } from "@/lib/db";
import { withStateCache } from "@/core/state";
import { retryOnFlood, singleFlight } from "./load";
import { esc, reportError, stamp } from "@/lib/adminGroup";
import { registerStart } from "./handlers/start";
import { registerBuy } from "./handlers/buy";
import { registerIdentity } from "./handlers/identity";
import { registerPremiumEmoji } from "./premiumEmoji";
import { installPremiumButtons, registerPremiumButtonsAdmin } from "./premiumButtons";
import { registerBuyCgi } from "./handlers/buyCgi";
import { registerBuyUpcloud } from "./handlers/buyUpcloud";
import { registerBuyXzone } from "./handlers/buyXzone";
import { registerBuyIran } from "./handlers/buyIran";
import { registerServices } from "./handlers/services";
import { registerWallet } from "./handlers/wallet";
import { registerInvoices } from "./handlers/invoices";
import { registerAdmin } from "./handlers/admin";
import { registerAdminVirt } from "./handlers/adminVirt";
import { registerAdminCatalog } from "./handlers/adminCatalog";
import { registerAdminPanel } from "./handlers/adminPanel";
import { registerAdminMiniApp } from "./adminMiniApp";
import { registerCgiTraffic } from "./handlers/cgiTraffic";
import { registerAdminGroup } from "./handlers/adminGroup";
import { registerAdminDatacenters } from "./handlers/adminDatacenters";
import { registerAdminApi } from "./handlers/adminApi";
import { registerAdminBandwidth } from "./handlers/adminBandwidth";
import { registerUserReport } from "./handlers/userReport";

const g = globalThis as unknown as { __bot?: Bot<BotContext> };

function createBot(): Bot<BotContext> {
  if (!config.botToken) throw new Error("BOT_TOKEN تنظیم نشده است");
  const bot = new Bot<BotContext>(config.botToken);
  bot.api.config.use(retryOnFlood); // خطای 429 تلگرام (زیر بار/پیام همگانی) دوباره تلاش می‌شود

  // ثبت/به‌روزرسانی کاربر در هر آپدیت
  bot.use(async (ctx, next) => {
    if (ctx.from) {
      // اول فقط خواندن: نوشتن در هر آپدیت کند است و پشت قفل ردیف کاربر (صورتحساب) معطل می‌ماند
      const username = ctx.from.username ?? null;
      const known = await queryOne<{ username: string | null }>("SELECT username FROM users WHERE id=$1", [ctx.from.id]);
      ctx.isNewUser = false;
      if (!known) {
        const row = await queryOne<{ inserted: boolean }>(
          `INSERT INTO users (id, username) VALUES ($1,$2)
           ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username
           RETURNING (xmax = 0) AS inserted`,
          [ctx.from.id, username],
        );
        ctx.isNewUser = row?.inserted ?? false;
      } else if (known.username !== username) {
        await query("UPDATE users SET username=$2 WHERE id=$1", [ctx.from.id, username]);
      }
    }
    await withStateCache(next);
  });
  bot.use(singleFlight); // دوبار کلیک روی خرید/حذف/ریبیلد دو بار اجرا نشود

  registerAdminMiniApp(bot); // دکمه‌ی منوی مینی‌اپ برای ادمین‌ها
  installPremiumButtons(bot); // ایموجی پرمیوم روی همه‌ی دکمه‌های inline (مبدل API)
  registerStart(bot);
  registerIdentity(bot); // احراز هویت خرید سرور ایران (باید قبل از هندلرهای خرید باشد)
  registerPremiumEmoji(bot);
  registerPremiumButtonsAdmin(bot); // /emojibtn /emojimap /emojivar (پک دکمه‌ها)
  // ↑ پایین‌تر: شناسه‌ی ایموجی پرمیوم پرچم ایران (/setemoji /emoji) در registerPremiumEmoji
  registerAdminApi(bot); // مدیریت API دیتاسنترها (ورودی متنی کلیدها؛ باید قبل از هندلرهای عمومی message:text باشد)
  registerAdmin(bot);
  registerAdminVirt(bot); // قبل از registerAdminPanel (فالبک adm:*)
  registerAdminCatalog(bot); // پلن/لوکیشن/OS/تنظیمات از داخل پنل ادمین
  registerAdminBandwidth(bot); // قیمت پهنای باند CGI (/bw /setbw)
  registerAdminDatacenters(bot); // مدیریت دیتاسنترها (قبل از فالبک adm:*)
  registerAdminGroup(bot); // گروه مدیریتی (قبل از فالبک adm:*)
  registerUserReport(bot); // گزارش کاربران ← تاپیک پیگیری
  registerAdminPanel(bot); // باید قبل از registerWallet باشد (پیام همگانی)
  registerBuyCgi(bot); // جریان اختصاصی CGI (باید قبل از buy باشد تا dc:cgi را بگیرد)
  registerBuyUpcloud(bot); // جریان اختصاصی UpCloud (dc:upcloud)
  registerBuyXzone(bot); // جریان اختصاصی X-ZoneServers (dc:xzone)
  registerBuyIran(bot); // Pishgaman / Respina / Fanava (dc:pishgaman, dc:respina, dc:fanava)
  registerBuy(bot);
  registerCgiTraffic(bot);
  registerServices(bot);
  registerInvoices(bot); // «کیف پول من» و صورت‌حساب‌ها
  registerWallet(bot); // شامل message:text و message:photo؛ آخر ثبت شود

  bot.catch((err) => {
    console.error("bot error:", err.error);
    const m = err.error instanceof Error ? err.error.message : String(err.error);
    void reportError(bot.api, `🚨 <b>خطای ربات</b>\n🕒 ${stamp()}\n<code>${esc(m).slice(0, 600)}</code>`);
  });
  return bot;
}

export function getBot(): Bot<BotContext> {
  return (g.__bot ??= createBot());
}
