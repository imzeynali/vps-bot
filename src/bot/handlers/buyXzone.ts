import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { query, queryOne } from "@/core";
import { COUNTRY_ORDER, FAMILIES, OTHER_FAMILY, familyOfLabel, metaOf } from "@/datacenters/cgi/geo";
import { ccOfXzKey } from "@/datacenters/xzone/seed";
import { registerRichBuy, type FlowAdapter, type FlowLoc, type FlowOs, type FlowPlan } from "./richBuy";

/**
 * جریان خرید X-ZoneServers (آداپتور جریان مشترک Rich در richBuy.ts):
 *  - کشور از کلید لوکیشن (xz_<cc>_<نام>) که از country_code ساخته شده؛ پرچم/نام فارسی هر کشور خودکار
 *  - هر پلن فقط در لوکیشن‌هایی که product_ids اعلام کرده (plans.dc_data.locations) و فقط با ایمیج‌های همان محصول (dc_data.os)
 *  - همه‌ی محصولات VPS فعال و قیمت‌دار، با ستون «پلن» و صفحه‌بندی
 */
const toLoc = (r: { key: string; title: string; dc_ref: string }): FlowLoc => ({ ...r, cc: ccOfXzKey(r.key) });
type Row = Omit<FlowPlan, "hourly" | "monthly"> & { t_hourly: number; t_monthly: number | null };
const toPlan = (r: Row): FlowPlan => ({ ...r, hourly: r.t_hourly, monthly: r.t_monthly });
const PLAN_SQL = `SELECT p.*, p.hourly_price AS t_hourly, p.monthly_price AS t_monthly FROM plans p
   WHERE p.datacenter='xzone' AND p.active AND p.dc_ref IS NOT NULL AND p.hourly_price > 0
     AND (p.dc_data->'locations' IS NULL OR p.dc_data->'locations' = 'null'::jsonb OR p.dc_data->'locations' @> to_jsonb($1::text))`;

const adapter: FlowAdapter = {
  id: "xzone",
  prefix: "xz",
  title: "X-ZoneServers",
  entry: "dc:xzone",
  problem: "⚠️ ارتباط با دیتاسنتر برقرار نشد؛ کمی بعد دوباره تلاش کنید.",
  namePrefix: "xz",
  named: true,
  families: FAMILIES,
  other: OTHER_FAMILY,
  countryOrder: COUNTRY_ORDER,
  country: (cc) => metaOf(cc),
  purchaseMeta: (label) => ({ label }),

  async locations() {
    return (await query<{ key: string; title: string; dc_ref: string }>("SELECT key, title, dc_ref FROM locations WHERE datacenter='xzone' AND active AND dc_ref IS NOT NULL ORDER BY key")).map(toLoc);
  },
  async location(key) {
    const r = await queryOne<{ key: string; title: string; dc_ref: string }>("SELECT key, title, dc_ref FROM locations WHERE key=$1 AND datacenter='xzone' AND active AND dc_ref IS NOT NULL", [key]);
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
    const rows = await query<{ key: string; name: string }>("SELECT key, name FROM os_templates WHERE datacenter='xzone' AND active AND dc_ref IS NOT NULL");
    const allowed = (plan as unknown as { dc_data?: { os?: string[] } | null }).dc_data?.os; // ایمیج‌های همین محصول
    return rows
      .filter((o) => !Array.isArray(allowed) || allowed.includes(o.key))
      .map((o) => ({ key: o.key, name: o.name, fam: familyOfLabel(o.name) || OTHER_FAMILY.id, label: o.name }))
      .sort((a, b) => b.label.localeCompare(a.label, "en", { numeric: true })); // نسخه‌ی جدیدتر اول
  },
};

export function registerBuyXzone(bot: Bot<BotContext>) {
  registerRichBuy(bot, adapter);
}
