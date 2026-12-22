import { config, query, queryOne } from "@/core";
import { COUNTRIES, COUNTRY_BY_NAME, EXCLUDE_RE, familyOfLabel, flagOf, osKeyOf, prettyLabel } from "../cgi/geo";
import { randomHourlyPrice } from "../pricing";
import { arr, call } from "./http";
import { KNOWN_PLANS, PRICE_VERSION, knownPlan } from "./catalog";
/**
 * کاتالوگ X-ZoneServers (Reseller API) را می‌خواند و در جدول‌های ربات می‌ریزد (idempotent).
 *  - پلن‌ها: GET /products (فقط VPS)؛ غیرفعال و بدون قیمت، تا قیمت (تومان) از XZ_PRICES «نام=قیمت‌ساعتی,...» یا پنل ادمین.
 *    قیمت‌های X-Zone (pricing.*) قیمت «عمده‌فروشی» شماست و فقط برای نمایش/برآورد استفاده می‌شود.
 *  - سیستم‌عامل‌ها و لوکیشن‌ها: GET /products/{id}/schema (osImages، locationPricing). لوکیشنِ جدا endpoint ندارد.
 *  - فقط محصولاتی که دوره‌ی «hourly» دارند فروخته می‌شوند (ربات ساعتی صورتحساب می‌کند).
 */
const LEGACY_KEYS: Array<[RegExp, string]> = [[/^ubuntu 20\.04/i, "xz_ubuntu_2004"], [/^ubuntu 22\.04/i, "xz_ubuntu_2204"], [/^ubuntu 24\.04/i, "xz_ubuntu_2404"]];
const IMG_EXCLUDE = /(desktop|gpu|nvidia|cuda|minimal|windows)/i;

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
/** اولین عدد یک مقدار مثل «40 GB» یا 40 */
const numOf = (v: unknown): number => {
  if (typeof v === "number") return v;
  const m = /(\d+(?:\.\d+)?)/.exec(String(v ?? ""));
  return m ? Number(m[1]) : 0;
};
const firstDefined = (...v: unknown[]) => v.find((x) => x !== undefined && x !== null && x !== "");
export interface ProductInfo { id: string; name: string; cpu: number; ramMb: number; diskGb: number; hourly: string | null; monthly: string | null }
/** محصولات VPS از پاسخ GET /products (نام فیلدهای specs تحمل‌پذیر است؛ قیمت‌ها در pricing.hourly / pricing.monthly) */
export function parseProducts(j: Json): ProductInfo[] {
  return arr(j, "products", "items", "data")
    .filter((p) => p.id && /vps|virtual|cloud server/i.test(`${p.category ?? ""} ${p.type ?? ""} ${p.name ?? ""}`) && !/dedicated|bare|game|licen[cs]e|domain|colocation/i.test(`${p.category ?? ""} ${p.type ?? ""} ${p.name ?? ""}`))
    .map((p) => {
      // نام کلیدهای specs در API ثابت نیست (مثلاً ramGB / RAM / vCores) ← بدون حساسیت به حروف و جداکننده
      const sp: Json = Object.fromEntries(Object.entries((p.specs ?? {}) as Json).map(([k, v]) => [k.toLowerCase().replace(/[^a-z0-9]/g, ""), v]));
      const pr = (p.pricing ?? {}) as Json;
      const known = knownPlan(String(p.name ?? ""));
      const mbRaw = firstDefined(sp.rammb, sp.memorymb, p.ram_mb);
      const ramRaw = firstDefined(sp.ram, sp.memory, sp.ramgb, sp.memorygb, p.ram, p.memory);
      const ram = numOf(ramRaw);
      const ramMb = mbRaw != null ? numOf(mbRaw) : /mb/i.test(String(ramRaw)) && ram > 64 ? ram : /gb/i.test(String(ramRaw)) || (ram > 0 && ram <= 512) ? Math.round(ram * 1024) : ram;
      const diskRaw = firstDefined(sp.storage, sp.disk, sp.diskgb, sp.storagegb, sp.disksize, sp.diskspace, sp.ssd, sp.nvme, p.disk_gb, p.disk);
      const disk = numOf(diskRaw);
      const diskGb = /tb/i.test(String(diskRaw)) ? disk * 1000 : disk;
      const cpu = numOf(firstDefined(sp.cpu, sp.vcpu, sp.vcpus, sp.cores, sp.vcores, sp.cpucores, sp.cpucount, sp.vcpucount, p.vcpus, p.cpu));
      return {
        id: String(p.id), name: String(p.name ?? p.id),
        cpu: cpu || known?.cpu || 0,
        ramMb: ramMb || known?.ramMb || 0,
        diskGb: diskGb || known?.diskGb || 0,
        hourly: pr.hourly != null ? String(pr.hourly) : null, monthly: pr.monthly != null ? String(pr.monthly) : null,
      };
    });
}

export interface LocationInfo { value: string; name: string; flag: string; cc: string; soldOut: boolean; productIds: string[] | null }

/** نام انگلیسی کشور (Intl) ← کد ISO؛ برای تشخیص کشورِ لوکیشن‌ها از «نام» */
let NAME_TO_CC: Map<string, string> | null = null;
function nameToCc(): Map<string, string> {
  if (NAME_TO_CC) return NAME_TO_CC;
  const m = new Map<string, string>(Object.entries(COUNTRY_BY_NAME));
  try {
    const dn = new Intl.DisplayNames(["en"], { type: "region" });
    for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      const n = dn.of(code);
      if (n && n !== code) m.set(n.toLowerCase(), code.toLowerCase());
    }
  } catch { /* ICU ندارد */ }
  for (const [k, v] of Object.entries({ usa: "us", uk: "gb", "united arab emirates": "ae", uae: "ae", czechia: "cz", "czech republic": "cz", holland: "nl", "hong kong": "hk" })) m.set(k, v);
  return (NAME_TO_CC = m);
}
/** کشورِ یک لوکیشن از نام/مقدار: نام کشور داخل متن («Frankfurt, Germany»)، یا پیشوند دو‌حرفی مقدار (de1، us-dallas) */
export function ccOfLocation(value: string, name: string): string {
  const map = nameToCc();
  const text = `${name} ${value}`.toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ");
  const exact = map.get(name.trim().toLowerCase()) ?? map.get(value.toLowerCase().replace(/[-_]+/g, " "));
  if (exact) return exact;
  for (const [n, cc] of [...map.entries()].sort((x, y) => y[0].length - x[0].length)) if (n.length >= 3 && new RegExp(`(^| )${n}( |$)`).test(text)) return cc;
  const pre = /^([a-z]{2})(?:[\d_-]|$)/.exec(value.toLowerCase());
  return pre && (COUNTRIES[pre[1]!] || nameToCc().size > 30) ? pre[1]! : "xx";
}

/** لوکیشن‌ها از locationPricing شِمای محصولات (productId ← schema) */
export function parseLocations(schemas: Array<{ productId: string; schema: Json }>): LocationInfo[] {
  const by = new Map<string, LocationInfo & { _avail: Set<string>; _all: Set<string> }>();
  for (const { productId, schema } of schemas) {
    for (const l of arr(schema, "locationPricing", "locations")) {
      if (!l.value) continue;
      const value = String(l.value);
      const name = String(l.name ?? value);
      const cc = ccOfLocation(value, name);
      const cur = by.get(value) ?? { value, name, flag: cc === "xx" ? "🌐" : flagOf(cc), cc, soldOut: true, productIds: [], _avail: new Set<string>(), _all: new Set<string>() };
      cur._all.add(productId);
      if (l.available !== false) cur._avail.add(productId);
      by.set(value, cur);
    }
  }
  return [...by.values()].map(({ _avail, _all, ...l }) => ({ ...l, productIds: [..._avail], soldOut: _avail.size === 0 }));
}

/** کلید کوتاه لوکیشن (xz_<cc>_<نام>)؛ کشور از خود کلید خوانده می‌شود و طول برای callback_data امن است */
export function xzLocKey(cc: string, value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  let h = 0;
  for (const ch of value) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `xz_${cc}_${slug.length <= 12 ? slug : `${slug.slice(0, 8)}-${h.toString(36).slice(0, 3)}`}`;
}
export const ccOfXzKey = (key: string): string => key.split("_")[1] ?? "xx";

export interface OsEntry { key: string; label: string; image: string; fam: string }
/** ایمیج‌های یک محصول ← سیستم‌عامل‌های قابل فروش */
export function osEntries(images: Json[]): OsEntry[] {
  const out: OsEntry[] = [];
  for (const i of images) {
    const image = String(i.name ?? "");
    if (!image || i.orderable === false || IMG_EXCLUDE.test(image) || EXCLUDE_RE.test(image)) continue;
    const label = prettyLabel(image).replace(/\b(amd64|x86[ _-]?64|x64|cloud|image)\b/gi, " ").replace(/\s+/g, " ").trim();
    const fam = familyOfLabel(label);
    if (!fam) continue;
    out.push({ key: LEGACY_KEYS.find(([re]) => re.test(label))?.[1] ?? osKeyOf(label, "xz"), label, image, fam });
  }
  return out;
}

export interface SeedOpts { prices?: Record<string, number>; randomPrices?: boolean; rnd?: () => number }
export interface SeedResult {
  plans: { created: number; activated: number; random: number; list: ProductInfo[]; fixed: number; missing: string[] };
  os: { upserted: number; disabled: number };
  locations: { active: string[]; skipped: string[] };
}

export async function seedCatalog(opts: SeedOpts = {}): Promise<SeedResult> {
  const prices = opts.prices ?? parsePrices(process.env.XZ_PRICES);
  const randomPrices = opts.randomPrices ?? process.env.XZ_RANDOM_PRICES === "1";
  const all = parseProducts(await call("GET", "/products"));

  // شِمای هر محصول (یک درخواست برای هر محصول): دوره‌های فروش، ایمیج‌ها، لوکیشن‌ها
  const schemas: Array<{ productId: string; schema: Json }> = [];
  const osByProduct = new Map<string, OsEntry[]>();
  const allOs = new Map<string, OsEntry>();
  const products: ProductInfo[] = [];
  for (const p of all) {
    const schema = (await call("GET", `/products/${p.id}/schema`)) as Json;
    const cycles = arr(schema, "billingCycles").map((c) => String(typeof c === "string" ? c : c?.value ?? c?.id ?? c?.name ?? "").toLowerCase());
    if (cycles.length && !cycles.includes("hourly")) continue; // دوره‌ی ساعتی ندارد ← فروش در این ربات ممکن نیست
    products.push(p);
    schemas.push({ productId: p.id, schema });
    const list = osEntries(arr(schema, "osImages", "os_images"));
    osByProduct.set(p.id, list);
    for (const o of list) if (!allOs.has(o.key)) allOs.set(o.key, o);
  }
  const locs = parseLocations(schemas);
  const sellable = locs.filter((l) => !l.soldOut && (!config.xzone.locations.length || config.xzone.locations.includes(l.value)));
  const haveLocInfo = locs.length > 0;

  let created = 0, activated = 0, random = 0, fixed = 0;
  for (const p of products) {
    type PlanRow = { id: number; hourly_price: number; dc_data: { priceVer?: number } | null };
    let row = await queryOne<PlanRow>("SELECT id, hourly_price, dc_data FROM plans WHERE datacenter='xzone' AND dc_ref=$1", [p.id]);
    if (!row) {
      row = (await queryOne<PlanRow>(
        `INSERT INTO plans (name, cpu, ram_gb, ram_mb, disk_gb, hourly_price, active, datacenter, dc_ref)
         VALUES ($1,$2,$3,$4,$5,0,FALSE,'xzone',$6) RETURNING id, hourly_price, dc_data`,
        [p.name, p.cpu, Math.max(1, Math.round(p.ramMb / 1024)), p.ramMb, p.diskGb, p.id],
      ))!;
      created++;
    }
    const where = haveLocInfo ? locs.filter((l) => l.productIds?.includes(p.id) ?? false).map((l) => l.value) : null;
    const known = knownPlan(p.name);
    // قیمت ثابت یک‌بار (برای هر PRICE_VERSION) روی قیمت قبلی هم می‌نشیند؛ بعد از آن ویرایش ادمین حفظ می‌شود
    const applyKnown = !!known && (row.hourly_price === 0 || row.dc_data?.priceVer !== PRICE_VERSION);
    const priceVer = known ? PRICE_VERSION : row.dc_data?.priceVer;
    // مشخصات صفرِ ثبت‌شده از اجرای قبلی اصلاح می‌شود (مقدار صحیحِ موجود دست نمی‌خورد، مگر هنگام اعمال جدول ثابت)
    await query(
      `UPDATE plans SET
         cpu = CASE WHEN $2::int > 0 AND ($5 OR COALESCE(cpu,0) = 0) THEN $2::int ELSE cpu END,
         ram_gb = CASE WHEN $3::int > 0 AND ($5 OR COALESCE(ram_mb,0) = 0) THEN GREATEST(1, ROUND($3::int / 1024.0))::int ELSE ram_gb END,
         ram_mb = CASE WHEN $3::int > 0 AND ($5 OR COALESCE(ram_mb,0) = 0) THEN $3::int ELSE ram_mb END,
         disk_gb = CASE WHEN $4::int > 0 AND ($5 OR COALESCE(disk_gb,0) = 0) THEN $4::int ELSE disk_gb END,
         dc_data = $6::jsonb
       WHERE id=$1`,
      [row.id, Math.round(p.cpu), Math.round(p.ramMb), Math.round(p.diskGb), applyKnown,
        JSON.stringify({ locations: where, os: (osByProduct.get(p.id) ?? []).map((o) => o.key), priceVer })],
    );
    if (!applyKnown && row.hourly_price !== 0) continue; // قیمت ثبت‌شده (ادمین) بازنویسی نمی‌شود
    const explicit = prices[p.name]; // XZ_PRICES بر جدول ثابت مقدم است
    const price = explicit ?? known?.hourly ?? (randomPrices ? randomHourlyPrice({ cores: p.cpu, ramMb: p.ramMb, diskGb: p.diskGb }, opts.rnd) : 0);
    const monthly = explicit === undefined && known ? known.monthly : price * 720;
    if (price > 0) {
      await query("UPDATE plans SET hourly_price=$2, monthly_price=$3, active=TRUE WHERE id=$1", [row.id, price, monthly]);
      activated++;
      if (explicit === undefined && known) fixed++;
      else if (explicit === undefined) random++;
    }
  }

  for (const o of allOs.values()) {
    await query(
      `INSERT INTO os_templates (key, name, osid, active, datacenter, dc_ref) VALUES ($1,$2,0,TRUE,'xzone',$3)
       ON CONFLICT (key) DO UPDATE SET dc_ref=EXCLUDED.dc_ref, name=EXCLUDED.name, active=TRUE`,
      [o.key, o.label, o.image],
    );
  }
  const disabled = (await query("UPDATE os_templates SET active=FALSE WHERE datacenter='xzone' AND key <> ALL($1) AND active RETURNING key", [[...allOs.keys()]])).length;

  const active: string[] = [];
  const skipped: string[] = locs.filter((l) => !sellable.includes(l)).map((l) => l.value);
  for (const l of sellable) {
    const title = `${l.flag} ${l.name}`;
    await query(
      `INSERT INTO locations (key, title, serid, active, datacenter, dc_ref) VALUES ($1,$2,0,TRUE,'xzone',$3)
       ON CONFLICT (key) DO UPDATE SET title=EXCLUDED.title, dc_ref=EXCLUDED.dc_ref`,
      [xzLocKey(l.cc, l.value), title, l.value],
    );
    active.push(`${title} (${l.value})`);
  }
  return { plans: { created, activated, random, list: products, fixed, missing: KNOWN_PLANS.filter((k) => !products.some((p) => knownPlan(p.name) === k)).map((k) => k.name) }, os: { upserted: allOs.size, disabled }, locations: { active, skipped } };
}
