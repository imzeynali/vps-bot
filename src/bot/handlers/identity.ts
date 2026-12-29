import { InlineKeyboard } from "grammy";
import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { getState, setState } from "@/lib/state";
import { queryOne } from "@/lib/db";
import { payerInfo, report, reportError, stamp } from "@/lib/adminGroup";
import { shahkar } from "@/lib/zohal";
import { showCardInvoice } from "../cardPay";
import { bluCardReady } from "@/lib/bluCard";
import {
  KYC_DATACENTERS, claimAttempt, isVerified, parseFullName, parseMobile, parseNationalCode, passesKyc, refundAttempt, saveVerified,
} from "@/lib/identity";
import { esc, show, uid } from "../helpers";

/**
 * احراز هویت پیش از خرید سرور ایران (Pishgaman / Respina / Fanava) و پیش از کارت‌به‌کارت — فقط یک بار:
 *   نام و نام خانوادگی ← کد ملی ← موبایل ← استعلام شاهکار (زحل)
 * اگر تأیید نشود چیزی ذخیره نمی‌شود و دفعه‌ی بعد مراحل دوباره پرسیده می‌شود.
 */
const S_NAME = "kyc_name";
const S_CODE = "kyc_code";
const S_MOBILE = "kyc_mobile";
/** مقصدی که کاربر قبل از احراز هویت می‌خواست: دیتاسنتر خرید، یا مبلغ کارت‌به‌کارت (تومان) */
interface Dest { dc?: string; card?: number }
interface Data extends Dest { first?: string; last?: string; nc?: string }
const destOf = ({ dc, card }: Data): Dest => ({ dc, card });

/** ورود و همه‌ی دکمه‌های جریان خرید دیتاسنترهای ایرانی (شامل دکمه‌های پیام‌های قدیمی) */
const IRAN_CALLBACK = new RegExp(`^(?:dc:(${KYC_DATACENTERS.join("|")})$|(pg|rs|fn):)`);
const DC_OF_PREFIX: Record<string, string> = { pg: "pishgaman", rs: "respina", fn: "fanava" };

const kb = (...rows: [string, string][]) => {
  const k = new InlineKeyboard();
  for (const [text, data] of rows) k.text(text, data).row();
  return k;
};

async function dataOf(userId: number): Promise<Data> {
  return ((await getState(userId)).data ?? {}) as Data;
}

/** صفحه‌ی وضعیت؛ dest = کاری که بعد از تأیید باید ادامه پیدا کند */
export async function showKycStatus(ctx: BotContext, dest: Dest = {}) {
  const ok = await isVerified(uid(ctx));
  await setState(uid(ctx), null, { ...dest });
  if (ok) {
    return show(ctx, "🪪 <b>احراز هویت</b>\n\nوضعیت: 🟢 <b>تأیید شده</b>", kb(["⬅️ حساب کاربری", "account"]));
  }
  await show(
    ctx,
    "🪪 <b>احراز هویت</b>\n\nوضعیت: 🔴 <b>انجام نشده</b>\n\nبرای پرداخت‌های ریالی لازم است هویت شما تأیید شود.\n\n" +
      "اطلاعات لازم:\n۱️⃣ نام و نام خانوادگی\n۲️⃣ کد ملی\n۳️⃣ شماره تلفن همراه\n\n" +
      "⚠️ شماره موبایل باید <b>به نام خودتان</b> و متعلق به همان کد ملی باشد؛ تطابق آن از سامانه شاهکار استعلام می‌شود.",
    kb(["🪪 شروع احراز هویت", "kyc:start"], ["⬅️ حساب کاربری", "account"]),
  );
}

async function askName(ctx: BotContext, d: Data) {
  await setState(uid(ctx), S_NAME, { ...destOf(d) });
  await show(
    ctx,
    "🪪 <b>احراز هویت — گام ۱ از ۳</b>\n\n👤 <b>نام و نام خانوادگی</b> خود را همان‌طور که در کارت ملی ثبت شده در یک پیام بفرستید:\n<i>مثال:</i> <code>محمد رضایی</code>",
    kb(["⬅️ بازگشت", "kyc"]),
  );
}

async function askCode(ctx: BotContext, d: Data) {
  await setState(uid(ctx), S_CODE, { ...destOf(d), first: d.first, last: d.last });
  await show(
    ctx,
    `🪪 <b>احراز هویت — گام ۲ از ۳</b>\n\n👤 نام: <b>${esc(d.first)}</b>\n👤 نام خانوادگی: <b>${esc(d.last)}</b>\n\n🆔 حالا <b>کد ملی</b> ۱۰ رقمی خود را بفرستید:\n<i>مثال:</i> <code>0084575948</code>`,
    kb(["✏️ اصلاح نام", "kyc:name"], ["⬅️ بازگشت", "kyc"]),
  );
}

async function askMobile(ctx: BotContext, d: Data) {
  await setState(uid(ctx), S_MOBILE, { ...d });
  await show(
    ctx,
    "🪪 <b>احراز هویت — گام ۳ از ۳</b>\n\n📱 <b>شماره تلفن همراه</b> خود را بفرستید:\n<i>مثال:</i> <code>09121234567</code>\n\n⚠️ خط باید به نام همین کد ملی باشد.",
    kb(["⬅️ بازگشت", "kyc:code"]),
  );
}

async function verify(ctx: BotContext, d: Data, mobile: string) {
  const id = uid(ctx);
  // ادعای اتمیک مرحله: دو پیام هم‌زمان نباید دو استعلام (پولی) بسازد
  if (!(await queryOne("UPDATE users SET state=NULL WHERE id=$1 AND state=$2 RETURNING id", [id, S_MOBILE]))) return;
  await setState(id, null);
  const home: [string, string] = ["🔙 منوی اصلی", "home"];
  if (!(await claimAttempt(id))) {
    return void ctx.reply("⛔️ تعداد تلاش‌های امروز شما تمام شده است. لطفاً ۲۴ ساعت دیگر دوباره امتحان کنید یا با پشتیبانی در تماس باشید.", { reply_markup: kb(home) });
  }

  await ctx.reply("⏳ در حال استعلام از سامانه شاهکار…");
  const r = await shahkar(mobile, d.nc!);
  const retry: [string, string] = ["🔁 تلاش دوباره", "kyc:start"];
  await setState(id, null, { ...destOf(d) }); // مقصد برای تلاش دوباره

  if (r.status === "unavailable") {
    await refundAttempt(id);
    void reportError(ctx.api, `🚨 <b>استعلام شاهکار ناموفق</b>\n🕒 ${stamp()}\n<code>${esc(r.detail).slice(0, 500)}</code>`);
    return void ctx.reply("⚠️ سرویس استعلام در حال حاضر در دسترس نیست. کمی بعد دوباره تلاش کنید.", { reply_markup: kb(retry, home) });
  }
  if (r.status !== "matched") {
    return void ctx.reply(
      "❌ <b>احراز هویت تأیید نشد</b>\n\nشماره موبایل با کد ملی واردشده مطابقت ندارد. اطلاعات را بررسی کنید و مراحل را دوباره انجام دهید.",
      { parse_mode: "HTML", reply_markup: kb(retry, home) },
    );
  }

  await saveVerified(id, { first: d.first!, last: d.last!, nationalCode: d.nc!, mobile });
  await setState(id, null);
  void (async () =>
    report(ctx.api, "followup", `🪪 <b>احراز هویت موفق</b> \n🕒 ${stamp()}\n👤 ${esc(d.first)} ${esc(d.last)}\n${await payerInfo(id)}`))().catch(() => {});

  const done = "✅ <b>احراز هویت شما با موفقیت انجام شد.</b>";
  if (d.card) {
    await ctx.reply(done, { parse_mode: "HTML" });
    const error = (await bluCardReady()) ? await showCardInvoice(ctx, d.card) : "کارت‌به‌کارت فعلاً در دسترس نیست.";
    if (error) await ctx.reply(`⚠️ ${error}`, { reply_markup: kb(["💳 شارژ حساب", "topup"], home) });
    return;
  }
  await ctx.reply(`${done}\n\nاکنون می‌توانید لیست سرورها را ببینید و خرید کنید.`, {
    parse_mode: "HTML",
    reply_markup: d.dc ? kb(["🖥 مشاهده لیست سرورها", `dc:${d.dc}`], home) : kb(["🛒 خرید سرور جدید", "buy"], home),
  });
}

export function registerIdentity(bot: Bot<BotContext>) {
  // دروازه: باید قبل از هندلرهای خرید ثبت شود
  bot.callbackQuery(IRAN_CALLBACK, async (ctx, next) => {
    if (await passesKyc(uid(ctx))) return next();
    const data = ctx.callbackQuery.data;
    await showKycStatus(ctx, { dc: data.startsWith("dc:") ? data.slice(3) : DC_OF_PREFIX[data.slice(0, 2)] });
  });

  bot.callbackQuery("kyc", async (ctx) => showKycStatus(ctx, destOf(await dataOf(uid(ctx)))));
  bot.callbackQuery(["kyc:start", "kyc:name"], async (ctx) => {
    if (await isVerified(uid(ctx))) return showKycStatus(ctx);
    await askName(ctx, await dataOf(uid(ctx)));
  });
  bot.callbackQuery("kyc:code", async (ctx) => {
    const d = await dataOf(uid(ctx));
    await (d.first && d.last ? askCode(ctx, d) : askName(ctx, d));
  });

  bot.on("message:text", async (ctx, next) => {
    const st = await getState(uid(ctx));
    if (st.state !== S_NAME && st.state !== S_CODE && st.state !== S_MOBILE) return next();
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) return next(); // دستورها حالت را نمی‌شکنند
    const d = (st.data ?? {}) as Data;

    if (st.state === S_NAME) {
      const n = parseFullName(text);
      if (!n) return void ctx.reply("❌ نام و نام خانوادگی را به فارسی و در یک پیام بفرستید (مثال: محمد رضایی).");
      return askCode(ctx, { ...d, ...n });
    }
    if (st.state === S_CODE) {
      const nc = parseNationalCode(text);
      if (!nc) return void ctx.reply("❌ کد ملی نامعتبر است. کد ۱۰ رقمی را دوباره و دقیق بفرستید.");
      return askMobile(ctx, { ...d, nc });
    }
    const mobile = parseMobile(text);
    if (!mobile) return void ctx.reply("❌ شماره موبایل نامعتبر است. مثال: 09121234567");
    await verify(ctx, d, mobile);
  });
}
