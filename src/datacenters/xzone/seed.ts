import { config, query, queryOne } from "@/core";
import { arr, call, pickImage } from "./http";

/**
 * کاتالوگ X-ZoneServers را از API می‌خواند و در جدول‌های ربات می‌ریزد (idempotent).
 *  - پلن‌ها: GET /products (فقط VPS)؛ غیرفعال و بدون قیمت، تا قیمت (تومان) از XZ_PRICES «نام=قیمت‌ساعتی,...» یا پنل ادمین.
 *  - سیستم‌عامل‌ها: Ubuntu 20.04 / 22.04 / 24.04 (کلید الگو در dc_ref)؛ فقط آن‌هایی که روی اولین محصول VPS وجود دارند فعال می‌شوند.
 *  - لوکیشن‌ها: GET /locations (به‌جز sold_out)، محدود به XZ_LOCATIONS اگر تنظیم باشد.
 */
const UBUNTU = [
  { key: "xz_ubuntu_2004", pattern: "ubuntu-20.04", name: "UBUNTU 20" },
  { key: "xz_ubuntu_2204", pattern: "ubuntu-22.04", name: "UBUNTU 22" },
  { key: "xz_ubuntu_2404", pattern: "ubuntu-24.04", name: "UBUNTU 24" },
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

export interface LocationInfo { value: string; name: string; flag: string; soldOut: boolean }
export function parseLocations(j: Json): LocationInfo[] {
  return arr(j, "locations").filter((l) => l.value).map((l) => ({ value: String(l.value), name: String(l.name ?? l.value), flag: String(l.flag ?? "🌍"), soldOut: l.sold_out === true }));
}

export interface SeedResult {
  plans: { created: number; activated: number; list: ProductInfo[] };
  os: { upserted: number; disabled: number };
  locations: { active: string[]; skipped: string[] };
}

export async function seedCatalog(prices: Record<string, number> = parsePrices(process.env.XZ_PRICES)): Promise<SeedResult> {
  const products = parseProducts(await call("GET", "/products"));
  let created = 0, activated = 0;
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
    const price = prices[p.name];
    if (price && row.hourly_price === 0) {
      await query("UPDATE plans SET hourly_price=$2, monthly_price=$3, active=TRUE WHERE id=$1", [row.id, price, price * 720]);
      activated++;
    }
  }

  // سیستم‌عامل‌ها: روی اولین محصول VPS بررسی می‌شود (ایمیج‌ها هنگام ساخت دوباره روی خود محصول حل می‌شوند)
  const first = products[0];
  const detail = first ? ((await call("GET", `/products/${first.id}`)) as Json) : {};
  const imgs = arr((detail.product ?? detail) as Json, "os_images");
  const keep: string[] = [];
  let upserted = 0;
  for (const u of UBUNTU) {
    if (first && !pickImage(imgs, u.pattern)) continue;
    keep.push(u.key);
    await query(
      `INSERT INTO os_templates (key, name, osid, active, datacenter, dc_ref) VALUES ($1,$2,0,TRUE,'xzone',$3)
       ON CONFLICT (key) DO UPDATE SET dc_ref=EXCLUDED.dc_ref, name=EXCLUDED.name, active=TRUE`,
      [u.key, u.name, u.pattern],
    );
    upserted++;
  }
  const disabled = (await query("UPDATE os_templates SET active=FALSE WHERE datacenter='xzone' AND key <> ALL($1) AND active RETURNING key", [keep])).length;

  const locs = parseLocations(await call("GET", "/locations"));
  const active: string[] = [];
  const skipped: string[] = [];
  for (const l of locs) {
    if (l.soldOut || (config.xzone.locations.length && !config.xzone.locations.includes(l.value))) { skipped.push(l.value); continue; }
    const title = `${l.flag} ${l.name}`;
    await query(
      `INSERT INTO locations (key, title, serid, active, datacenter, dc_ref) VALUES ($1,$2,0,TRUE,'xzone',$3)
       ON CONFLICT (key) DO UPDATE SET title=EXCLUDED.title, dc_ref=EXCLUDED.dc_ref`,
      [`xz_${l.value}`, title, l.value],
    );
    active.push(`${title} (${l.value})`);
  }
  return { plans: { created, activated, list: products }, os: { upserted, disabled }, locations: { active, skipped } };
}
