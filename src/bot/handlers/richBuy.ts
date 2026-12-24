import { InlineKeyboard } from "grammy";
import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { getState, setState } from "@/core";
import { dayCost } from "@/lib/purchase";
import type { Plan } from "@/lib/types";
import { getDatacenter, isEnabled, isPurchasable, isSoldOut } from "@/datacenters";
import { dcFlag } from "../dcFlag";
import { alert, esc, fmt, uid } from "../helpers";
import { btn, editRichAt, showRich, type Block } from "../rich";
import { performPurchase } from "./buy";

/**
 * جریان خرید مشترکِ دیتاسنترهای بین‌الملل با پیام‌های Rich تلگرام (جدول + دکمه‌های داخل متن):
 *   کشور ← (لوکیشن، اگر کشور چند لوکیشن دارد) ← سرور (فیلتر هسته/رم + جدول + صفحه‌بندی) ← توزیع ← نسخه ← نام سرور ← دوره ← ساخت
 * هر دیتاسنتر فقط یک FlowAdapter می‌دهد (لوکیشن‌ها، پلن‌ها و قیمت، سیستم‌عامل‌ها، متن‌های اختصاصی). فقط «بازگشت به لیست دیتاسنترها»
 * کیبورد inline زیر پیام است. هر مرحله ورودی را دوباره از دیتابیس/API اعتبارسنجی می‌کند (به callback_data اعتماد نمی‌شود).
 * callbackها (با پیشوند adapter.prefix، مثل cg یا uc):
 *   <p>:cl کشورها · <p>:cm کشورهای بیشتر · <p>:c:<cc> · <p>:p:<loc>:<هسته>:<رم>[:<صفحه>] · <p>:o:<loc>:<plan> · <p>:f:<loc>:<plan>:<fam>
 *   <p>:v:<loc>:<plan>:<os> · <p>:s:<loc>:<plan>:<os> · <p>:b:<h|m>:<loc>:<plan>:<os>
 */
export interface FlowLoc { key: string; title: string; dc_ref: string; cc: string }
export type FlowPlan = Plan & { hourly: number; monthly: number | null };
export interface FlowOs { key: string; name: string; fam: string; label: string }
export interface FlowFamily { id: string; label: string; icon: string }
export interface FlowAdapter {
  id: string; // شناسه‌ی دیتاسنتر («cgi»)
  prefix: string; // پیشوند callback («cg»)
  title: string; // نام نمایشی («CGI»)
  entry: string; // callback ورود از منوی بین‌الملل («dc:cgi»)
  problem: string;
  namePrefix: string; // پیشوند نام پیش‌فرض سرور
  locations(): Promise<FlowLoc[]>;
  location(key: string): Promise<FlowLoc | null>;
  plans(loc: FlowLoc): Promise<FlowPlan[]>;
  plan(id: number, loc: FlowLoc): Promise<FlowPlan | null>;
  oses(loc: FlowLoc, plan: FlowPlan): Promise<FlowOs[]>;
  families: FlowFamily[];
  other: FlowFamily;
  country(cc: string): { flag: string; fa: string };
  countryOrder: string[];
  /** پاراگراف زیر جدول (مثلاً سرعت پورت) */
  footer?: () => string | null | Promise<string | null>;
  /** ستون «پلن» در جدول و برچسب دکمه‌ی خرید (وقتی چند پلن مشخصات یکسان دارند) */
  named?: boolean;
  /** true = فیلتر هسته/رم با دکمه‌ی «همه» + نشانگر 🔘 + کم‌رنگ شدن گزینه‌های بدون سرور؛ شمارنده‌ی «سرور فعال» تابع فیلتر است */
  allFilters?: boolean;
  /** true = مرحله‌ی انتخاب کشور/لوکیشن حذف می‌شود و ورود از منوی دیتاسنترها مستقیم به «انتخاب سرور» می‌رود (وقتی دیتاسنتر یک لوکیشن دارد) */
  direct?: boolean;
  /** قبل از نمایش ورودی دیتاسنتر اجرا می‌شود (مثلاً تکمیل خودکار کاتالوگ) */
  prepare?: () => Promise<void>;
  /** فیلتر «میزان ترافیک» (گیگابایت؛ -1 = نامحدود؛ null = نامشخص ← فقط زیر «همه»). نبودن = بدون فیلتر ترافیک */
  trafficOf?: (p: FlowPlan) => number | null;
  /** مقدار پیش‌فرض فیلتر ترافیک هنگام ورود (مثلاً 999999 = «نامحدود»)؛ نبودن = «همه» */
  defaultTraf?: number;
  /** جدول اختصاصی سرورها (به‌جای ستون‌های پیش‌فرض): سرستون، خانه‌های هر پلن و متن دکمه‌ی خرید */
  table?: { head: string[]; cells(p: FlowPlan): string[]; buyLabel(p: FlowPlan): string };
  purchaseMeta(label: string): { bandwidth?: number; label: string; network?: string };
}

const MAX_COUNTRY_BTNS = 6;
export const TRAF_UNLIM = 999_999; // نامحدود در callback_data
/** ترافیک گیگابایت ← «۵۰۰GB» / «۲TB» / «نامحدود» */
export const trafLabel = (gb: number) => (gb === TRAF_UNLIM || gb === -1 ? "نامحدود" : gb >= 512 && gb % 512 === 0 ? `${gb / 1024}TB` : `${gb}GB`);
const PAGE = 15; // تعداد پلن در هر صفحه‌ی Rich (محدودیت اندازه/بلوک تلگرام)
const chunk = <T,>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const stripFlag = (t: string) => t.replace(/^\p{Regional_Indicator}{2}\s*/u, "");
const planTag = (p: Plan) => `${p.name} (${p.cpu}-${p.ram_gb})`;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{1,30}[A-Za-z0-9]$/;
const backDc = () => new InlineKeyboard().add({ text: "🏢 بازگشت به لیست دیتاسنترها", callback_data: "intl", style: "success" } as never);
const monthlyOf = (p: FlowPlan) => p.monthly ?? Math.round(p.hourly * 720);

interface Picked { loc: FlowLoc; plan: FlowPlan; os: FlowOs | undefined }
interface Problem { problem: string }

export function registerRichBuy(bot: Bot<BotContext>, A: FlowAdapter) {
  const P = A.prefix;
  const re = (s: string) => new RegExp(`^${P}:${s}$`);
  const famMeta = (id: string) => A.families.find((f) => f.id === id) ?? A.other;
  const S_NAME = `${P}name`;
  const S_BUY = `${P}buy`;
  /** «🇮🇷 نام» یا «🇪🇺 نام» برای عنوان صفحه‌ها */
  const dcName = () => `${dcFlag(A.id)} ${A.title}`;

  /** نام پیش‌فرض سرور: <پیشوند>-<آیدی تلگرام>-<نام کاربری>-<۴ کاراکتر تصادفی> */
  function defaultName(ctx: BotContext): string {
    const user = (ctx.from?.username ?? "user").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12) || "user";
    return `${A.namePrefix}-${ctx.from!.id}-${user}-${Math.random().toString(16).slice(2, 6)}`.slice(0, 32);
  }

  /** ورودی را از ابتدا اعتبارسنجی می‌کند: لوکیشن + پلن + (اختیاری) سیستم‌عامل */
  async function pick(lk: string, pid: number, ok?: string): Promise<Picked | Problem | null> {
    const loc = await A.location(lk);
    if (!loc) return null;
    try {
      const plan = await A.plan(pid, loc);
      if (!plan) return null;
      const os = ok ? (await A.oses(loc, plan)).find((o) => o.key === ok) ?? null : undefined;
      if (os === null) return null;
      return { loc, plan, os };
    } catch (e) {
      console.error(`${A.id} pick failed`, e);
      return { problem: A.problem };
    }
  }

  // ── ۱) انتخاب کشور ──
  async function showCountries(ctx: BotContext, more = false) {
    const locs = await A.locations();
    if (locs.length === 0) return alert(ctx, `فعلاً لوکیشنی با موجودی برای ${A.title} نداریم؛ کمی بعد دوباره سر بزنید.`);
    const groups = new Map<string, FlowLoc[]>();
    for (const l of locs) groups.set(l.cc, [...(groups.get(l.cc) ?? []), l]);
    const order = (cc: string) => (A.countryOrder.includes(cc) ? A.countryOrder.indexOf(cc) : 99);
    const ccs = [...groups.keys()].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
    const paged = ccs.length > MAX_COUNTRY_BTNS;
    const shown = !paged ? ccs : more ? ccs.slice(MAX_COUNTRY_BTNS - 1) : ccs.slice(0, MAX_COUNTRY_BTNS - 1);
    const btns = shown.map((cc) => {
      const m = A.country(cc);
      const n = groups.get(cc)!.length;
      return btn(`${m.flag} ${m.fa}${n > 1 ? ` (${n})` : ""}`, `${P}:c:${cc}`);
    });
    if (paged) btns.push(more ? btn("⬅️ کشورهای اصلی", `${P}:cl`) : btn("🌐 سایر کشورها...", `${P}:cm`));
    const blocks: Block[] = [
      { t: "h", text: `🌍 انتخاب کشور — ${dcName()}` },
      { t: "p", html: `دیتاسنتر ${esc(A.title)} دارای ${locs.length} لوکیشن فعال در ${ccs.length} کشور است.<br>کشور مورد نظر خود را برای مشاهده پلن‌ها انتخاب کنید:` },
      ...chunk(btns, 3).map((b): Block => ({ t: "btns", btns: b })),
    ];
    await showRich(ctx, blocks, { kb: backDc() });
  }

  bot.callbackQuery(A.entry, async (ctx) => {
    const dc = getDatacenter(A.id);
    if (!dc || !(await isEnabled(dc.id))) return alert(ctx, "دیتاسنتر نامعتبر");
    if (await isSoldOut(dc.id)) return alert(ctx, `دیتاسنتر ${A.title} در حال حاضر ناموجود است.`);
    if (!(await isPurchasable(dc))) return alert(ctx, `دیتاسنتر ${A.title} به‌زودی فعال می‌شود.`);
    await A.prepare?.().catch((e) => console.error(`${A.id} prepare failed`, e));
    if (A.direct) {
      const locs = await A.locations();
      if (locs.length >= 1) return showPlans(ctx, locs[0]!.key, 0, 0, 0); // مستقیم ← انتخاب سرور
    }
    await showCountries(ctx);
  });
  bot.callbackQuery(`${P}:cl`, (ctx) => showCountries(ctx));
  bot.callbackQuery(`${P}:cm`, (ctx) => showCountries(ctx, true));

  // ── ۲) انتخاب لوکیشن (فقط اگر کشور چند لوکیشن دارد) ──
  bot.callbackQuery(re("c:([a-z]{2})"), async (ctx) => {
    const cc = ctx.match[1]!;
    const locs = (await A.locations()).filter((l) => l.cc === cc);
    if (locs.length === 0) return alert(ctx, "این کشور فعلاً لوکیشن فعالی ندارد.");
    if (locs.length === 1) return showPlans(ctx, locs[0]!.key, 0, 0, 0);
    const m = A.country(cc);
    await showRich(
      ctx,
      [
        { t: "h", text: `📍 انتخاب لوکیشن — ${m.flag} ${m.fa} — ${dcName()}` },
        { t: "p", html: `دیتاسنتر ${esc(A.title)} دارای ${locs.length} لوکیشن فعال در ${esc(m.fa)} است.<br>برای مشاهده سرورها، یک لوکیشن را انتخاب کنید:` },
        ...chunk(locs.map((l) => btn(`${stripFlag(l.title)} 📍`, `${P}:p:${l.key}:0:0`)), 2).map((b): Block => ({ t: "btns", btns: b })),
        { t: "btns", btns: [btn("⬅️ بازگشت به لیست کشورها", `${P}:cl`)] },
      ],
      { kb: backDc() },
    );
  });

  // ── ۳) انتخاب سرور: فیلتر هسته/رم + جدول + دکمه‌ی خرید هر پلن (صفحه‌بندی ۱۵تایی) ──
  async function showPlans(ctx: BotContext, lk: string, cores: number, ram: number, page: number, traf = A.defaultTraf ?? 0) {
    const loc = await A.location(lk);
    if (!loc) return alert(ctx, "لوکیشن نامعتبر");
    const all = await A.plans(loc).catch(() => null);
    if (!all) return alert(ctx, A.problem);
    if (all.length === 0) return alert(ctx, "هنوز سرویسی برای این لوکیشن فعال نشده است.");
    const coreList = [...new Set(all.map((p) => p.cpu))].sort((a, b) => a - b);
    const ramList = [...new Set(all.map((p) => p.ram_gb))].sort((a, b) => b - a);
    const tOf = (p: FlowPlan) => { const t = A.trafficOf?.(p); return t === undefined || t === null ? null : t === -1 ? TRAF_UNLIM : t; };
    const trafList = A.trafficOf ? [...new Set(all.map(tOf).filter((t): t is number => t !== null))].sort((a, b) => a - b) : [];
    const rows = all.filter((p) => (!cores || p.cpu === cores) && (!ram || p.ram_gb === ram) && (!traf || tOf(p) === traf));
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    const pg = Math.min(Math.max(page, 0), pages - 1);
    const filterBtns = (vals: number[], cur: number, mk: (v: number) => string, to: (v: number) => string, avail: Set<number>): Block[] => {
      if (!A.allFilters) {
        return chunk(vals, 8).map((b): Block => ({ t: "btns", btns: b.map((v) => btn(`${v === cur ? "✓ " : ""}${mk(v)}`, to(v === cur ? 0 : v), v === cur ? "primary" : undefined)) }));
      }
      // «همه» + مقدارها: همه‌ی انتخاب‌شده آبی، مقدار انتخاب‌شده سبز، گزینه‌ی بدون سرور (با فیلتر دیگر) حذف می‌شود
      const items = [btn(`همه${cur === 0 ? " 🔘" : ""}`, to(0), cur === 0 ? "primary" : undefined),
        ...vals.flatMap((v) => (v === cur ? [btn(`${mk(v)} 🔘`, to(0), "success")] : avail.has(v) ? [btn(mk(v), to(v))] : []))]; // گزینه‌ی بدون سرور اصلاً نمایش داده نمی‌شود (قابل زدن نیست)
      return chunk(items, 8).map((b): Block => ({ t: "btns", btns: b }));
    };
    const okT = (p: FlowPlan) => !traf || tOf(p) === traf;
    const coreAvail = new Set(all.filter((p) => (!ram || p.ram_gb === ram) && okT(p)).map((p) => p.cpu));
    const ramAvail = new Set(all.filter((p) => (!cores || p.cpu === cores) && okT(p)).map((p) => p.ram_gb));
    const trafAvail = new Set(all.filter((p) => (!cores || p.cpu === cores) && (!ram || p.ram_gb === ram)).map(tOf).filter((t): t is number => t !== null));
    const link = (c: number, r: number, t: number, pg = 0) => `${P}:p:${loc.key}:${c}:${r}:${pg}:${t}`;
    const blocks: Block[] = [
      { t: "h", text: `⚡ انتخاب سرور — ${dcName()}` },
      { t: "p", html: `لوکیشن: ${esc(loc.title)} | ${A.allFilters ? rows.length : all.length} سرور فعال` },
      { t: "p", html: "⚡ تعداد هسته پردازنده:" },
      ...filterBtns(coreList, cores, (v) => String(v), (v) => link(v, ram, traf), coreAvail),
      { t: "p", html: "🧠 میزان حافظه رم:" },
      ...filterBtns(ramList, ram, (v) => `${v}GB`, (v) => link(cores, v, traf), ramAvail),
      ...(A.trafficOf && trafList.length ? ([{ t: "p", html: "📊 ترافیک ماهانه:" }, ...filterBtns(trafList, traf, trafLabel, (v) => link(cores, ram, v), trafAvail)] as Block[]) : []),
    ];
    if (rows.length === 0) blocks.push({ t: "p", html: "هیچ سروری با این فیلتر پیدا نشد؛ فیلترها را ریست کنید." });
    rows.slice(pg * PAGE, (pg + 1) * PAGE).forEach((p, i) => {
      if (A.table) {
        blocks.push({ t: "table", ...(i === 0 ? { head: A.table.head } : {}), rows: [A.table.cells(p)] });
        blocks.push({ t: "btns", btns: [btn(A.table.buyLabel(p), `${P}:o:${loc.key}:${p.id}`, "success")] });
        return;
      }
      const cells = [`${p.disk_gb}GB SSD`, `${p.ram_gb}GB`, `${p.cpu} هسته`, `${fmt(monthlyOf(p))} ت`];
      blocks.push({ t: "table", ...(i === 0 ? { head: A.named ? ["پلن", "هارد", "رم", "هسته", "قیمت ماهانه"] : ["هارد", "رم", "هسته", "قیمت ماهانه"] } : {}), rows: [A.named ? [p.name, ...cells] : cells] });
      const label = A.named ? `🛒 خرید ${p.name} (${fmt(monthlyOf(p))} ت)` : `🛒 خرید پلن ${p.cpu}C - ${p.ram_gb}GB (${fmt(monthlyOf(p))} ت)`;
      blocks.push({ t: "btns", btns: [btn(label, `${P}:o:${loc.key}:${p.id}`, "success")] });
    });
    if (pages > 1) {
      blocks.push({ t: "p", html: `صفحه ${pg + 1} از ${pages} (${rows.length} سرور)` });
      blocks.push({ t: "btns", btns: [...(pg > 0 ? [btn("◀️ قبلی", link(cores, ram, traf, pg - 1))] : []), ...(pg < pages - 1 ? [btn("بعدی ▶️", link(cores, ram, traf, pg + 1))] : [])] });
    }
    const foot = await A.footer?.();
    if (foot) blocks.push({ t: "p", html: foot });
    blocks.push({ t: "btns", btns: [btn("🔄 ریست فیلترها", link(0, 0, A.defaultTraf ?? 0)), ...(A.direct ? [] : [btn("🌍 تغییر لوکیشن / کشور", `${P}:cl`)])] });
    await showRich(ctx, blocks, { kb: backDc() });
  }
  bot.callbackQuery(`${P}:x`, (ctx) => alert(ctx, "با فیلتر انتخاب‌شده سروری با این مقدار وجود ندارد."));
  bot.callbackQuery(re("p:([\\w-]+):(\\d+):(\\d+)(?::(\\d+))?(?::(\\d+))?"), (ctx) => showPlans(ctx, ctx.match[1]!, Number(ctx.match[2]), Number(ctx.match[3]), Number(ctx.match[4] ?? 0), ctx.match[5] === undefined ? undefined : Number(ctx.match[5])));

  // ── ۴) انتخاب توزیع سیستم‌عامل ──
  bot.callbackQuery(re("o:([\\w-]+):(\\d+)"), async (ctx) => {
    const s = await pick(ctx.match[1]!, Number(ctx.match[2]));
    if (!s) return alert(ctx, "انتخاب نامعتبر");
    if ("problem" in s) return alert(ctx, s.problem);
    const oses = await A.oses(s.loc, s.plan).catch(() => []);
    if (oses.length === 0) return alert(ctx, "سیستم‌عاملی برای این پلن/لوکیشن فعال نیست.");
    const count = (id: string) => oses.filter((o) => o.fam === id).length;
    const fams = A.families.filter((f) => count(f.id) > 0);
    await showRich(
      ctx,
      [
        { t: "h", text: `🐧 انتخاب سیستم‌عامل — ${dcName()}` },
        { t: "p", html: `پلن انتخابی: <b>${esc(planTag(s.plan))}</b><br>لطفاً توزیع سیستم‌عامل مورد نظر خود را انتخاب کنید:` },
        ...chunk(fams, 2).map((b): Block => ({ t: "btns", btns: b.map((f) => btn(`${f.label} (${count(f.id)}) ${f.icon}`, `${P}:f:${s.loc.key}:${s.plan.id}:${f.id}`)) })),
        ...(count(A.other.id) ? [{ t: "btns", btns: [btn(`${A.other.icon} ${A.other.label} (${count(A.other.id)})`, `${P}:f:${s.loc.key}:${s.plan.id}:${A.other.id}`)] } as Block] : []),
        { t: "btns", btns: [btn("⬅️ بازگشت به پلن‌ها", `${P}:p:${s.loc.key}:0:0`)] },
      ],
      { kb: backDc() },
    );
  });

  // ── ۵) انتخاب نسخه ──
  bot.callbackQuery(re("f:([\\w-]+):(\\d+):(\\w+)"), async (ctx) => {
    const [, lk, pid, fam] = ctx.match as unknown as [string, string, string, string];
    const s = await pick(lk, Number(pid));
    if (!s) return alert(ctx, "انتخاب نامعتبر");
    if ("problem" in s) return alert(ctx, s.problem);
    const list = (await A.oses(s.loc, s.plan).catch(() => [])).filter((o) => o.fam === fam);
    if (list.length === 0) return alert(ctx, "نسخه‌ای برای این توزیع فعال نیست.");
    const f = famMeta(fam);
    await showRich(
      ctx,
      [
        { t: "h", text: `${f.icon} انتخاب نسخه ${f.label} — ${dcName()}` },
        { t: "p", html: `پلن انتخابی: <b>${esc(planTag(s.plan))}</b><br>نسخه سیستم‌عامل مورد نظر خود را انتخاب کنید:` },
        ...chunk(list, 2).map((b): Block => ({ t: "btns", btns: b.map((o) => btn(`${o.label} ${f.icon}`, `${P}:v:${s.loc.key}:${s.plan.id}:${o.key}`)) })),
        { t: "btns", btns: [btn("⬅️ بازگشت به پلن‌ها", `${P}:p:${s.loc.key}:0:0`), btn("🔙 سایر توزیع‌ها", `${P}:o:${s.loc.key}:${s.plan.id}`)] },
      ],
      { kb: backDc() },
    );
  });

  // ── ۶) نام سرور (متن دلخواه یا رد کردن) ──
  bot.callbackQuery(re("v:([\\w-]+):(\\d+):(\\w+)"), async (ctx) => {
    const [, lk, pid, ok] = ctx.match as unknown as [string, string, string, string];
    const s = await pick(lk, Number(pid), ok);
    if (!s) return alert(ctx, "انتخاب نامعتبر");
    if ("problem" in s) return alert(ctx, s.problem);
    const def = defaultName(ctx);
    const msg = ctx.callbackQuery.message;
    await setState(uid(ctx), S_NAME, { loc: lk, plan: Number(pid), os: ok, def, chat: msg?.chat.id ?? ctx.chat?.id ?? 0, mid: msg?.message_id ?? 0 });
    await showRich(
      ctx,
      [
        { t: "h", text: `📝 انتخاب نام سرور — ${dcName()}` },
        { t: "p", html: `می‌توانید یک نام دلخواه بفرستید یا با دکمه رد کردن را بزنید:<br>(حروف انگلیسی، عدد، خط‌تیره و نقطه؛ ۳ تا ۳۲ نویسه)<br><br>نام پیش‌فرض سیستم: <code>${esc(def)}</code>` },
        { t: "btns", btns: [btn("⏭️ رد کردن و استفاده از نام پیش‌فرض", `${P}:s:${lk}:${pid}:${ok}`, "primary")] },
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
    await setState(uid(ctx), S_BUY, { loc: loc.key, plan: plan.id, os: ok, name });
    const base = `${loc.key}:${plan.id}:${ok}`;
    const btns = [btn(`⏱ ساعتی — ${fmt(plan.hourly)} ت`, `${P}:b:h:${base}`, "primary")];
    let note = `• ساعتی: هزینه‌ی یک ساعت همین حالا کسر می‌شود و هر ساعت از موجودی حساب کم می‌شود.`;
    if (plan.monthly) {
      const day = dayCost(plan.monthly);
      btns.push(btn(`📅 ماهانه — ${fmt(plan.monthly)} ت`, `${P}:b:m:${base}`, "success"));
      note += `<br>• ماهانه: برای تست، هزینه‌ی <b>یک روز</b> (${fmt(day)} تومان) کسر می‌شود. اگر تا ۲۴ ساعت مشکلی گزارش نشود، مابقی مبلغ (${fmt(plan.monthly - day)} تومان) کسر شده و هر ۳۰ روز تمدید می‌شود.`;
    }
    return {
      blocks: [
        { t: "h", text: `⏱ دوره خرید سرور — ${dcName()}` },
        { t: "table", kv: true, rows: [["🏢 دیتاسنتر", dcName()], ["🌍 لوکیشن", loc.title], ["🧩 مشخصات سرور", planTag(plan)], ["💿 سیستم‌عامل", os!.label], ["🏷 نام سرور", name]] },
        { t: "p", html: "لطفاً دوره پرداخت سرور را مشخص کنید:" },
        { t: "btns", btns },
        { t: "p", html: note },
        { t: "btns", btns: [btn("⬅️ بازگشت به سیستم‌عامل", `${P}:o:${loc.key}:${plan.id}`)] },
      ],
    };
  }

  bot.callbackQuery(re("s:([\\w-]+):(\\d+):(\\w+)"), async (ctx) => {
    const [, lk, pid, ok] = ctx.match as unknown as [string, string, string, string];
    const st = await getState(uid(ctx));
    const d = st.data as { loc?: string; plan?: number; os?: string; def?: string } | null;
    const name = st.state === S_NAME && d?.loc === lk && d.plan === Number(pid) && d.os === ok && d.def ? d.def : defaultName(ctx);
    const r = await periodBlocks(ctx, lk, Number(pid), ok, name);
    if ("error" in r) return alert(ctx, r.error);
    await showRich(ctx, r.blocks, { kb: backDc() });
  });

  // نام دلخواه کاربر (پیام متنی در حالت name)
  bot.on("message:text", async (ctx, next) => {
    const st = await getState(uid(ctx));
    if (st.state !== S_NAME) return next();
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
  bot.callbackQuery(re("b:([hm]):([\\w-]+):(\\d+):(\\w+)"), async (ctx) => {
    const [, m, lk, pid, ok] = ctx.match as unknown as [string, string, string, string, string];
    const s = await pick(lk, Number(pid), ok);
    if (!s) return alert(ctx, "انتخاب نامعتبر");
    if ("problem" in s) return alert(ctx, s.problem);
    if (m === "m" && !s.plan.monthly) return alert(ctx, "قیمت ماهانه برای این پلن ثبت نشده است.");
    const st = await getState(uid(ctx));
    const d = st.data as { loc?: string; plan?: number; os?: string; name?: string } | null;
    const label = st.state === S_BUY && d?.loc === lk && d.plan === Number(pid) && d.os === ok && d.name && NAME_RE.test(d.name) ? d.name : defaultName(ctx);
    await setState(uid(ctx), null);
    await performPurchase(ctx, { planId: s.plan.id, locKey: s.loc.key, osKey: ok, mode: m === "m" ? "monthly" : "hourly", dcMeta: A.purchaseMeta(label) });
  });
}
