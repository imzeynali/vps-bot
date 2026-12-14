import { config, query, queryOne } from "@/core";
import { EXCLUDE_RE, familyOfLabel, flagOf, osKeyOf, prettyLabel } from "../cgi/geo";
import { randomHourlyPrice } from "../pricing";
import { arr, call } from "./http";
/**
 * کاتالوگ X-ZoneServers را از API می‌خواند و در جدول‌های ربات می‌ریزد (idempotent).
 *  - پلن‌ها: GET /products (فقط VPS)؛ غیرفعال و بدون قیمت، تا قیمت (تومان) از XZ_PRICES «نام=قیمت‌ساعتی,...» یا پنل ادمین.
 *  - سیستم‌عامل‌ها: Ubuntu 20.04 / 22.04 / 24.04 (کلید الگو در dc_ref)؛ فقط آن‌هایی که روی اولین محصول VPS وجود دارند فعال می‌شوند.
 *  - لوکیشن‌ها: GET /locations (به‌جز sold_out)، محدود به XZ_LOCATIONS اگر تنظیم باشد.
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
export interface ProductInfo { id: string; name: string; cpu: number; ramMb: number; diskGb: number; hourly: string | null; monthly: string | null }
/** محصولات VPS از پاسخ GET /products (نام فیلدها تحمل‌پذیر است) */
export function parseProducts(j: Json): ProductInfo[] {
  return arr(j, "products")
    .filter((p) => p.id && !/dedicated|bare/i.test(`${p.type ?? ""} ${p.kind ?? ""} ${p.category ?? ""}`) && (p.hourly_price != null || /vps/i.test(`${p.type ?? ""} ${p.kind ?? ""} ${p.category ?? ""}`)))
    .map((p) => {
      const sp = (p.specs ?? {}) as Json;
      const ramRaw = p.ram_mb ?? p.memory_mb ?? sp.ram ?? p.ram ?? p.memory;
      const ram = numOf(ramRaw);
      const ramMb = p.ram_mb != null || p.memory_mb != null ? ram : /gb/i.test(String(ramRaw)) || (ram > 0 && ram <= 512) ? Math.round(ram * 1024) : ram;
      return {
        id: String(p.id), name: String(p.name ?? p.id),
        cpu: numOf(p.vcpus ?? p.cpu ?? sp.cpu ?? sp.vcpus ?? p.cores),
        ramMb, diskGb: numOf(p.disk_gb ?? sp.storage ?? sp.disk ?? p.storage ?? p.disk),
        hourly: p.hourly_price != null ? String(p.hourly_price) : null, monthly: p.monthly_price != null ? String(p.monthly_price) : null,
      };
    });
}

export interface LocationInfo { value: string; name: string; flag: string; cc: string; soldOut: boolean; productIds: string[] | null }
export function parseLocations(j: Json): LocationInfo[] {
  return arr(j, "locations")
    .filter((l) => l.value)
    .map((l) => {
      const cc = String(l.country_code ?? "").toLowerCase();
      const ids = Array.isArray(l.product_ids) ? l.product_ids.map(String) : null; // null = اطلاعاتی نیست (همه‌ی محصول‌ها)
      return { value: String(l.value), name: String(l.name ?? l.value), flag: String(l.flag ?? "") || (/^[a-z]{2}$/.test(cc) ? flagOf(cc) : "🌍"), cc: /^[a-z]{2}$/.test(cc) ? cc : "xx", soldOut: l.sold_out === true, productIds: ids };
    });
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
  plans: { created: number; activated: number; random: number; list: ProductInfo[] };
  os: { upserted: number; disabled: number };
  locations: { active: string[]; skipped: string[] };
}

export async function seedCatalog(opts: SeedOpts = {}): Promise<SeedResult> {
  const prices = opts.prices ?? parsePrices(process.env.XZ_PRICES);
  const randomPrices = opts.randomPrices ?? process.env.XZ_RANDOM_PRICES === "1";
  const products = parseProducts(await call("GET", "/products"));
  const locs = parseLocations(await call("GET", "/locations"));
  const sellable = locs.filter((l) => !l.soldOut && (!config.xzone.locations.length || config.xzone.locations.includes(l.value)));
  const haveLocInfo = locs.some((l) => l.productIds !== null);

  // سیستم‌عامل‌های هر محصول (یک درخواست برای هر محصول)
  const osByProduct = new Map<string, OsEntry[]>();
  const allOs = new Map<string, OsEntry>();
  for (const p of products) {
    const detail = (await call("GET", `/products/${p.id}`)) as Json;
    const list = osEntries(arr((detail.product ?? detail) as Json, "os_images"));
    osByProduct.set(p.id, list);
    for (const o of list) if (!allOs.has(o.key)) allOs.set(o.key, o);
  }

  let created = 0, activated = 0, random = 0;
  for (const p of products) {
    let row = await queryOne<{ id: number; hourly_price: number }>("SELECT id, hourly_price FROM plans WHERE datacenter='xzone' AND dc_ref=$1", [p.id]);
    if (!row) {
      row = (await queryOne<{ id: number; hourly_price: number }>(
        `INSERT INTO plans (name, cpu, ram_gb, ram_mb, disk_gb, hourly_price, active, datacenter, dc_ref)
         VALUES ($1,$2,$3,$4,$5,0,FALSE,'xzone',$6) RETURNING id, hourly_price`,
        [p.name, p.cpu, Math.max(1, Math.round(p.ramMb / 1024)), p.ramMb, p.diskGb, p.id],
      ))!;
      created++;
    }
    const where = haveLocInfo ? locs.filter((l) => l.productIds?.includes(p.id) ?? false).map((l) => l.value) : null;
    await query("UPDATE plans SET dc_data = $2::jsonb WHERE id=$1", [row.id, JSON.stringify({ locations: where, os: (osByProduct.get(p.id) ?? []).map((o) => o.key) })]);
    if (row.hourly_price !== 0) continue; // قیمت ثبت‌شده (ادمین) هرگز بازنویسی نمی‌شود
    const explicit = prices[p.name];
    const price = explicit ?? (randomPrices ? randomHourlyPrice({ cores: p.cpu, ramMb: p.ramMb, diskGb: p.diskGb }, opts.rnd) : 0);
    if (price > 0) {
      await query("UPDATE plans SET hourly_price=$2, monthly_price=$3, active=TRUE WHERE id=$1", [row.id, price, price * 720]);
      activated++;
      if (explicit === undefined) random++;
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
  return { plans: { created, activated, random, list: products }, os: { upserted: allOs.size, disabled }, locations: { active, skipped } };
}
