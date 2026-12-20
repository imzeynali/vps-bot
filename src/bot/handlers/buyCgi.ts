import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { config, query, queryOne } from "@/core";
import { cgiCatalog } from "@/datacenters/cgi";
import { COUNTRY_ORDER, FAMILIES, OTHER_FAMILY, ccOfKey, familyOfImage, metaOf, prettyImage } from "@/datacenters/cgi/geo";
import { fmt } from "../helpers";
import { registerRichBuy, trafLabel, type FlowAdapter, type FlowLoc, type FlowOs, type FlowPlan } from "./richBuy";

/**
 * جریان خرید CGI (آداپتور جریان مشترک Rich در richBuy.ts):
 *  - لوکیشن‌ها: هر کد CGI_REGION_MAP (کشور از کلید)؛ پلن‌ها: قیمت از ردیف پهنای باندِ CGI_DEFAULT_MBPS (پیش‌فرض ۱۰۰۰ مگابیت)
 *  - پلن/سیستم‌عاملی که فلور/ایمیجش در ریجن نیست نمایش داده نمی‌شود؛ شبکه خودکار (هر رنج دارای آی‌پی آزاد).
 */
const mbps = () => config.cgi.defaultMbps;

const toLoc = (r: { key: string; title: string; dc_ref: string }): FlowLoc => ({ ...r, cc: ccOfKey(r.key) ?? "xx" });
type Row = Omit<FlowPlan, "hourly" | "monthly"> & { t_hourly: number; t_monthly: number | null };
const toPlan = (r: Row): FlowPlan => ({ ...r, hourly: r.t_hourly, monthly: r.t_monthly });

const PLAN_SQL = `SELECT p.*, b.hourly_price AS t_hourly, b.monthly_price AS t_monthly
    FROM plans p JOIN bandwidth_prices b ON b.plan_id = p.id AND b.mbps = $1 AND b.active
   WHERE p.datacenter='cgi' AND p.active AND p.dc_ref IS NOT NULL AND b.hourly_price > 0`;

/** ترافیک پلن (GB) از plans.dc_data.traffic_gb که seed از extra_specs فلور CGI می‌خواند؛ -1 = نامحدود؛ ثبت‌نشده = null */
const trafficOf = (p: FlowPlan): number | null => {
  const t = (p as unknown as { dc_data?: { traffic_gb?: number } | null }).dc_data?.traffic_gb;
  return typeof t === "number" ? t : null;
};
/**
 * ترافیک ماهانه‌ی پلن‌ها وقتی در extra_specs فلور نیست: به ترتیب پلن‌ها (رم ← هسته) از اولی تا آخری
 * ۰٫۵، ۱، ۲، ۴ و ۴٫۵ ترابایت. برای تغییر، همین آرایه (گیگابایت) را ویرایش کنید.
 */
const TRAFFIC_BY_RANK_GB = [512, 1024, 2048, 4096, 4608];
const monthlyOf = (p: FlowPlan) => p.monthly ?? Math.round(p.hourly * 720);

const adapter: FlowAdapter = {
  id: "cgi",
  prefix: "cg",
  title: "CGI",
  entry: "dc:cgi",
  problem: "⚠️ ارتباط با دیتاسنتر برقرار نشد؛ کمی بعد دوباره تلاش کنید.",
  namePrefix: "cgi",
  families: FAMILIES,
  other: OTHER_FAMILY,
  countryOrder: COUNTRY_ORDER,
  country: (cc) => metaOf(cc),
  allFilters: true, // فیلتر «همه» + 🔘
  trafficOf, // فیلتر «میزان ترافیک»
  table: {
    head: ["قیمت ماهانه", "رم", "هسته", "هارد", "ترافیک"], // مثل نمونه‌ی Hetzner: ترافیک سمت راست، قیمت سمت چپ
    cells: (p) => [`${fmt(monthlyOf(p))} ت`, `${p.ram_gb}GB`, `${p.cpu} هسته`, `${p.disk_gb}GB SSD`, trafficOf(p) === null ? "—" : trafLabel(trafficOf(p)!)],
    buyLabel: (p) => `🛒 خرید پلن ${p.cpu}C - ${p.ram_gb}GB (${fmt(monthlyOf(p))} ت)`,
  },
  footer: () => "💡 <i>برای خرید هر سرور، روی دکمه خرید در جدول کلیک کنید.</i>",
  purchaseMeta: (label) => ({ bandwidth: mbps(), label }), // شبکه: هر رنج دارای آی‌پی آزاد (خودکار)؛ قیمت از ردیف پهنای باند

  async locations() {
    return (await query<{ key: string; title: string; dc_ref: string }>("SELECT key, title, dc_ref FROM locations WHERE datacenter='cgi' AND active AND dc_ref IS NOT NULL ORDER BY key")).map(toLoc);
  },
  async location(key) {
    const r = await queryOne<{ key: string; title: string; dc_ref: string }>("SELECT key, title, dc_ref FROM locations WHERE key=$1 AND datacenter='cgi' AND active AND dc_ref IS NOT NULL", [key]);
    return r ? toLoc(r) : null;
  },
  async plans(loc) {
    const plans = await query<Row>(`${PLAN_SQL} ORDER BY p.ram_mb, p.cpu, p.id`, [mbps()]);
    const ok = await Promise.all(plans.map((p) => cgiCatalog.hasFlavor(loc.dc_ref, p.dc_ref!)));
    // رتبه‌ی پلن در کل پلن‌های فعال CGI (نه فقط این لوکیشن) ← ترافیک ثابت هر پلن در همه‌ی لوکیشن‌ها
    return plans.map((p, rank) => ({ p, rank })).filter((_, i) => ok[i]).map(({ p, rank }) => {
      const dcData = (p as unknown as { dc_data?: { traffic_gb?: number } | null }).dc_data ?? {};
      const traffic = dcData.traffic_gb ?? TRAFFIC_BY_RANK_GB[rank];
      return { ...toPlan(p), dc_data: { ...dcData, ...(traffic !== undefined ? { traffic_gb: traffic } : {}) } } as FlowPlan;
    });
  },
  async plan(id, loc) {
    const p = await queryOne<Row>(`${PLAN_SQL} AND p.id=$2`, [mbps(), id]);
    return p && (await cgiCatalog.hasFlavor(loc.dc_ref, p.dc_ref!)) ? toPlan(p) : null;
  },
  async oses(loc): Promise<FlowOs[]> {
    const rows = await query<{ key: string; name: string; dc_ref: string }>("SELECT key, name, dc_ref FROM os_templates WHERE datacenter='cgi' AND active AND dc_ref IS NOT NULL ORDER BY key");
    const ok = await Promise.all(rows.map((o) => cgiCatalog.hasImage(loc.dc_ref, o.dc_ref)));
    return rows
      .filter((_, i) => ok[i])
      .map((o) => ({ key: o.key, name: o.name, fam: familyOfImage(o.dc_ref) || OTHER_FAMILY.id, label: prettyImage(o.dc_ref) }))
      .sort((a, b) => b.label.localeCompare(a.label, "en", { numeric: true })); // نسخه‌ی جدیدتر اول
  },
};

export function registerBuyCgi(bot: Bot<BotContext>) {
  registerRichBuy(bot, adapter);
}
