import { InlineKeyboard } from "grammy";
import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { queryOne } from "@/lib/db";
import { setState } from "@/lib/state";
import { INVOICE_DAYS, invoicePage, type InvoiceRow } from "@/lib/invoices";
import { fmt, show, uid } from "../helpers";
import { btn, showRich, type Block } from "../rich";

const PERIOD: Record<number, string> = { 30: "30 روز اخیر", 90: "90 روز اخیر", 365: "1 سال اخیر" };

const dateFa = new Intl.DateTimeFormat("fa-IR-u-nu-latn", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit" });

/** علامت مبلغ با LRM تا در متن راست‌به‌چپ جابه‌جا نشود */
const signed = (n: number) => `\u200E${n > 0 ? "+" : "−"}${fmt(Math.abs(n))}`;

function describe(r: InvoiceRow): string {
  const server = r.ref_id === null ? "" : ` ${r.label ?? `#${r.ref_id}`}`;
  switch (r.kind) {
    case "deposit": return `واریز${r.ref_id === null ? "" : ` #${r.ref_id}`}`;
    case "referral": return "پاداش دعوت";
    case "purchase": return `خرید سرور${server}`;
    case "hourly": return `هزینه ساعتی${server} (${r.n} ساعت)`;
    case "monthly": return `هزینه ماهانه${server}`;
    case "traffic": return `هزینه ترافیک${server}`;
    case "refund": return `بازگشت وجه${server}`;
    default: return r.amount > 0 ? "افزایش موجودی (مدیریت)" : "کسر موجودی (مدیریت)";
  }
}

async function showInvoices(ctx: BotContext, days: number, page: number) {
  const d = await invoicePage(uid(ctx), days, page);
  const blocks: Block[] = [{ t: "h", text: `🧾 صورت حساب‌ها — ${PERIOD[days]}` }];
  if (d.total === 0) {
    blocks.push({ t: "p", html: "در این بازه تراکنشی ثبت نشده است." });
  } else {
    blocks.push(
      { t: "table", head: ["تاریخ", "شرح", "مبلغ (تومان)"], rows: d.rows.map((r) => [dateFa.format(r.at), describe(r), signed(r.amount)]) },
      { t: "table", kv: true, rows: [["جمع واریز و افزایش", `${fmt(d.income)} تومان`], ["جمع هزینه و کسر", `${fmt(d.spent)} تومان`]] },
      { t: "p", html: `صفحه ${d.page + 1} از ${d.pages}` },
    );
  }
  blocks.push({
    t: "btns",
    btns: INVOICE_DAYS.map((x) => btn(`${x === days ? "✅ " : ""}${PERIOD[x]}`, `inv:${x}:0`, x === days ? "primary" : undefined)),
  });
  const nav = [
    ...(d.page > 0 ? [btn("➡️ قبلی", `inv:${days}:${d.page - 1}`)] : []),
    ...(d.page < d.pages - 1 ? [btn("بعدی ⬅️", `inv:${days}:${d.page + 1}`)] : []),
  ];
  if (nav.length) blocks.push({ t: "btns", btns: nav });
  await showRich(ctx, blocks, { native: true, kb: new InlineKeyboard().text("🔙 بازگشت", "wallet") });
}

export function registerInvoices(bot: Bot<BotContext>) {
  // ── کیف پول من ───────────────────────────────────────────
  bot.callbackQuery("wallet", async (ctx) => {
    await setState(uid(ctx), null); // اگر وسط شارژ حساب بوده، لغو شود
    const u = await queryOne<{ balance: number }>("SELECT balance FROM users WHERE id=$1", [uid(ctx)]);
    await show(
      ctx,
      `👛 <b>کیف پول من</b>\n\nموجودی: <b>${fmt(u?.balance ?? 0)}</b> تومان`,
      new InlineKeyboard().text("🧾 مشاهده صورت حساب‌ها", "inv:30:0").row().text("🔙 بازگشت", "home"),
    );
  });

  bot.callbackQuery(/^inv:(30|90|365):(\d{1,6})$/, (ctx) => showInvoices(ctx, Number(ctx.match[1]), Number(ctx.match[2])));
}
