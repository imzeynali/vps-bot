import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { config, query, queryOne } from "@/core";
import { cgiCatalog } from "@/datacenters/cgi";
import { stockChecker } from "@/datacenters/cgi/stock";
import { COUNTRY_ORDER, FAMILIES, OTHER_FAMILY, ccOfKey, familyOfImage, metaOf, prettyImage } from "@/datacenters/cgi/geo";
import { fmt } from "../helpers";
import { registerRichBuy, TRAF_UNLIM, type FlowAdapter, type FlowLoc, type FlowOs, type FlowPlan } from "./richBuy";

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
  trafficOf: () => -1, // ترافیک همه‌ی پلن‌ها نامحدود است
  defaultTraf: TRAF_UNLIM,
  table: {
    head: ["قیمت ماهانه", "رم", "هسته", "هارد", "ترافیک"], // مثل نمونه‌ی Hetzner: ترافیک سمت راست، قیمت سمت چپ
    cells: (p) => [`${fmt(monthlyOf(p))} ت`, `${p.ram_gb}GB`, `${p.cpu} هسته`, `${p.disk_gb}GB SSD`, "نامحدود"],
    buyLabel: (p) => `🛒 خرید پلن ${p.cpu}C - ${p.ram_gb}GB (${fmt(monthlyOf(p))} ت)`,
  },
  footer: () => "💡 <i>برای خرید هر سرور، روی دکمه خرید در جدول کلیک کنید.</i><br>📊 ترافیک این سرورها نامحدود است.",
  purchaseMeta: (label) => ({ bandwidth: mbps(), label }), // شبکه: هر رنج دارای آی‌پی آزاد (خودکار)؛ قیمت از ردیف پهنای باند

  async locations() {
    const locs = await query<{ key: string; title: string; dc_ref: string }>("SELECT key, title, dc_ref FROM locations WHERE datacenter='cgi' AND active AND dc_ref IS NOT NULL ORDER BY key");
    // لوکیشنی که هیچ پلن موجودی ندارد نشان داده نمی‌شود (کشورِ بدون لوکیشن هم خودبه‌خود حذف می‌شود)
    const [plans, inStock] = await Promise.all([query<Row>(PLAN_SQL, [mbps()]), stockChecker()]);
    return locs.filter((l) => plans.length === 0 || plans.some((p) => inStock(l.dc_ref, p.dc_ref!))).map(toLoc);
  },
  async location(key) {
    const r = await queryOne<{ key: string; title: string; dc_ref: string }>("SELECT key, title, dc_ref FROM locations WHERE key=$1 AND datacenter='cgi' AND active AND dc_ref IS NOT NULL", [key]);
    return r ? toLoc(r) : null;
  },
  async plans(loc) {
    const plans = await query<Row>(`${PLAN_SQL} ORDER BY p.ram_mb, p.cpu, p.id`, [mbps()]);
    const inStock = await stockChecker();
    const ok = await Promise.all(plans.map(async (p) => inStock(loc.dc_ref, p.dc_ref!) && (await cgiCatalog.hasFlavor(loc.dc_ref, p.dc_ref!))));
    return plans.filter((_, i) => ok[i]).map(toPlan);
  },
  async plan(id, loc) {
    const p = await queryOne<Row>(`${PLAN_SQL} AND p.id=$2`, [mbps(), id]);
    return p && (await stockChecker())(loc.dc_ref, p.dc_ref!) && (await cgiCatalog.hasFlavor(loc.dc_ref, p.dc_ref!)) ? toPlan(p) : null;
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
