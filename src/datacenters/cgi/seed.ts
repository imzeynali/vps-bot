import { config, query, queryOne } from "@/core";
import { TRAFFIC_GB_BY_SPEC, specKey } from "./tiers";
import { call } from "./http";
import { COUNTRIES, EXCLUDE_RE, LEGACY_CODES, buildTitles, ccOfCode, familyOfImage, osKeyOf, prettyImage, splitMapValue } from "./geo";

/**
 * کاتالوگ CGI را از خود API می‌خواند و در جدول‌های ربات می‌ریزد (idempotent؛ چندبار اجرا امن است).
 * پلن‌ها و OSها با «نام» ذخیره می‌شوند (hostvds-1، Ubuntu-24.04-amd64) تا در هر ریجن به شناسه‌ی همان ریجن وصل شوند.
 *  - پلن‌ها: همه‌ی فلورها ساخته می‌شوند؛ فقط hostvds-1/2/4 فعال و قیمت‌دار می‌شوند (و فقط اگر هنوز قیمت ندارند)
 *  - سیستم‌عامل‌ها: Ubuntu 20/22/24 با کلیدهای قدیمی + همه‌ی ایمیج‌های عمومیِ Debian/AlmaLinux/Rocky/CentOS/Fedora/سایر (ویندوز و ایمیج‌های آماده‌ی پنل رد می‌شوند)
 *  - لوکیشن‌ها: هر کد در CGI_REGION_MAP یک لوکیشن است، مثل  fi=eu-north3,lv=eu-north1,lv2=eu-north1b,us=us-east:Dallas
 *    (کد = کشور + شماره‌ی اختیاری؛ ریجن[:شهر]). کدهای قدیمی paris/nl/lv/fi همیشه وجود دارند (بدون نگاشت = غیرفعال).
 */
interface Flavor { id: string; name: string; vcpus: number; ram: number; disk: number }
interface Image { id: string; name: string; status: string }

/** قیمت‌های اولیه‌ی فروش (تومان). ماهانه = ساعتی × ۷۲۰. بعداً از پنل مدیریت قابل تغییر است. */
/**
 * پلن‌های burstable (خانواده‌ی hostvds-*؛ highload-* و بقیه شامل نمی‌شوند) تا ۴ هسته.
 * کلید = «هسته-رم(GB)-دیسک(GB)» (نام فلور در ریجن‌ها فرق می‌کند، مشخصات ثابت است)؛ مقدار = قیمت ماهانه‌ی فروش (تومان).
 * ساعتی = ماهانه ÷ ۷۲۰ (گرد). فلورِ burstable با مشخصاتی که اینجا نیست ساخته می‌شود ولی غیرفعال و بدون قیمت می‌ماند.
 */
export const BURST_MAX_CORES = 4;
export const BURST_MONTHLY: Record<string, number> = {
  "1-1-10": 1_015_200,
  "1-2-20": 1_526_400,
  "1-4-30": 2_258_000,
  "2-4-40": 3_571_200,
  "2-8-50": 4_144_000,
  "2-8-80": 8_064_000,
  "3-8-80": 11_088_000,
};
const isBurstable = (f: Flavor) => /^hostvds-/i.test(f.name) && f.vcpus <= BURST_MAX_CORES;
const burstMonthly = (f: Flavor): number | undefined => (isBurstable(f) ? BURST_MONTHLY[`${f.vcpus}-${Math.max(1, Math.round(f.ram / 1024))}-${f.disk}`] : undefined);

const OS_RULES: Array<{ image: string; key: string; name: string }> = [
  { image: "Ubuntu-20.04-amd64", key: "cg_ubuntu_2004", name: "UBUNTU 20" },
  { image: "Ubuntu-22.04-amd64", key: "cg_ubuntu_2204", name: "UBUNTU 22" },
  { image: "Ubuntu-24.04-amd64", key: "cg_ubuntu_2404", name: "UBUNTU 24" },
];

/** لوکیشن‌های قدیمی که همیشه ساخته می‌شوند (بدون نگاشت غیرفعال می‌مانند) */
export const CGI_LOCATIONS = LEGACY_CODES.map((code) => ({ code, key: `cgi_${code}` }));

/** "paris=eu-west3,nl=eu-west1" ← { paris: "eu-west3", nl: "eu-west1" } */
export function parseRegionMap(s: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (s ?? "").split(",")) {
    const [k, v] = part.split("=").map((x) => x.trim());
    // ریجن[:شهر] — شهر اختیاری و فقط برای عنوان لوکیشن است
    if (k && v && /^[\w-]+(:[A-Za-z][A-Za-z .-]{0,30})?$/.test(v) && ccOfCode(k.toLowerCase())) out[k.toLowerCase()] = v;
  }
  return out;
}

/**
 * ترافیک (گیگابایت) از extra_specs فلور OpenStack: کلیدی که «traffic» یا «transfer» دارد؛ مقدار عدد با واحد اختیاری (GB/TB/MB).
 * بدون واحد: اگر کلید شامل tb/mb باشد همان، وگرنه گیگابایت. «unlimited» ← -1. پیدا نشد ← null (حدس نمی‌زنیم).
 */
export function trafficFromSpecs(specs: Record<string, unknown> | null | undefined): number | null {
  for (const [k, raw] of Object.entries(specs ?? {})) {
    if (!/traffic|transfer/i.test(k)) continue;
    const v = String(raw).trim();
    if (/^(unlimited|inf|infinite|نامحدود)/i.test(v)) return -1;
    const m = /^([\d.]+)\s*(tb|tib|t|gb|gib|g|mb|mib|m)?$/i.exec(v);
    if (!m) continue;
    const n = Number(m[1]);
    const unit = (m[2] ?? (/tb/i.test(k) ? "tb" : /mb/i.test(k) ? "mb" : "gb")).toLowerCase();
    const gb = unit.startsWith("t") ? n * 1024 : unit.startsWith("m") ? n / 1024 : n;
    if (Number.isFinite(gb) && gb > 0) return Math.round(gb);
  }
  return null;
}

export interface SeedResult {
  plans: { created: number; activated: number; renamed: number };
  /** ترافیک پلن‌ها از extra_specs فلور CGI: تعداد پلنِ دارای ترافیک و نمونه‌ی کلیدهای extra_specs (برای عیب‌یابی) */
  traffic: { found: number; total: number; keys: string[] };
  os: { upserted: number; disabled: number };
  locations: { active: string[]; inactive: string[] };
}

/**
 * opts.force: قیمت‌های burstable را حتی اگر قبلاً ثبت شده باشند به مقدار جدول بالا برمی‌گرداند.
 * opts.bandwidth (پیش‌فرض true): برای سرعت پورت پیش‌فرض (CGI_DEFAULT_MBPS) ردیف bandwidth_prices هم می‌سازد تا پلن در منوی خرید دیده شود.
 */
export async function seedCatalog(regionMap: Record<string, string> = parseRegionMap(process.env.CGI_REGION_MAP), opts: { force?: boolean; bandwidth?: boolean } = {}): Promise<SeedResult> {
  const withBandwidth = opts.bandwidth !== false;
  // جدول قیمت burstable یک‌بار (هر بار که جدول تغییر کند) روی قیمت‌های قبلی اعمال می‌شود؛ بعدش تغییرهای ادمین (/setbw) حفظ می‌شود
  const SIG_KEY = "cgi_burst_prices_sig", sig = JSON.stringify(BURST_MONTHLY);
  const stored = (await queryOne<{ value: string }>("SELECT value FROM settings WHERE key=$1", [SIG_KEY]))?.value;
  const force = !!opts.force || stored !== sig;
  // ── پلن‌ها (فلورها از ریجن پیش‌فرض؛ نام‌ها در همه‌ی ریجن‌ها یکسان است) ──
  const fl = (await call<{ flavors: Array<Record<string, any>> }>("compute", "GET", "/flavors/detail")).json.flavors;
  const flavors: Flavor[] = fl
    .filter((f) => f["os-flavor-access:is_public"] !== false && f.disk > 0)
    .map((f) => ({ id: f.id, name: f.name, vcpus: f.vcpus, ram: f.ram, disk: f.disk }))
    .sort((a, b) => a.ram - b.ram || a.vcpus - b.vcpus);

  // ترافیک هر فلور از extra_specs (inline در /flavors/detail با میکروورژن جدید، وگرنه درخواست جداگانه‌ی هر فلور)
  const specsOf = new Map<string, Record<string, unknown>>();
  for (const f of fl) {
    let sp = f.extra_specs as Record<string, unknown> | undefined;
    if (!sp) sp = (await call<{ extra_specs?: Record<string, unknown> }>("compute", "GET", `/flavors/${f.id}/os-extra_specs`).catch(() => null))?.json.extra_specs;
    if (sp) specsOf.set(f.name, sp);
  }
  const specKeys = [...new Set([...specsOf.values()].flatMap((x) => Object.keys(x)))].sort();
  let trafficFound = 0;

  let created = 0, activated = 0, renamed = 0;
  for (const f of flavors) {
    // ردیف‌های قدیمی که با شناسه (UUID) ساخته شده بودند ← تبدیل به نام
    const old = await query("UPDATE plans SET dc_ref=$1, name=CASE WHEN name LIKE '%C / %' THEN $1 ELSE name END WHERE datacenter='cgi' AND dc_ref=$2 RETURNING id", [f.name, f.id]);
    renamed += old.length;
    let plan = await queryOne<{ id: number; hourly_price: number }>("SELECT id, hourly_price FROM plans WHERE datacenter='cgi' AND dc_ref=$1", [f.name]);
    if (!plan) {
      const ramGb = Math.max(1, Math.round(f.ram / 1024));
      plan = (await queryOne<{ id: number; hourly_price: number }>(
        `INSERT INTO plans (name, cpu, ram_gb, ram_mb, disk_gb, hourly_price, active, datacenter, dc_ref)
         VALUES ($1,$2,$3,$4,$5,0,FALSE,'cgi',$1) RETURNING id, hourly_price`,
        [f.name, f.vcpus, ramGb, f.ram, f.disk],
      ))!;
      created++;
    }
    // ترافیک: جدول ثابت مشخصات (tiers.ts) اولویت دارد، وگرنه extra_specs فلور
    const tr = TRAFFIC_GB_BY_SPEC[specKey(f.vcpus, Math.max(1, Math.round(f.ram / 1024)), f.disk)] ?? trafficFromSpecs(specsOf.get(f.name));
    if (tr !== null) {
      trafficFound++;
      await query("UPDATE plans SET dc_data = COALESCE(dc_data,'{}'::jsonb) || jsonb_build_object('traffic_gb', $2::int) WHERE id=$1", [plan.id, tr]);
    }
    const monthly = burstMonthly(f);
    if (monthly) {
      const hourly = Math.round(monthly / 720);
      if (force || plan.hourly_price === 0) {
        await query("UPDATE plans SET hourly_price=$2, monthly_price=$3, active=TRUE WHERE id=$1", [plan.id, hourly, monthly]);
        activated++;
      }
      // قیمت سرعت پورت پیش‌فرض (منوی خرید از bandwidth_prices می‌خواند)؛ بدون force قیمتی که ادمین گذاشته دست نمی‌خورد
      if (withBandwidth) await query(
        `INSERT INTO bandwidth_prices (plan_id, mbps, hourly_price, monthly_price, active) VALUES ($1,$2,$3,$4,TRUE)
         ON CONFLICT (plan_id, mbps) DO ${force ? "UPDATE SET hourly_price=EXCLUDED.hourly_price, monthly_price=EXCLUDED.monthly_price, active=TRUE" : "NOTHING"}`,
        [plan.id, config.cgi.defaultMbps, hourly, monthly],
      );
    }
  }

  // ── سیستم‌عامل‌ها ──
  const imgs = (await call<{ images: Image[] }>("image", "GET", "/v2/images", { query: { limit: "200" } })).json.images ?? [];
  const pub = imgs.filter((i) => i.status === "active" && ((i as { visibility?: string }).visibility ?? "public") === "public");
  let upserted = 0;
  const keep: string[] = [];
  const put = async (key: string, name: string, image: string) => {
    await query(
      `INSERT INTO os_templates (key, name, osid, active, datacenter, dc_ref) VALUES ($1,$2,0,TRUE,'cgi',$3)
       ON CONFLICT (key) DO UPDATE SET dc_ref=EXCLUDED.dc_ref, name=EXCLUDED.name, active=TRUE`,
      [key, name, image],
    );
    keep.push(key);
    upserted++;
  };
  for (const rule of OS_RULES) if (pub.some((i) => i.name === rule.image)) await put(rule.key, rule.name, rule.image);
  const legacyImages = new Set(OS_RULES.map((r) => r.image));
  for (const img of pub) {
    if (legacyImages.has(img.name) || EXCLUDE_RE.test(img.name) || !familyOfImage(img.name)) continue;
    await put(osKeyOf(img.name), prettyImage(img.name), img.name);
  }
  const disabled = (await query("UPDATE os_templates SET active=FALSE WHERE datacenter='cgi' AND key <> ALL($1) AND active RETURNING key", [keep])).length;

  // ── لوکیشن‌ها: کدهای قدیمی + هر کد نگاشت‌شده (کشور شناخته‌شده) ──
  const codes = [...new Set<string>([...LEGACY_CODES, ...Object.keys(regionMap).filter((c) => ccOfCode(c))])];
  const titles = buildTitles(codes.map((code) => ({ code, city: regionMap[code] ? splitMapValue(regionMap[code]!).city : undefined })));
  const active: string[] = [];
  const inactive: string[] = [];
  for (const code of codes) {
    const key = `cgi_${code}`;
    const region = regionMap[code] ? splitMapValue(regionMap[code]!).region : null;
    await query(
      `INSERT INTO locations (key, title, serid, active, datacenter, dc_ref) VALUES ($1,$2,0,$3,'cgi',$4)
       ON CONFLICT (key) DO UPDATE SET title=EXCLUDED.title,
         dc_ref=COALESCE($4, locations.dc_ref),
         active=CASE WHEN COALESCE($4, locations.dc_ref) IS NULL THEN FALSE ELSE locations.active OR $3 END`,
      [key, titles[code], !!region, region],
    );
    const r = await queryOne<{ active: boolean; dc_ref: string | null }>("SELECT active, dc_ref FROM locations WHERE key=$1", [key]);
    (r?.active && r.dc_ref ? active : inactive).push(`${titles[code]}${r?.dc_ref ? ` (${r.dc_ref})` : ""}`);
  }
  await query("UPDATE locations SET active=FALSE WHERE datacenter='cgi' AND key='cgi1'"); // لوکیشن عمومی نسخه‌ی قبل
  await query("INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [SIG_KEY, sig]);
  void config; void COUNTRIES;
  return { plans: { created, activated, renamed }, traffic: { found: trafficFound, total: flavors.length, keys: specKeys.slice(0, 30) }, os: { upserted, disabled }, locations: { active, inactive } };
}
