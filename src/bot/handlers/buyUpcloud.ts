import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { query, queryOne } from "@/core";
import { COUNTRY_ORDER, FAMILIES, OTHER_FAMILY, metaOf } from "@/datacenters/cgi/geo";
import { ccOfZone } from "@/datacenters/upcloud/geo";
import { familyOfTemplate } from "@/datacenters/upcloud/seed";
import { registerRichBuy, type FlowAdapter, type FlowLoc, type FlowOs, type FlowPlan } from "./richBuy";

/**
 * جریان خرید UpCloud (آداپتور جریان مشترک Rich در richBuy.ts):
 *  - لوکیشن = زون؛ کشور از پیشوند زون (fi-hel1 ← فنلاند، uk-lon1 ← انگلستان)
 *  - همه‌ی پلن‌های فعال و قیمت‌دار؛ جدول هارد/رم/هسته/قیمت (بدون ستون «پلن») با فیلتر «همه» و صفحه‌بندی
 *  - سیستم‌عامل‌ها از تمپلیت‌ها؛ فقط تمپلیت‌هایی که اندازه‌شان از دیسک پلن بیشتر نیست (os_templates.osid = اندازه‌ی تمپلیت به GB)
 */
const toLoc = (r: { key: string; title: string; dc_ref: string }): FlowLoc => ({ ...r, cc: ccOfZone(r.dc_ref) });
type Row = Omit<FlowPlan, "hourly" | "monthly"> & { t_hourly: number; t_monthly: number | null };
const toPlan = (r: Row): FlowPlan => ({ ...r, hourly: r.t_hourly, monthly: r.t_monthly });
const PLAN_SQL = `SELECT p.*, p.hourly_price AS t_hourly, p.monthly_price AS t_monthly FROM plans p
   WHERE p.datacenter='upcloud' AND p.active AND p.dc_ref IS NOT NULL AND p.hourly_price > 0 AND p.disk_gb > 0
     AND (p.dc_data->'zones' IS NULL OR p.dc_data->'zones' = 'null'::jsonb OR p.dc_data->'zones' @> to_jsonb($1::text))`; // پلن فقط در زون‌هایی که API اعلام کرده

const adapter: FlowAdapter = {
  id: "upcloud",
  prefix: "uc",
  title: "UpCloud",
  entry: "dc:upcloud",
  problem: "⚠️ ارتباط با دیتاسنتر برقرار نشد؛ کمی بعد دوباره تلاش کنید.",
  namePrefix: "up",
  allFilters: true, // فیلتر «همه» + 🔘 مثل CGI؛ جدول بدون ستون «پلن»
  families: FAMILIES,
  other: OTHER_FAMILY,
  countryOrder: COUNTRY_ORDER,
  country: (cc) => metaOf(cc),
  purchaseMeta: (label) => ({ label }),

  async locations() {
    return (await query<{ key: string; title: string; dc_ref: string }>("SELECT key, title, dc_ref FROM locations WHERE datacenter='upcloud' AND active AND dc_ref IS NOT NULL ORDER BY key")).map(toLoc);
  },
  async location(key) {
    const r = await queryOne<{ key: string; title: string; dc_ref: string }>("SELECT key, title, dc_ref FROM locations WHERE key=$1 AND datacenter='upcloud' AND active AND dc_ref IS NOT NULL", [key]);
    return r ? toLoc(r) : null;
  },
  async plans(loc) {
    return (await query<Row>(`${PLAN_SQL} ORDER BY p.ram_mb, p.cpu, p.disk_gb, p.name`, [loc.dc_ref])).map(toPlan);
  },
  async plan(id, loc) {
    const p = await queryOne<Row>(`${PLAN_SQL} AND p.id=$2`, [loc.dc_ref, id]);
    return p ? toPlan(p) : null;
  },
  async oses(_loc, plan): Promise<FlowOs[]> {
    const rows = await query<{ key: string; name: string; osid: number }>("SELECT key, name, osid FROM os_templates WHERE datacenter='upcloud' AND active AND dc_ref IS NOT NULL");
    return rows
      .filter((o) => !o.osid || o.osid <= plan.disk_gb) // تمپلیت بزرگ‌تر از دیسک پلن قابل نصب نیست
      .map((o) => ({ key: o.key, name: o.name, fam: familyOfTemplate(o.name) || OTHER_FAMILY.id, label: o.name }))
      .sort((a, b) => b.label.localeCompare(a.label, "en", { numeric: true })); // نسخه‌ی جدیدتر اول
  },
};

export function registerBuyUpcloud(bot: Bot<BotContext>) {
  registerRichBuy(bot, adapter);
}
