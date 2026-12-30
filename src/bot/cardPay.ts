import { InlineKeyboard } from "grammy";
import type { BotContext } from "./context";
import { createCardInvoice } from "@/lib/bluCard";
import { sendReceipt } from "@/lib/receipt";
import { getSettings } from "@/lib/settings";
import { setState } from "@/lib/state";
import { esc, fmt, uid } from "./helpers";

/** ساخت درخواست کارت‌به‌کارت و نمایش اطلاعات واریز؛ اگر نشد متن خطا برمی‌گردد. احراز هویت را صداکننده بررسی می‌کند. */
export async function showCardInvoice(ctx: BotContext, amount: number): Promise<string | null> {
  const id = uid(ctx);
  const inv = await createCardInvoice(id, amount);
  if ("error" in inv) return inv.error;
  await setState(id, null);
  const S = await getSettings();
  if (ctx.callbackQuery) await ctx.answerCallbackQuery().catch(() => {});
  await sendReceipt(
    ctx.api,
    ctx.chat!.id,
    { kind: "card", id: inv.id, amount: Number(inv.payAmount), createdAt: inv.createdAt, expiresAt: inv.expiresAt },
    {
      extra:
        `دقیقاً <code>${fmt(inv.payAmount)}</code> تومان (<code>${Number(inv.payAmount) * 10}</code> ریال) واریز کنید.\n` +
        `کارت: <code>${esc(S.bluCard)}</code>\nبه نام: ${esc(S.bluOwner)}\n` +
        `⚠️ مبلغ را گرد نکنید؛ همین مبلغ کامل به کیف پول شما اضافه می‌شود.\nتأیید خودکار است و نیازی به ارسال رسید نیست.`,
      keyboard: new InlineKeyboard().text("🔄 بررسی واریز", `ccheck:${inv.id}`).row().text("➡️ بازگشت", "account"),
    },
  );
  // منوی انتخاب روش پرداخت دیگر لازم نیست
  if (ctx.callbackQuery) await ctx.deleteMessage().catch(() => {});
  return null;
}
