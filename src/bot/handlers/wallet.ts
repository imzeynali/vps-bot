import { InlineKeyboard } from "grammy";
import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { config, TERMS } from "@/lib/config";
import { query, queryOne } from "@/lib/db";
import { getState, setState } from "@/lib/state";
import { esc, fmt, normalizeDigits, show, uid } from "../helpers";
import { backKb, mainMenu } from "../keyboards";
import { getSettings } from "@/lib/settings";
import { codes, payerInfo, reportPhoto, stamp } from "@/lib/adminGroup";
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
    const amount = await pendingAmount(uid(ctx));
    if (!amount) return alert(ctx, EXPIRED);
    const S = await getSettings();
    await setState(uid(ctx), "topup_receipt", { amount });
    await show(
      ctx,
      `مبلغ <b>${fmt(amount)}</b> تومان را به کارت زیر واریز کنید:\n\n` +
        `<code>${esc(S.cardNumber)}</code>\nبه نام: ${esc(S.cardOwner)}\n\n` +
        `سپس <b>عکس رسید</b> را همین‌جا بفرستید.`,
      backKb(),
    );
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

  bot.on("message:photo", async (ctx) => {
    const id = uid(ctx);
    const st = await getState(id);
    if (st.state !== "topup_receipt") return;

    const amount = Number(st.data?.amount);
    if (!Number.isFinite(amount) || amount <= 0) return setState(id, null);

    // ادعای اتمیک رسید: دو عکس هم‌زمان (آلبوم) نباید دو درخواست پرداخت بسازد
    const claimed = await queryOne("UPDATE users SET state=NULL WHERE id=$1 AND state='topup_receipt' RETURNING id", [id]);
    if (!claimed) return;

    const fileId = ctx.message.photo[ctx.message.photo.length - 1].file_id;
    const pay = await queryOne<{ id: number }>(
      "INSERT INTO payments (user_id, amount, receipt_file_id) VALUES ($1,$2,$3) RETURNING id",
      [id, amount, fileId],
    );
    await setState(id, null);
    await ctx.reply("✅ رسید ثبت شد. پس از تأیید ادمین، حساب شما شارژ می‌شود.", { reply_markup: mainMenu(id) });

    void (async () =>
      reportPhoto(
        ctx.api,
        "finance",
        fileId,
        `💳 <b>درخواست واریز</b> — کد <code>${codes.deposit(pay!.id)}</code>\n🕒 ${stamp()}\n` +
          `💵 مبلغ: <b>${fmt(amount)}</b> تومان\n${await payerInfo(id)}\n⏳ وضعیت: در انتظار تأیید`,
      ))().catch(() => {});

    const kb = new InlineKeyboard().text("✅ تأیید", `payok:${pay!.id}`).text("❌ رد", `payno:${pay!.id}`);
    for (const admin of config.admins) {
      await ctx.api
        .sendPhoto(admin, fileId, {
          caption:
            `💳 پرداخت #${pay!.id}\nکاربر: <code>${id}</code> (@${esc(ctx.from?.username)})\n` +
            `مبلغ: ${fmt(amount)} تومان`,
          parse_mode: "HTML",
          reply_markup: kb,
        })
        .catch((e) => console.error("notify admin failed", e));
    }
  });
}
