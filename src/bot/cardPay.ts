import { InlineKeyboard } from "grammy";
import type { BotContext } from "./context";
import { INVOICE_MINUTES, createCardInvoice } from "@/lib/bluCard";
import { getSettings } from "@/lib/settings";
import { setState } from "@/lib/state";
import { esc, fmt, show, uid } from "./helpers";

/** ساخت درخواست کارت‌به‌کارت و نمایش اطلاعات واریز؛ اگر نشد متن خطا برمی‌گردد. احراز هویت را صداکننده بررسی می‌کند. */
export async function showCardInvoice(ctx: BotContext, amount: number): Promise<string | null> {
  const id = uid(ctx);
  const inv = await createCardInvoice(id, amount);
  if ("error" in inv) return inv.error;
  await setState(id, null);
  const S = await getSettings();
  await show(
    ctx,
    `💳 <b>کارت به کارت</b>\n\nدقیقاً این مبلغ را واریز کنید:\n<code>${fmt(inv.payAmount)}</code> تومان\n` +
      `(<code>${Number(inv.payAmount) * 10}</code> ریال)\n\nبه کارت:\n<code>${esc(S.bluCard)}</code>\nبه نام: ${esc(S.bluOwner)}\n\n` +
      `⚠️ چند تومان آخر برای شناسایی واریز شماست؛ مبلغ را گرد نکنید. همین مبلغ کامل به کیف پول شما اضافه می‌شود.\n` +
      `⏱ مهلت: ${INVOICE_MINUTES} دقیقه. تأیید خودکار است و نیازی به ارسال رسید نیست.`,
    new InlineKeyboard().text("🔄 بررسی واریز", `ccheck:${inv.id}`).row().text("➡️ بازگشت", "account"),
  );
  return null;
}
