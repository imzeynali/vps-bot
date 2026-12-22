import { InlineKeyboard } from "grammy";
import { config } from "@/lib/config";
import { withPanelApp } from "./adminMiniApp";

/**
 * منوی اصلی (چیدمان راست‌به‌چپ: اولین دکمه‌ی هر ردیف سمت راست است):
 *   [سرویس‌های من | خرید سرور جدید]
 *   [حساب کاربری | کیف پول من]
 *   [تیکت پشتیبانی]
 *   [قوانین]
 * «شارژ حساب» و «درآمدزایی» از صفحه‌ی «حساب کاربری» در دسترس‌اند.
 * اگر userId ادمین باشد، دکمه‌ی «پنل مدیریت» (مینی‌اپ تلگرام) هم اضافه می‌شود.
 */
export function mainMenu(userId?: number) {
  const kb = new InlineKeyboard()
    .text("🛍 سرویس های من", "services")
    .text("🛒 خرید سرور جدید", "buy")
    .row()
    .text("👤 حساب کاربری", "account")
    .text("👛 کیف پول من", "wallet")
    .row()
    .text("🎫 تیکت پشتیبانی", "support")
    .row()
    .text("📜 قوانین", "terms");
  if (userId !== undefined && config.admins.includes(userId)) withPanelApp(kb.row()); // مینی‌اپ تلگرام (روی http: پنل متنی)
  return kb;
}

/** دکمه‌های اضافه (هرکدام در یک ردیف) + «منوی اصلی» */
export function backKb(extra: [text: string, data: string][] = []) {
  const kb = new InlineKeyboard();
  for (const [text, data] of extra) kb.text(text, data).row();
  return kb.text("🔙 منوی اصلی", "home");
}
