import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { queryOne } from "@/core";
import { barOf, buyTraffic, gbText, packLabel, packPrice, pollService, TRAFFIC_PACKS_HALF_TB, trafficPricePerTb, usageText } from "@/lib/cgiTraffic";
import { alert, fmt, uid } from "../helpers";
import { btn, showRich, type Block } from "../rich";

/**
 * منوی «خرید ترافیک» سرورهای CGI — فقط با موجودی کیف پول:
 *   ctr:m:<id>        منو (مصرف، سقف، موجودی، بسته‌ها)
 *   ctr:b:<id>:<n>    تأیید خرید بسته‌ی n (n = نیم‌ترابایت)
 *   ctr:p:<id>:<n>    پرداخت از کیف پول
 */
const jdate = (d: Date) => new Date(d).toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" });

const own = (userId: number, id: number) =>
  queryOne<{ id: number; label: string; balance: number }>(
    `SELECT s.id, COALESCE(s.dc_meta->>'label', '#'||s.id) AS label, u.balance
       FROM services s JOIN users u ON u.id=s.user_id
      WHERE s.id=$1 AND s.user_id=$2 AND s.status='active' AND s.datacenter='cgi'`, [id, userId]);

async function menu(ctx: BotContext, id: number, toast?: string) {
  const s = await own(uid(ctx), id);
  if (!s) return alert(ctx, "این سرور فعال نیست یا یافت نشد.");
  const info = await pollService(id).catch(() => null);
  const price = await trafficPricePerTb();
  const packs = await Promise.all(TRAFFIC_PACKS_HALF_TB.map(async (h) => ({ h, price: await packPrice(h) })));
  const blocks: Block[] = [
    { t: "h", text: `📊 خرید ترافیک — ${s.label}` },
    {
      t: "table", kv: true,
      rows: [
        ["📈 مصرف فعلی", info ? usageText(info) : "نامشخص (ارتباط با دیتاسنتر برقرار نشد)"],
        ...(info ? [["📦 سقف ترافیک", `${info.quotaGb} GB (پایه ${info.baseGb} + خریداری‌شده ${info.extraGb})`], ["🔁 شروع دوره‌ی بعد", jdate(info.periodEnd)]] : []),
        ["💼 موجودی کیف پول", `${fmt(s.balance)} تومان`],
        ["🏷 بهای هر ترا", `${fmt(price)} تومان`],
      ],
    },
    { t: "p", html: "ترافیک خریداری‌شده تا پایان دوره‌ی ۳۰ روزه‌ی جاری معتبر است. پرداخت فقط از موجودی کیف پول انجام می‌شود." },
    { t: "btns", btns: packs.slice(0, 2).map((p) => btn(`${packLabel(p.h)} — ${fmt(p.price)} ت`, `ctr:b:${id}:${p.h}`, "primary")) },
    { t: "btns", btns: packs.slice(2).map((p) => btn(`${packLabel(p.h)} — ${fmt(p.price)} ت`, `ctr:b:${id}:${p.h}`, "primary")) },
    { t: "btns", btns: [btn("➡️ بازگشت به مدیریت سرور", `svc:${id}`)] },
  ];
  await showRich(ctx, blocks, { native: true, toast });
}

export function registerCgiTraffic(bot: Bot<BotContext>) {
  bot.callbackQuery(/^ctr:m:(\d+)$/, (ctx) => menu(ctx, Number(ctx.match[1])));

  bot.callbackQuery(/^ctr:b:(\d+):(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]), half = Number(ctx.match[2]);
    const s = await own(uid(ctx), id);
    if (!s || !TRAFFIC_PACKS_HALF_TB.includes(half)) return alert(ctx, "این سرور فعال نیست یا یافت نشد.");
    const price = await packPrice(half);
    const enough = s.balance >= price;
    const blocks: Block[] = [
      { t: "h", text: "🧾 تأیید خرید ترافیک" },
      { t: "table", kv: true, rows: [["🖥 سرور", s.label], ["📦 بسته", packLabel(half)], ["💵 مبلغ", `${fmt(price)} تومان`], ["💼 موجودی کیف پول", `${fmt(s.balance)} تومان`], ["💰 مانده بعد از خرید", enough ? `${fmt(s.balance - price)} تومان` : "—"]] },
      ...(enough ? [] : ([{ t: "p", html: `⚠️ موجودی کافی نیست؛ ${fmt(price - s.balance)} تومان کم دارید. ابتدا کیف پول را شارژ کنید.` }] as Block[])),
      { t: "btns", btns: enough ? [btn("✅ تأیید و پرداخت از کیف پول", `ctr:p:${id}:${half}`, "success")] : [btn("💳 شارژ حساب", "topup", "primary")] },
      { t: "btns", btns: [btn("❌ انصراف", `ctr:m:${id}`, "danger")] },
    ];
    await showRich(ctx, blocks, { native: true });
  });

  bot.callbackQuery(/^ctr:p:(\d+):(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]), half = Number(ctx.match[2]);
    const r = await buyTraffic(uid(ctx), id, half);
    if (!r.ok) return alert(ctx, r.error);
    await menu(ctx, id, `✅ ${packLabel(half)} ترافیک اضافه شد (${gbText(r.info.quotaGb * 1024 ** 3)} GB سقف جدید)`);
  });
}
void barOf;
