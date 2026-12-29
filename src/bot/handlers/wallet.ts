import { InlineKeyboard } from "grammy";
import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { TERMS } from "@/lib/config";
import { query, queryOne } from "@/lib/db";
import { getState, setState } from "@/lib/state";
import { esc, fmt, normalizeDigits, show, uid } from "../helpers";
import { backKb } from "../keyboards";
import { getSettings } from "@/lib/settings";
import { INVOICE_MINUTES, bluCardReady, cardInvoiceStatus, createCardInvoice, reconcileCards } from "@/lib/bluCard";
import { createCryptoTopup, settleInvoice, type SettleResult } from "@/lib/cryptoPay";
import { alert } from "../helpers";

export function registerWallet(bot: Bot<BotContext>) {
  // ── حساب کاربری ───────────────────────────────────────────
  bot.callbackQuery("account", async (ctx) => {
    const u = await queryOne<{ id: number; balance: number; created_at: Date }>(
      "SELECT id, balance, created_at FROM users WHERE id=$1",
      [uid(ctx)],
    );
    const n = await queryOne<{ n: number }>(
      "SELECT count(*)::int AS n FROM services WHERE user_id=$1 AND status='active'",
      [uid(ctx)],
    );
    if (!u) return;
    await show(
      ctx,
      `👤 <b>حساب کاربری</b>\n\nآیدی عددی: <code>${u.id}</code>\n` +
        `موجودی: <b>${fmt(u.balance)}</b> تومان\nسرورهای فعال: ${n?.n ?? 0}\n` +
        `تاریخ عضویت: ${u.created_at.toISOString().slice(0, 10)}`,
      backKb([["💳 شارژ حساب", "topup"], ["💰 درآمدزایی", "referral"], ["🪪 احراز هویت", "kyc"]]),
    );
  });

  // ── قوانین ─────────────────────────────────────
  bot.callbackQuery("terms", (ctx) => show(ctx, TERMS, backKb()));

  // ── درآمدزایی ─────────────────────────────────────────────
  bot.callbackQuery("referral", async (ctx) => {
    const id = uid(ctx);
    const S = await getSettings();
    const stats = await queryOne<{ cnt: number; earn: number }>(
      `SELECT (SELECT count(*)::int FROM users WHERE referrer_id=$1) AS cnt,
              (SELECT COALESCE(sum(amount),0)::bigint FROM referral_earnings WHERE referrer_id=$1) AS earn`,
      [id],
    );
    await show(
      ctx,
      `💰 <b>درآمدزایی</b>\n\nبا دعوت دوستان، <b>${S.refPercent}%</b> از هر شارژ آن‌ها به‌صورت دائمی به کیف پول شما اضافه می‌شود.\n\n` +
        `🔗 لینک شما:\n<code>https://t.me/${ctx.me.username}?start=ref_${id}</code>\n\n` +
        `👥 زیرمجموعه‌ها: ${stats?.cnt ?? 0}\n💵 درآمد کل: ${fmt(stats?.earn ?? 0)} تومان`,
      backKb(),
    );
  });

  // ── شارژ حساب ─────────────────────────────────────────────
  bot.callbackQuery("topup", async (ctx) => {
    const S = await getSettings();
    await setState(uid(ctx), "topup_amount");
    await show(
      ctx,
      `💳 مبلغ شارژ را به <b>تومان</b> و به‌صورت عدد بفرستید (حداقل ${fmt(S.minTopup)}):`,
      backKb(),
    );
  });

  bot.on("message:text", async (ctx) => {
    const st = await getState(uid(ctx));
    if (st.state !== "topup_amount") return;

    const S = await getSettings();
    const txt = normalizeDigits(ctx.message.text);
    if (!/^\d{1,12}$/.test(txt) || Number(txt) < S.minTopup) {
      return void ctx.reply(`❌ یک عدد معتبر (حداقل ${fmt(S.minTopup)}) بفرستید.`);
    }
    const amount = Number(txt);
    await setState(uid(ctx), "topup_method", { amount });
    const kb = new InlineKeyboard()
      .text("🏦 درگاه زیبال", "pay:zibal").row()
      .text("💳 کارت به کارت", "pay:card").row()
      .text("🪙 پرداخت با کریپتو", "pay:crypto").row()
      .text("➡️ بازگشت", "account");
    await ctx.reply(`مبلغ شارژ: <b>${fmt(amount)}</b> تومان\n\nروش پرداخت را انتخاب کنید:`, { parse_mode: "HTML", reply_markup: kb });
  });

  /** مبلغی که کاربر در مرحله‌ی قبل وارد کرده */
  const pendingAmount = async (id: number) => {
    const st = await getState(id);
    const amount = Number(st.data?.amount);
    return st.state === "topup_method" && Number.isFinite(amount) && amount > 0 ? amount : null;
  };
  const EXPIRED = "این درخواست منقضی شده؛ دوباره «شارژ حساب» را بزنید.";

  bot.callbackQuery("pay:zibal", (ctx) => alert(ctx, "درگاه زیبال به‌زودی فعال می‌شود."));

  bot.callbackQuery("pay:card", async (ctx) => {
    const id = uid(ctx);
    const amount = await pendingAmount(id);
    if (!amount) return alert(ctx, EXPIRED);
    if (!(await bluCardReady())) return alert(ctx, "کارت‌به‌کارت فعلاً در دسترس نیست؛ روش دیگری انتخاب کنید.");
    const inv = await createCardInvoice(id, amount);
    if ("error" in inv) return alert(ctx, inv.error);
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
  });

  bot.callbackQuery(/^ccheck:(\d{1,9})$/, async (ctx) => {
    const invId = Number(ctx.match[1]);
    let row = await cardInvoiceStatus(invId, uid(ctx));
    if (!row) return alert(ctx, "درخواست پیدا نشد.");
    let failed = false;
    if (row.status === "waiting") {
      await reconcileCards(ctx.api).catch((e) => ((failed = true), console.error("card check failed", e)));
      row = (await cardInvoiceStatus(invId, uid(ctx)))!;
    }
    if (row.status === "paid") return alert(ctx, "✅ واریز تأیید شده و حساب شما شارژ شده است.");
    if (failed) return alert(ctx, "ارتباط با بانک برقرار نشد؛ چند دقیقه دیگر دوباره بررسی کنید.");
    if (row.expired) return alert(ctx, "⌛️ مهلت تمام شده است. اگر واریز کرده‌اید به پشتیبانی پیام دهید.");
    await alert(ctx, "⏳ هنوز واریزی با این مبلغ دیده نشده؛ کمی بعد دوباره بررسی کنید.");
  });

  bot.callbackQuery("pay:crypto", async (ctx) => {
    const id = uid(ctx);
    const amount = await pendingAmount(id);
    if (!amount) return alert(ctx, EXPIRED);
    // ادعای اتمیک: دو بار زدن دکمه دو فاکتور نمی‌سازد
    const claimed = await queryOne("UPDATE users SET state=NULL WHERE id=$1 AND state='topup_method' RETURNING id", [id]);
    if (!claimed) return;
    const r = await createCryptoTopup(id, amount);
    if ("error" in r) {
      await setState(id, "topup_method", { amount }); // کاربر می‌تواند روش دیگری انتخاب کند
      return alert(ctx, r.error);
    }
    await show(
      ctx,
      `🪙 <b>پرداخت با کریپتو</b>\n\nمبلغ شارژ: <b>${fmt(amount)}</b> تومان\nمعادل: <b>${r.usd}</b> دلار\n\n` +
        `ارز و شبکه را در صفحه‌ی پرداخت انتخاب کنید و دقیقاً مبلغ نمایش‌داده‌شده را بفرستید (کارمزد شبکه ممکن است اضافه شود). ` +
        `مهلت پرداخت یک ساعت است و حساب پس از تأیید شبکه خودکار شارژ می‌شود.`,
      new InlineKeyboard().url("🔗 رفتن به صفحه‌ی پرداخت", r.url).row().text("🔄 بررسی پرداخت", `zcheck:${r.id}`).row().text("➡️ بازگشت", "account"),
    );
  });

  const STATUS: Record<SettleResult, string> = {
    credited: "✅ پرداخت تأیید شد و حساب شما شارژ شد.",
    already: "✅ این پرداخت قبلاً به حساب شما اضافه شده است.",
    waiting: "⏳ هنوز پرداخت تأیید نشده است. چند دقیقه دیگر دوباره بررسی کنید.",
    underpaid: "⚠️ مبلغ ناقص واریز شده است؛ تا پایان مهلت، باقی‌مانده را واریز کنید.",
    expired: "⌛️ مهلت این فاکتور تمام شده است. اگر مبلغی فرستاده‌اید به پشتیبانی پیام دهید.",
    unknown: "فاکتور پیدا نشد.",
  };

  bot.callbackQuery(/^zcheck:(\d{1,9})$/, async (ctx) => {
    const row = await queryOne<{ invoice_id: string | null }>(
      "SELECT invoice_id FROM zypher_invoices WHERE id=$1 AND user_id=$2",
      [Number(ctx.match[1]), uid(ctx)],
    );
    if (!row?.invoice_id) return alert(ctx, STATUS.unknown);
    const r = await settleInvoice(ctx.api, row.invoice_id).catch((e) => (console.error("zypher check failed", e), null));
    await alert(ctx, r ? STATUS[r] : "بررسی ممکن نشد. کمی بعد دوباره امتحان کنید.");
  });
}
