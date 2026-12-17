import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { query, queryOne } from "@/core";
import { FAMILIES, OTHER_FAMILY, COUNTRY_ORDER, familyOfLabel, metaOf } from "@/datacenters/cgi/geo";
import { ensureFanavaCatalog, ensurePishgamanCatalog, ensureRespinaCatalog } from "@/datacenters/virtualizor/iranCatalog";
import { fmt, ramLabel } from "../helpers";
import { registerRichBuy, type FlowAdapter, type FlowLoc, type FlowOs, type FlowPlan } from "./richBuy";

/**
 * جریان خرید دیتاسنترهای ایرانی (Pishgaman / Respina / Fanava) — آداپتورهای جریان مشترک Rich در richBuy.ts.
 * هر دیتاسنتر کاتالوگ جدای خودش را دارد (locations / os_templates / plans با datacenter=<id>)؛ ساخت و مدیریت سرور
 * با پنل Virtualizor انجام می‌شود (locations.serid = نود، os_templates.osid = قالب، plans.virt_plid اختیاری).
 *  - Pishgaman و Fanava: مثل بقیه‌ی دیتاسنترها ← کشور ← سرور ← توزیع ← نسخه ← نام ← دوره ← ساخت
 *  - Respina: مرحله‌ی کشور حذف است؛ مستقیم «انتخاب سرور» با جدول (رم، هسته، هارد، ترافیک، قیمت ساعتی و روزانه)
 * پلن‌های Respina خودکار ساخته می‌شوند (Micro/Mini/Small/Medium) و به Planهای s1..s4 پنل وصلند.
 * ترافیک هر پلن از plans.dc_data.traffic_gb (پیش‌فرض ۱۰) و قیمت هر گیگ ترافیک اضافه از settings.traffic_price_toman (پیش‌فرض ۱٬۰۵۰).
 */
type LocRow = { key: string; title: string; dc_ref: string };
type Row = Omit<FlowPlan, "hourly" | "monthly"> & { t_hourly: number; t_monthly: number | null };
const toPlan = (r: Row): FlowPlan => ({ ...r, hourly: r.t_hourly, monthly: r.t_monthly });
const toLoc = (r: LocRow): FlowLoc => ({ ...r, cc: "ir" });

const trafficOf = (p: FlowPlan) => Number((p as unknown as { dc_data?: { traffic_gb?: number } | null }).dc_data?.traffic_gb) || 10;
/** قیمت هر گیگ ترافیک (تومان): settings.traffic_price_<id> ← settings.traffic_price_toman ← پیش‌فرض همان دیتاسنتر */
async function trafficPrice(id: string, def: number): Promise<number> {
  for (const k of [`traffic_price_${id}`, "traffic_price_toman"]) {
    const r = await queryOne<{ value: string }>("SELECT value FROM settings WHERE key=$1", [k]).catch(() => null);
    const n = Number(r?.value);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return def;
}

/** جدول و ورودی مستقیم (بدون کشور) مشترک دیتاسنترهای «پلن‌نام‌دار» */
const tableExtra = (id: string, defTraffic: number, prepare: () => Promise<void>): Partial<FlowAdapter> => ({
  direct: true,
  prepare,
  table: {
    head: ["پلن", "رم", "هسته", "هارد", "ترافیک", "ساعتی", "روزانه"],
    cells: (p) => [p.name, ramLabel(p).replace(/G$/, "GB"), String(p.cpu), `${p.disk_gb}GB`, `${trafficOf(p)}GB`, `${fmt(p.hourly)} ت`, `${fmt(p.hourly * 24)} ت`],
    buyLabel: (p) => `🛒 خرید ${p.name} (${fmt(p.hourly)} ت / ساعت)`,
  },
  footer: async () => `ترافیک: ${fmt(await trafficPrice(id, defTraffic))} تومان به ازای هر گیگ؛ دانلود و آپلود رایگان`,
});

function iranAdapter(id: string, prefix: string, title: string, extra: Partial<FlowAdapter> = {}): FlowAdapter {
  const PLAN_SQL = `SELECT p.*, p.hourly_price AS t_hourly, p.monthly_price AS t_monthly FROM plans p
     WHERE p.datacenter='${id}' AND p.active AND p.hourly_price > 0`;
  return {
    id,
    prefix,
    title,
    entry: `dc:${id}`,
    problem: "⚠️ ارتباط با دیتاسنتر برقرار نشد؛ کمی بعد دوباره تلاش کنید.",
    namePrefix: prefix,
    named: true,
    families: FAMILIES,
    other: OTHER_FAMILY,
    countryOrder: COUNTRY_ORDER,
    country: (cc) => metaOf(cc),
    purchaseMeta: (label) => ({ label }),

    async locations() {
      return (await query<LocRow>(`SELECT key, title, dc_ref FROM locations WHERE datacenter='${id}' AND active AND dc_ref IS NOT NULL ORDER BY key`)).map(toLoc);
    },
    async location(key) {
      const r = await queryOne<LocRow>(`SELECT key, title, dc_ref FROM locations WHERE key=$1 AND datacenter='${id}' AND active AND dc_ref IS NOT NULL`, [key]);
      return r ? toLoc(r) : null;
    },
    async plans() {
      return (await query<Row>(`${PLAN_SQL} ORDER BY COALESCE(p.ram_mb, p.ram_gb * 1024), p.cpu, p.disk_gb, p.name`)).map(toPlan);
    },
    async plan(pid) {
      const p = await queryOne<Row>(`${PLAN_SQL} AND p.id=$1`, [pid]);
      return p ? toPlan(p) : null;
    },
    async oses(): Promise<FlowOs[]> {
      const rows = await query<{ key: string; name: string }>(`SELECT key, name FROM os_templates WHERE datacenter='${id}' AND active ORDER BY name`);
      return rows
        .map((o) => ({ key: o.key, name: o.name, fam: familyOfLabel(o.name) || OTHER_FAMILY.id, label: o.name }))
        .sort((a, b) => b.label.localeCompare(a.label, "en", { numeric: true })); // نسخه‌ی جدیدتر اول
    },
    ...extra,
  };
}

export const pishgamanAdapter = iranAdapter("pishgaman", "pg", "Pishgaman", tableExtra("pishgaman", 1000, ensurePishgamanCatalog));
export const fanavaAdapter = iranAdapter("fanava", "fn", "Fanava", tableExtra("fanava", 1095, ensureFanavaCatalog));
export const respinaAdapter = iranAdapter("respina", "rs", "Respina", tableExtra("respina", 1050, ensureRespinaCatalog));

export function registerBuyIran(bot: Bot<BotContext>) {
  for (const a of [pishgamanAdapter, respinaAdapter, fanavaAdapter]) registerRichBuy(bot, a);
}
