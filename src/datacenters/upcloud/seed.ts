import { config, query, queryOne } from "@/core";
import { COUNTRIES, OTHER_RE, osKeyOf } from "../cgi/geo";
import { call, listIn } from "./http";
import { ccOfZone } from "./geo";

/**
 * کاتالوگ UpCloud را از API می‌خواند و در جدول‌های ربات می‌ریزد (idempotent).
 *  - پلن‌ها: همه‌ی پلن‌های GET /plan (GPU و custom حذف). قیمت (تومان) به ترتیب: UPCLOUD_PRICES «نام=قیمت‌ساعتی,...» ← (اگر randomPrices) قیمت
 *    تصادفیِ جایگزین متناسب با مشخصات ← وگرنه پلن غیرفعال می‌ماند تا ادمین قیمت بدهد. قیمتِ ثبت‌شده هرگز بازنویسی نمی‌شود.
 *  - سیستم‌عامل‌ها: همه‌ی تمپلیت‌های عمومیِ لینوکس (Ubuntu/Debian/AlmaLinux/Rocky/CentOS/Fedora/…؛ ویندوز، NVIDIA/CUDA، کنترل‌پنل و RHEL/SLES رد می‌شوند).
 *    اندازه‌ی تمپلیت (GB) در os_templates.osid ذخیره می‌شود تا فقط روی پلن‌هایی با دیسک کافی نمایش داده شود.
 *  - لوکیشن‌ها: همه‌ی زون‌های عمومی (یا فقط UPCLOUD_ZONES)؛ کشور از روی پیشوند زون (fi-hel1 ← فنلاند).
 */
const UBUNTU = [
  { re: /ubuntu[^0-9]*20\.04/i, key: "up_ubuntu_2004", name: "UBUNTU 20" },
  { re: /ubuntu[^0-9]*22\.04/i, key: "up_ubuntu_2204", name: "UBUNTU 22" },
  { re: /ubuntu[^0-9]*24\.04/i, key: "up_ubuntu_2404", name: "UBUNTU 24" },
];

export function parsePrices(s: string | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of (s ?? "").split(",")) {
    const i = part.lastIndexOf("=");
    const k = part.slice(0, i).trim();
    const v = Number(part.slice(i + 1));
    if (i > 0 && k && Number.isInteger(v) && v > 0) out[k] = v;
  }
  return out;
}

type Json = Record<string, any>;
export interface PlanInfo { name: string; cores: number; ramMb: number; diskGb: number; tier: string; zones?: string[] }
/** پلن‌های عادی از GET /plan (مقادیر عددی در UpCloud رشته هستند) */
export function parsePlans(j: Json): PlanInfo[] {
  return listIn(j, "plans", "plan")
    .filter((p) => p.name && !/^gpu|custom/i.test(String(p.name)))
    .map((p): PlanInfo => {
      const zones = listIn({ x: p.zones }, "x", "zone").map(String); // پلن فقط در این زون‌ها فروخته می‌شود (خالی = نامشخص)
      return { name: String(p.name), cores: Number(p.core_number) || 0, ramMb: Number(p.memory_amount) || 0, diskGb: Number(p.storage_size) || 0, tier: String(p.storage_tier ?? ""), ...(zones.length ? { zones } : {}) };
    })
    .filter((p) => p.cores > 0 && p.ramMb > 0 && p.diskGb > 0);
}

export interface ZoneInfo { id: string; description: string }
export function parseZones(j: Json): ZoneInfo[] {
  return listIn(j, "zones", "zone").filter((z) => z.id && z.public !== "no").map((z) => ({ id: String(z.id), description: String(z.description ?? z.id) }));
}

// ───────── قیمت تصادفی (جایگزین موقت) ─────────
/** قیمت ساعتی (تومان) متناسب با مشخصات × ضریب تصادفی ۰٫۹ تا ۱٫۲۵؛ گرد‌شده به ۱۰ تومان. فقط جایگزین موقت است: قیمت واقعی را از پنل ادمین بگذارید. */
export function randomPrice(p: PlanInfo, rnd: () => number = Math.random): number {
  const base = p.cores * 1500 + (p.ramMb / 1024) * 1000 + p.diskGb * 15;
  return Math.max(100, Math.round((base * (0.9 + rnd() * 0.35)) / 10) * 10);
}

// ───────── سیستم‌عامل از تمپلیت‌ها ─────────
const T_EXCLUDE = /(windows|nvidia|cuda|gpu|desktop|minimal|plesk|cpanel|wordpress|lamp|lemp|docker|kubernetes|k3s|rhel|red hat|sles|enterprise|marketplace|arm64|aarch64)/i;
export interface TemplateInfo { uuid: string; title: string; label: string; fam: string; sizeGb: number }
/** «Ubuntu Server 24.04 LTS (Noble Numbat)» ← «Ubuntu 24.04 LTS» */
export function prettyTemplate(title: string): string {
  return title.replace(/\([^)]*\)/g, " ").replace(/\bserver\b/gi, " ").replace(/\s+/g, " ").trim();
}
export function familyOfTemplate(label: string): string {
  const l = label.toLowerCase();
  for (const f of ["ubuntu", "debian", "alma", "rocky", "centos", "fedora"]) if (l.startsWith(f)) return f;
  return OTHER_RE.test(label) ? "other" : "";
}
/** تمپلیت‌های قابل فروش؛ در حالت userdata فقط cloud-init (user_data فقط روی آن‌ها اجرا می‌شود) */
export function parseTemplates(j: Json, mode: "userdata" | "api" = config.upcloud.passwordMode): TemplateInfo[] {
  const seen = new Set<string>();
  const out: TemplateInfo[] = [];
  for (const t of listIn(j, "storages", "storage")) {
    const title = String(t.title ?? "");
    if (!t.uuid || !title || (t.access && t.access !== "public") || (t.type && t.type !== "template") || (t.state && t.state !== "online")) continue;
    if (T_EXCLUDE.test(title)) continue;
    if (mode === "userdata" && t.template_type && t.template_type !== "cloud-init") continue;
    const label = prettyTemplate(title);
    const fam = familyOfTemplate(label);
    if (!fam || seen.has(label)) continue;
    seen.add(label);
    out.push({ uuid: String(t.uuid), title, label, fam, sizeGb: Math.ceil(Number(t.size) || 0) });
  }
  return out;
}
const LEGACY_KEYS: Array<[RegExp, string]> = [[/^ubuntu 20\.04 lts$/i, "up_ubuntu_2004"], [/^ubuntu 22\.04 lts$/i, "up_ubuntu_2204"], [/^ubuntu 24\.04 lts$/i, "up_ubuntu_2404"]];
const osKey = (t: TemplateInfo) => LEGACY_KEYS.find(([re]) => re.test(t.label))?.[1] ?? osKeyOf(t.label, "up");

export interface SeedOpts { prices?: Record<string, number>; randomPrices?: boolean; rnd?: () => number; planFilter?: string }
export interface SeedResult {
  plans: { created: number; activated: number; random: number; list: PlanInfo[]; filteredOut: number; deactivated: number };
  os: { upserted: number; disabled: number };
  locations: { active: string[]; missing: string[] };
}

export async function seedCatalog(opts: SeedOpts = {}): Promise<SeedResult> {
  const prices = opts.prices ?? parsePrices(process.env.UPCLOUD_PRICES);
  const randomPrices = opts.randomPrices ?? process.env.UPCLOUD_RANDOM_PRICES === "1";
  const allPlans = parsePlans(await call("GET", "/plan"));
  // فیلتر نام پلن (مثلاً ^STARTER-): فقط پلن‌های مطابق وارد می‌شوند
  const filterSrc = (opts.planFilter ?? config.upcloud.planFilter).trim();
  let filterRe: RegExp | null = null;
  if (filterSrc) {
    try { filterRe = new RegExp(filterSrc, "i"); } catch { throw new Error(`UPCLOUD_PLAN_FILTER یک regex معتبر نیست: ${filterSrc}`); }
  }
  const plans = filterRe ? allPlans.filter((p) => filterRe!.test(p.name)) : allPlans;
  if (filterRe && plans.length === 0) throw new Error(`هیچ پلنی با فیلتر «${filterSrc}» پیدا نشد (${allPlans.length} پلن در حساب)`);
  // پلن‌های قبلاً واردشده که دیگر در فیلتر نیستند از منو برداشته می‌شوند (ردیف‌شان برای سرویس‌های موجود می‌ماند)
  // (علامت off در dc_data: برداشتنِ ما، نه ادمین ← با برداشتن فیلتر همان‌ها دوباره فعال می‌شوند)
  const deactivated = (await query("UPDATE plans SET active=FALSE, dc_data = COALESCE(dc_data,'{}'::jsonb) || '{\"off\":true}'::jsonb WHERE datacenter='upcloud' AND active AND NOT (dc_ref = ANY($1)) RETURNING id", [plans.map((p) => p.name)])).length;
  let created = 0, activated = 0, random = 0;
  for (const p of plans) {
    let row = await queryOne<{ id: number; hourly_price: number; off?: boolean }>("SELECT id, hourly_price, (dc_data->>'off') = 'true' AS off FROM plans WHERE datacenter='upcloud' AND dc_ref=$1", [p.name]);
    if (!row) {
      row = (await queryOne<{ id: number; hourly_price: number }>(
        `INSERT INTO plans (name, cpu, ram_gb, ram_mb, disk_gb, hourly_price, active, datacenter, dc_ref)
         VALUES ($1,$2,$3,$4,$5,0,FALSE,'upcloud',$1) RETURNING id, hourly_price`,
        [p.name, p.cores, Math.max(1, Math.round(p.ramMb / 1024)), p.ramMb, p.diskGb],
      ))!;
      created++;
    }
    // زون‌های پلن را به‌روز کن و علامت off را بردار؛ اگر قبلاً فقط به‌خاطر فیلتر برداشته شده بود و قیمت دارد دوباره فعالش کن
    await query("UPDATE plans SET dc_data = (COALESCE(dc_data,'{}'::jsonb) - 'off') || $2::jsonb, active = (active OR ($3 AND hourly_price > 0)) WHERE id=$1", [row.id, JSON.stringify({ zones: p.zones ?? null }), row.off === true]);
    if (row.hourly_price !== 0) continue; // قیمت ثبت‌شده (ادمین) هرگز بازنویسی نمی‌شود
    const explicit = prices[p.name];
    const price = explicit ?? (randomPrices ? randomPrice(p, opts.rnd) : 0);
    if (price > 0) {
      await query("UPDATE plans SET hourly_price=$2, monthly_price=$3, active=TRUE WHERE id=$1", [row.id, price, price * 720]);
      activated++;
      if (explicit === undefined) random++;
    }
  }

  const templates = parseTemplates(await call("GET", "/storage/template"));
  const keep: string[] = [];
  for (const t of templates) {
    keep.push(osKey(t));
    await query(
      `INSERT INTO os_templates (key, name, osid, active, datacenter, dc_ref) VALUES ($1,$2,$3,TRUE,'upcloud',$4)
       ON CONFLICT (key) DO UPDATE SET dc_ref=EXCLUDED.dc_ref, name=EXCLUDED.name, osid=EXCLUDED.osid, active=TRUE`,
      [osKey(t), t.label, t.sizeGb, t.uuid],
    );
  }
  const disabled = (await query("UPDATE os_templates SET active=FALSE WHERE datacenter='upcloud' AND key <> ALL($1) AND active RETURNING key", [keep])).length;

  const zones = parseZones(await call("GET", "/zone"));
  const wanted = config.upcloud.zones.length ? config.upcloud.zones : zones.map((z) => z.id);
  const active: string[] = [];
  const missing: string[] = [];
  for (const id of wanted) {
    const z = zones.find((x) => x.id === id);
    if (!z) { missing.push(id); continue; }
    const title = `${COUNTRIES[ccOfZone(id)]?.flag ?? "🌍"} ${z.description}`;
    await query(
      `INSERT INTO locations (key, title, serid, active, datacenter, dc_ref) VALUES ($1,$2,0,TRUE,'upcloud',$3)
       ON CONFLICT (key) DO UPDATE SET title=EXCLUDED.title, dc_ref=EXCLUDED.dc_ref`,
      [`up_${id}`, title, id],
    );
    active.push(`${title} (${id})`);
  }
  return { plans: { created, activated, random, list: plans, filteredOut: allPlans.length - plans.length, deactivated }, os: { upserted: keep.length, disabled }, locations: { active, missing } };
}
