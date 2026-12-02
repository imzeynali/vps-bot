import { InlineKeyboard } from "grammy";
import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { config, getState, query, queryOne, setState } from "@/core";
import { dayCost } from "@/lib/purchase";
import type { Plan } from "@/lib/types";
import { getDatacenter, isEnabled, isPurchasable } from "@/datacenters";
import { cgiCatalog } from "@/datacenters/cgi";
import { COUNTRY_ORDER, FAMILIES, OTHER_FAMILY, ccOfKey, familyOfImage, metaOf, prettyImage } from "@/datacenters/cgi/geo";
import { alert, esc, fmt, uid } from "../helpers";
import { btn, editRichAt, showRich, type Block } from "../rich";
import { performPurchase } from "./buy";

/**
 * جریان خرید CGI (بین‌الملل) با پیام‌های Rich تلگرام (جدول + دکمه‌های داخل متن):
 *   کشور ← (لوکیشن، اگر کشور چند لوکیشن دارد) ← سرور (فیلتر هسته/رم + جدول) ← توزیع ← نسخه ← نام سرور ← دوره (ساعتی/ماهانه) ← ساخت
 * فقط دکمه‌ی «بازگشت به لیست دیتاسنترها» به‌صورت کیبورد inline زیر پیام است. هر مرحله ورودی را دوباره از دیتابیس/API
 * اعتبارسنجی می‌کند (به callback_data اعتماد نمی‌شود). قیمت هر پلن از ردیف پهنای باندِ پیش‌فرض (CGI_DEFAULT_MBPS، پیش‌فرض ۱۰۰۰ مگابیت) است.
 * callbackها: cg:cl (کشورها) cg:cm (کشورهای بیشتر) cg:c:<cc> cg:p:<loc>:<هسته>:<رم> cg:o:<loc>:<plan> cg:f:<loc>:<plan>:<fam>
 *             cg:v:<loc>:<plan>:<os> cg:s:<loc>:<plan>:<os> cg:b:<h|m>:<loc>:<plan>:<os>
 */
interface Loc { key: string; title: string; dc_ref: string; cc: string }
interface Os { key: string; name: string; dc_ref: string; fam: string; label: string }
type PlanP = Plan & { t_hourly: number; t_monthly: number | null };
interface Picked { loc: Loc; plan: PlanP; os: Os | undefined }
interface Problem { problem: string }

const PROBLEM = "⚠️ ارتباط با دیتاسنتر برقرار نشد؛ کمی بعد دوباره تلاش کنید.";
const MAX_PLANS = 40; // سقف تعداد پلن در یک صفحه‌ی Rich (محدودیت اندازه/بلوک تلگرام)
const MAX_COUNTRY_BTNS = 6;
const chunk = <T,>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const mbps = () => config.cgi.defaultMbps;
const speedText = () => (mbps() >= 1000 ? `${mbps() / 1000} Gbps` : `${mbps()} Mbps`);
const stripFlag = (t: string) => t.replace(/^\p{Regional_Indicator}{2}\s*/u, "");
const planTag = (p: Plan) => `${p.name} (${p.cpu}-${p.ram_gb})`;
const monthlyOf = (p: PlanP) => p.t_monthly ?? Math.round(p.t_hourly * 720);

const backDc = () => new InlineKeyboard().add({ text: "🏢 بازگشت به لیست دیتاسنترها", callback_data: "intl", style: "success" } as never);

// ───────── دسترسی به داده ─────────
async function cgiLocs(): Promise<Loc[]> {
  const rows = await query<{ key: string; title: string; dc_ref: string }>("SELECT key, title, dc_ref FROM locations WHERE datacenter='cgi' AND active AND dc_ref IS NOT NULL ORDER BY key");
  return rows.map((r) => ({ ...r, cc: ccOfKey(r.key) ?? "xx" }));
}
const getLoc = async (key: string): Promise<Loc | null> => {
  const r = await queryOne<{ key: string; title: string; dc_ref: string }>("SELECT key, title, dc_ref FROM locations WHERE key=$1 AND datacenter='cgi' AND active AND dc_ref IS NOT NULL", [key]);
  return r ? { ...r, cc: ccOfKey(r.key) ?? "xx" } : null;
};
const PLAN_SQL = `SELECT p.*, b.hourly_price AS t_hourly, b.monthly_price AS t_monthly
    FROM plans p JOIN bandwidth_prices b ON b.plan_id = p.id AND b.mbps = $1 AND b.active
   WHERE p.datacenter='cgi' AND p.active AND p.dc_ref IS NOT NULL AND b.hourly_price > 0`;

/** پلن‌های فعال و قیمت‌دار (روی پهنای باند پیش‌فرض) که فلورشان در این ریجن وجود دارد */
async function plansIn(region: string): Promise<PlanP[]> {
  const plans = await query<PlanP>(`${PLAN_SQL} ORDER BY p.ram_mb, p.cpu, p.id`, [mbps()]);
  const ok = await Promise.all(plans.map((p) => cgiCatalog.hasFlavor(region, p.dc_ref!)));
  return plans.filter((_, i) => ok[i]);
}
async function getPlan(id: number, region: string): Promise<PlanP | null> {
  const p = await queryOne<PlanP>(`${PLAN_SQL} AND p.id=$2`, [mbps(), id]);
  return p && (await cgiCatalog.hasFlavor(region, p.dc_ref!)) ? p : null;
}
async function osIn(region: string): Promise<Os[]> {
  const rows = await query<{ key: string; name: string; dc_ref: string }>("SELECT key, name, dc_ref FROM os_templates WHERE datacenter='cgi' AND active AND dc_ref IS NOT NULL ORDER BY key");
  const ok = await Promise.all(rows.map((o) => cgiCatalog.hasImage(region, o.dc_ref)));
  return rows
    .filter((_, i) => ok[i])
    .map((o) => ({ ...o, fam: familyOfImage(o.dc_ref) || OTHER_FAMILY.id, label: prettyImage(o.dc_ref) }))
    .sort((a, b) => b.label.localeCompare(a.label, "en", { numeric: true })); // نسخه‌ی جدیدتر اول
}
const famMeta = (id: string) => FAMILIES.find((f) => f.id === id) ?? OTHER_FAMILY;

/** نام پیش‌فرض سرور: <بخش اول نام ربات>-<آیدی تلگرام>-<نام کاربری>-<۴ کاراکتر تصادفی> */
function defaultName(ctx: BotContext): string {
  const user = (ctx.from?.username ?? "user").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12) || "user";
  return `cgi-${ctx.from!.id}-${user}-${Math.random().toString(16).slice(2, 6)}`.slice(0, 32);
}
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{1,30}[A-Za-z0-9]$/;

export function registerBuyCgi(bot: Bot<BotContext>) {
  /** ورودی را از ابتدا اعتبارسنجی می‌کند: لوکیشن + پلن + (اختیاری) سیستم‌عامل */
  async function pick(lk: string, pid: number, ok?: string): Promise<Picked | Problem | null> {
    const loc = await getLoc(lk);
    if (!loc) return null;
    try {
      const plan = await getPlan(pid, loc.dc_ref);
      if (!plan) return null;
      const os = ok ? (await osIn(loc.dc_ref)).find((o) => o.key === ok) ?? null : undefined;
      if (os === null) return null;
      return { loc, plan, os };
    } catch (e) {
      console.error("cgi pick failed", e);
      return { problem: PROBLEM };
    }
  }

  // ── ۱) انتخاب کشور ──
  async function showCountries(ctx: BotContext, more = false) {
    const locs = await cgiLocs();
    if (locs.length === 0) return alert(ctx, "هنوز لوکیشنی برای CGI فعال نشده است.");
    const groups = new Map<string, Loc[]>();
    for (const l of locs) groups.set(l.cc, [...(groups.get(l.cc) ?? []), l]);
    const order = (cc: string) => (COUNTRY_ORDER.includes(cc) ? COUNTRY_ORDER.indexOf(cc) : 99);
    const ccs = [...groups.keys()].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
    const paged = ccs.length > MAX_COUNTRY_BTNS;
    const shown = !paged ? ccs : more ? ccs.slice(MAX_COUNTRY_BTNS - 1) : ccs.slice(0, MAX_COUNTRY_BTNS - 1);
    const btns = shown.map((cc) => {
      const m = metaOf(cc);
      const n = groups.get(cc)!.length;
      return btn(`${m.flag} ${m.fa}${n > 1 ? ` (${n})` : ""}`, `cg:c:${cc}`);
    });
    if (paged) btns.push(more ? btn("⬅️ کشورهای اصلی", "cg:cl") : btn("🌐 سایر کشورها...", "cg:cm"));
    const blocks: Block[] = [
      { t: "h", text: "🌍 انتخاب کشور — CGI" },
      { t: "p", html: `دیتاسنتر CGI دارای ${locs.length} لوکیشن فعال در ${ccs.length} کشور است.<br>کشور مورد نظر خود را برای مشاهده پلن‌ها انتخاب کنید:` },
      ...chunk(btns, 3).map((b): Block => ({ t: "btns", btns: b })),
    ];
    await showRich(ctx, blocks, { kb: backDc() });
  }

  bot.callbackQuery("dc:cgi", async (ctx) => {
    const dc = getDatacenter("cgi");
    if (!dc || !(await isEnabled(dc.id))) return alert(ctx, "دیتاسنتر نامعتبر");
    if (!(await isPurchasable(dc))) return alert(ctx, "دیتاسنتر CGI به‌زودی فعال می‌شود.");
    await showCountries(ctx);
  });
  bot.callbackQuery("cg:cl", (ctx) => showCountries(ctx));
  bot.callbackQuery("cg:cm", (ctx) => showCountries(ctx, true));

  // ── ۲) انتخاب لوکیشن (فقط اگر کشور چند لوکیشن دارد) ──
  bot.callbackQuery(/^cg:c:([a-z]{2})$/, async (ctx) => {
    const cc = ctx.match[1]!;
    const locs = (await cgiLocs()).filter((l) => l.cc === cc);
    if (locs.length === 0) return alert(ctx, "این کشور فعلاً لوکیشن فعالی ندارد.");
    if (locs.length === 1) return showPlans(ctx, locs[0]!.key, 0, 0);
    const m = metaOf(cc);
    await showRich(
      ctx,
      [
        { t: "h", text: `📍 انتخاب لوکیشن — ${m.flag} ${m.fa}` },
        { t: "p", html: `دیتاسنتر CGI دارای ${locs.length} لوکیشن فعال در ${esc(m.fa)} است.<br>برای مشاهده سرورها، یک لوکیشن را انتخاب کنید:` },
        ...chunk(locs.map((l) => btn(`${stripFlag(l.title)} 📍`, `cg:p:${l.key}:0:0`)), 2).map((b): Block => ({ t: "btns", btns: b })),
        { t: "btns", btns: [btn("⬅️ بازگشت به لیست کشورها", "cg:cl")] },
      ],
      { kb: backDc() },
    );
  });

  // ── ۳) انتخاب سرور: فیلتر هسته/رم + جدول + دکمه‌ی خرید هر پلن ──
  async function showPlans(ctx: BotContext, lk: string, cores: number, ram: number) {
    const loc = await getLoc(lk);
    if (!loc) return alert(ctx, "لوکیشن نامعتبر");
    const all = await plansIn(loc.dc_ref).catch(() => null);
    if (!all) return alert(ctx, PROBLEM);
    if (all.length === 0) return alert(ctx, "هنوز سرویسی برای این لوکیشن فعال نشده است.");
    const coreList = [...new Set(all.map((p) => p.cpu))].sort((a, b) => a - b);
    const ramList = [...new Set(all.map((p) => p.ram_gb))].sort((a, b) => b - a);
    const rows = all.filter((p) => (!cores || p.cpu === cores) && (!ram || p.ram_gb === ram));
    const filterBtns = (vals: number[], cur: number, mk: (v: number) => string, to: (v: number) => string): Block[] =>
      chunk(vals, 8).map((b): Block => ({ t: "btns", btns: b.map((v) => btn(`${v === cur ? "✓ " : ""}${mk(v)}`, to(v === cur ? 0 : v), v === cur ? "primary" : undefined)) }));
    const blocks: Block[] = [
      { t: "h", text: "⚡ انتخاب سرور — CGI" },
      { t: "p", html: `لوکیشن: ${esc(loc.title)} | ${all.length} سرور فعال` },
      { t: "p", html: "⚡ تعداد هسته پردازنده:" },
      ...filterBtns(coreList, cores, (v) => String(v), (v) => `cg:p:${loc.key}:${v}:${ram}`),
      { t: "p", html: "🧠 میزان حافظه رم:" },
      ...filterBtns(ramList, ram, (v) => `${v}GB`, (v) => `cg:p:${loc.key}:${cores}:${v}`),
    ];
    if (rows.length === 0) blocks.push({ t: "p", html: "هیچ سروری با این فیلتر پیدا نشد؛ فیلترها را ریست کنید." });
    rows.slice(0, MAX_PLANS).forEach((p, i) => {
      blocks.push({ t: "table", ...(i === 0 ? { head: ["هارد", "رم", "هسته", "قیمت ماهانه"] } : {}), rows: [[`${p.disk_gb}GB SSD`, `${p.ram_gb}GB`, `${p.cpu} هسته`, `${fmt(monthlyOf(p))} ت`]] });
      blocks.push({ t: "btns", btns: [btn(`🛒 خرید پلن ${p.cpu}C - ${p.ram_gb}GB (${fmt(monthlyOf(p))} ت)`, `cg:o:${loc.key}:${p.id}`, "success")] });
    });
    if (rows.length > MAX_PLANS) blocks.push({ t: "p", html: `برای دیدن بقیه‌ی پلن‌ها (${rows.length - MAX_PLANS} مورد) از فیلترها استفاده کنید.` });
    blocks.push({ t: "p", html: `🚀 سرعت پورت همه سرورها: ${speedText()}` });
    blocks.push({ t: "btns", btns: [btn("🔄 ریست فیلترها", `cg:p:${loc.key}:0:0`), btn("🌍 تغییر لوکیشن / کشور", "cg:cl")] });
    await showRich(ctx, blocks, { kb: backDc() });
  }
  bot.callbackQuery(/^cg:p:(\w+):(\d+):(\d+)$/, (ctx) => showPlans(ctx, ctx.match[1]!, Number(ctx.match[2]), Number(ctx.match[3])));

  // ── ۴) انتخاب توزیع سیستم‌عامل ──
  bot.callbackQuery(/^cg:o:(\w+):(\d+)$/, async (ctx) => {
    const s = await pick(ctx.match[1]!, Number(ctx.match[2]));
    if (!s) return alert(ctx, "انتخاب نامعتبر");
    if ("problem" in s) return alert(ctx, s.problem);
    const oses = await osIn(s.loc.dc_ref).catch(() => []);
    if (oses.length === 0) return alert(ctx, "سیستم‌عاملی برای این لوکیشن فعال نیست.");
    const count = (id: string) => oses.filter((o) => o.fam === id).length;
    const fams = [...FAMILIES, { ...OTHER_FAMILY, re: /^$/ }].filter((f) => count(f.id) > 0);
    await showRich(
      ctx,
      [
        { t: "h", text: "🐧 انتخاب سیستم‌عامل" },
        { t: "p", html: `پلن انتخابی: <b>${esc(planTag(s.plan))}</b><br>لطفاً توزیع سیستم‌عامل مورد نظر خود را انتخاب کنید:` },
        ...chunk(fams.filter((f) => f.id !== "other"), 2).map((b): Block => ({ t: "btns", btns: b.map((f) => btn(`${f.label} (${count(f.id)}) ${f.icon}`, `cg:f:${s.loc.key}:${s.plan.id}:${f.id}`)) })),
        ...(count("other") ? [{ t: "btns", btns: [btn(`${OTHER_FAMILY.icon} ${OTHER_FAMILY.label} (${count("other")})`, `cg:f:${s.loc.key}:${s.plan.id}:other`)] } as Block] : []),
        { t: "btns", btns: [btn("⬅️ بازگشت به پلن‌ها", `cg:p:${s.loc.key}:0:0`)] },
      ],
      { kb: backDc() },
    );
  });

  // ── ۵) انتخاب نسخه ──
  bot.callbackQuery(/^cg:f:(\w+):(\d+):(\w+)$/, async (ctx) => {
    const [, lk, pid, fam] = ctx.match as unknown as [string, string, string, string];
    const s = await pick(lk, Number(pid));
    if (!s) return alert(ctx, "انتخاب نامعتبر");
    if ("problem" in s) return alert(ctx, s.problem);
    const list = (await osIn(s.loc.dc_ref).catch(() => [])).filter((o) => o.fam === fam);
    if (list.length === 0) return alert(ctx, "نسخه‌ای برای این توزیع فعال نیست.");
    const f = famMeta(fam);
    await showRich(
      ctx,
      [
        { t: "h", text: `${f.icon} انتخاب نسخه ${fam === "other" ? OTHER_FAMILY.label : f.label}` },
        { t: "p", html: `پلن انتخابی: <b>${esc(planTag(s.plan))}</b><br>نسخه سیستم‌عامل مورد نظر خود را انتخاب کنید:` },
        ...chunk(list, 2).map((b): Block => ({ t: "btns", btns: b.map((o) => btn(`${o.label} ${f.icon}`, `cg:v:${s.loc.key}:${s.plan.id}:${o.key}`)) })),
        { t: "btns", btns: [btn("⬅️ بازگشت به پلن‌ها", `cg:p:${s.loc.key}:0:0`), btn("🔙 سایر توزیع‌ها", `cg:o:${s.loc.key}:${s.plan.id}`)] },
      ],
      { kb: backDc() },
    );
  });

  // ── ۶) نام سرور (متن دلخواه یا رد کردن) ──
  bot.callbackQuery(/^cg:v:(\w+):(\d+):(\w+)$/, async (ctx) => {
    const [, lk, pid, ok] = ctx.match as unknown as [string, string, string, string];
    const s = await pick(lk, Number(pid), ok);
    if (!s) return alert(ctx, "انتخاب نامعتبر");
    if ("problem" in s) return alert(ctx, s.problem);
    const def = defaultName(ctx);
    const msg = ctx.callbackQuery.message;
    await setState(uid(ctx), "cgname", { loc: lk, plan: Number(pid), os: ok, def, chat: msg?.chat.id ?? ctx.chat?.id ?? 0, mid: msg?.message_id ?? 0 });
    await showRich(
      ctx,
      [
        { t: "h", text: "📝 انتخاب نام سرور" },
        { t: "p", html: `می‌توانید یک نام دلخواه بفرستید یا با دکمه رد کردن را بزنید:<br>(حروف انگلیسی، عدد، خط‌تیره و نقطه؛ ۳ تا ۳۲ نویسه)<br><br>نام پیش‌فرض سیستم: <code>${esc(def)}</code>` },
        { t: "btns", btns: [btn("⏭️ رد کردن و استفاده از نام پیش‌فرض", `cg:s:${lk}:${pid}:${ok}`, "primary")] },
      ],
      { kb: backDc() },
    );
  });

  /** صفحه‌ی «دوره خرید سرور»؛ name تأییدشده را در state نگه می‌دارد تا هنگام خرید خوانده شود */
  async function periodBlocks(ctx: BotContext, lk: string, pid: number, ok: string, name: string): Promise<{ blocks: Block[] } | { error: string }> {
    const s = await pick(lk, pid, ok);
    if (!s) return { error: "انتخاب نامعتبر" };
    if ("problem" in s) return { error: s.problem };
    const { loc, plan, os } = s;
    await setState(uid(ctx), "cgbuy", { loc: loc.key, plan: plan.id, os: ok, name });
    const base = `${loc.key}:${plan.id}:${ok}`;
    const btns = [btn(`⏱ ساعتی — ${fmt(plan.t_hourly)} ت`, `cg:b:h:${base}`, "primary")];
    let note = `• ساعتی: هزینه‌ی یک ساعت همین حالا کسر می‌شود و هر ساعت از موجودی حساب کم می‌شود.`;
    if (plan.t_monthly) {
      const day = dayCost(plan.t_monthly);
      btns.push(btn(`📅 ماهانه — ${fmt(plan.t_monthly)} ت`, `cg:b:m:${base}`, "success"));
      note += `<br>• ماهانه: برای تست، هزینه‌ی <b>یک روز</b> (${fmt(day)} تومان) کسر می‌شود. اگر تا ۲۴ ساعت مشکلی گزارش نشود، مابقی مبلغ (${fmt(plan.t_monthly - day)} تومان) کسر شده و هر ۳۰ روز تمدید می‌شود.`;
    }
    return {
      blocks: [
        { t: "h", text: "⏱ دوره خرید سرور" },
        { t: "table", kv: true, rows: [["🏢 دیتاسنتر", "CGI"], ["🌍 لوکیشن", loc.title], ["🧩 مشخصات سرور", planTag(plan)], ["💿 سیستم‌عامل", os!.label], ["🏷 نام سرور", name]] },
        { t: "p", html: "لطفاً دوره پرداخت سرور را مشخص کنید:" },
        { t: "btns", btns },
        { t: "p", html: note },
        { t: "btns", btns: [btn("⬅️ بازگشت به سیستم‌عامل", `cg:o:${loc.key}:${plan.id}`)] },
      ],
    };
  }

  bot.callbackQuery(/^cg:s:(\w+):(\d+):(\w+)$/, async (ctx) => {
    const [, lk, pid, ok] = ctx.match as unknown as [string, string, string, string];
    const st = await getState(uid(ctx));
    const d = st.data as { loc?: string; plan?: number; os?: string; def?: string } | null;
    const name = st.state === "cgname" && d?.loc === lk && d.plan === Number(pid) && d.os === ok && d.def ? d.def : defaultName(ctx);
    const r = await periodBlocks(ctx, lk, Number(pid), ok, name);
    if ("error" in r) return alert(ctx, r.error);
    await showRich(ctx, r.blocks, { kb: backDc() });
  });

  // نام دلخواه کاربر (پیام متنی در حالت cgname)
  bot.on("message:text", async (ctx, next) => {
    const st = await getState(uid(ctx));
    if (st.state !== "cgname") return next();
    const d = st.data as { loc: string; plan: number; os: string; def: string; chat: number; mid: number };
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) return next(); // دستورها حالت را نمی‌شکنند
    if (!NAME_RE.test(text)) {
      return void ctx.reply("❌ نام نامعتبر است. فقط حروف انگلیسی، عدد، فاصله، خط‌تیره، زیرخط و نقطه (۳ تا ۳۲ نویسه) مجاز است؛ دوباره بفرستید یا دکمه‌ی رد کردن را بزنید.");
    }
    ctx.api.deleteMessage(ctx.chat.id, ctx.message.message_id).catch(() => {});
    const r = await periodBlocks(ctx, d.loc, d.plan, d.os, text);
    if ("error" in r) {
      await setState(uid(ctx), null);
      return void ctx.reply(r.error);
    }
    if (d.mid) await editRichAt(ctx, d.chat || ctx.chat.id, d.mid, r.blocks, backDc());
    else await showRich(ctx, r.blocks, { kb: backDc() });
  });

  // ── ۷) خرید: کسر هزینه + ساخت و تحویل ──
  bot.callbackQuery(/^cg:b:([hm]):(\w+):(\d+):(\w+)$/, async (ctx) => {
    const [, m, lk, pid, ok] = ctx.match as unknown as [string, string, string, string, string];
    const s = await pick(lk, Number(pid), ok);
    if (!s) return alert(ctx, "انتخاب نامعتبر");
    if ("problem" in s) return alert(ctx, s.problem);
    if (m === "m" && !s.plan.t_monthly) return alert(ctx, "قیمت ماهانه برای این پلن ثبت نشده است.");
    const st = await getState(uid(ctx));
    const d = st.data as { loc?: string; plan?: number; os?: string; name?: string } | null;
    const label = st.state === "cgbuy" && d?.loc === lk && d.plan === Number(pid) && d.os === ok && d.name && NAME_RE.test(d.name) ? d.name : defaultName(ctx);
    await setState(uid(ctx), null);
    await performPurchase(ctx, {
      planId: s.plan.id,
      locKey: s.loc.key,
      osKey: ok,
      mode: m === "m" ? "monthly" : "hourly",
      dcMeta: { bandwidth: mbps(), label }, // شبکه: هر رنج دارای آی‌پی آزاد (خودکار)؛ قیمت از ردیف پهنای باند
    });
  });
}
