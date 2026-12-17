import { query, queryOne } from "@/core";
import * as V from "./api";

/**
 * کاتالوگ ثابت دیتاسنترهای ایرانیِ سوار بر Virtualizor (Respina، Pishgaman، Fanava): یک لوکیشن + ۴ پلن + سیستم‌عامل‌ها.
 * ساخت سرور با Plan های Virtualizor به نام s1..s4 انجام می‌شود: هر پلن با «هسته و رم» به نزدیک‌ترین Plan پنل وصل می‌شود (plans.virt_plid).
 * idempotent است: قیمت‌هایی که ادمین عوض کرده بازنویسی نمی‌شود؛ فقط ردیف‌های ناقص کامل می‌شوند و ردیف‌های اضافه‌ی همان دیتاسنتر غیرفعال می‌شوند.
 */
interface PlanDef { name: string; cpu: number; ramMb: number; disk: number; hourly: number }
interface Cfg { id: string; prefix: string; title: string; seridEnv: string; plans: PlanDef[] }

/** OS Templateهای پنل (KVM): osid ← نام نمایشی در منوی توزیع */
const OSES = [
  { osid: 1148, name: "AlmaLinux 8.10" },
  { osid: 1138, name: "AlmaLinux 9.5" },
  { osid: 1055, name: "Debian 12" },
  { osid: 1188, name: "Debian 13" },
  { osid: 909, name: "Ubuntu 20.04" },
  { osid: 1197, name: "Ubuntu 22.04.5" },
  { osid: 100001, name: "Ubuntu 24.04" },
  { osid: 1215, name: "Ubuntu 26.04" },
];

const RESPINA: Cfg = {
  id: "respina", prefix: "rs", title: "🇮🇷 رسپینا", seridEnv: "RESPINA_SERID",
  plans: [
    { name: "Micro", cpu: 1, ramMb: 1024, disk: 10, hourly: 1180 },
    { name: "Mini", cpu: 1, ramMb: 2048, disk: 15, hourly: 1416 },
    { name: "Small", cpu: 2, ramMb: 2048, disk: 20, hourly: 2291 },
    { name: "Medium", cpu: 3, ramMb: 4096, disk: 35, hourly: 3055 },
  ],
};
const PISHGAMAN: Cfg = {
  id: "pishgaman", prefix: "pg", title: "🇮🇷 پیشگامان", seridEnv: "PISHGAMAN_SERID",
  plans: [
    { name: "Nova", cpu: 1, ramMb: 1024, disk: 20, hourly: 1097 },
    { name: "Orion", cpu: 2, ramMb: 2048, disk: 40, hourly: 1513 },
    { name: "Titan", cpu: 2, ramMb: 4096, disk: 60, hourly: 2013 },
    { name: "Atlas", cpu: 4, ramMb: 6144, disk: 100, hourly: 2722 },
  ],
};

const FANAVA: Cfg = {
  id: "fanava", prefix: "fn", title: "🇮🇷 فن‌آوا", seridEnv: "FANAVA_SERID",
  plans: [
    { name: "Essential", cpu: 1, ramMb: 1024, disk: 10, hourly: 1250 },
    { name: "Standard", cpu: 1, ramMb: 2048, disk: 15, hourly: 1527 },
    { name: "Advanced", cpu: 2, ramMb: 2048, disk: 20, hourly: 1875 },
    { name: "Professional", cpu: 3, ramMb: 4096, disk: 35, hourly: 2777 },
  ],
};

const score = (panel: { cores: number | null; ramMb: number | null }, p: PlanDef) =>
  Math.abs((panel.cores ?? 0) - p.cpu) * 10_000 + Math.abs((panel.ramMb ?? 0) - p.ramMb);

async function ensure(c: Cfg): Promise<void> {
  // ── لوکیشن (فقط یکی؛ بقیه‌ی کپی‌های قبلی کنار می‌روند) ──
  const key = `${c.prefix}_main`;
  const envSer = process.env[c.seridEnv];
  const base = await queryOne<{ serid: number }>("SELECT serid FROM locations WHERE datacenter='virtualizor' AND active ORDER BY key LIMIT 1");
  const serid = envSer && Number.isInteger(Number(envSer)) ? Number(envSer) : (base?.serid ?? 0);
  await query(
    "INSERT INTO locations (key, title, serid, datacenter, dc_ref, active) VALUES ($1,$2,$3,$4,$1,TRUE) ON CONFLICT (key) DO UPDATE SET datacenter=$4, dc_ref=$1, active=TRUE",
    [key, c.title, serid, c.id],
  );
  await query("UPDATE locations SET active=FALSE WHERE datacenter=$1 AND key <> $2", [c.id, key]);

  // ── سیستم‌عامل‌ها ──
  const osKeys = OSES.map((o) => `${c.prefix}_os${o.osid}`);
  for (const o of OSES) {
    await query(
      "INSERT INTO os_templates (key, name, osid, datacenter, active) VALUES ($1,$2,$3,$4,TRUE) ON CONFLICT (key) DO UPDATE SET name=EXCLUDED.name, osid=EXCLUDED.osid, datacenter=$4, active=TRUE",
      [`${c.prefix}_os${o.osid}`, o.name, o.osid, c.id],
    );
  }
  await query("UPDATE os_templates SET active=FALSE WHERE datacenter=$1 AND key <> ALL($2::text[])", [c.id, osKeys]);

  // ── پلن‌ها + اتصال به Planهای s1..s4 پنل ──
  const d = V.isConfigured() ? await V.discover().catch(() => null) : null;
  const panel = (d?.ok ? d.plans : []).filter((p) => /^s[1-4]$/i.test(p.name.trim()));
  for (const p of c.plans) {
    const best = [...panel].sort((a, b) => score(a, p) - score(b, p))[0];
    const plid = best ? best.id : null;
    const ex = await queryOne<{ id: number; virt_plid: number | null }>("SELECT id, virt_plid FROM plans WHERE datacenter=$1 AND name=$2 ORDER BY id LIMIT 1", [c.id, p.name]);
    if (!ex) {
      await query(
        `INSERT INTO plans (name, cpu, ram_gb, ram_mb, disk_gb, hourly_price, monthly_price, active, virt_plid, datacenter, dc_data)
         VALUES ($1,$2,$3,$4,$5,$6,NULL,TRUE,$7,$8,'{"traffic_gb":10}'::jsonb)`,
        [p.name, p.cpu, Math.max(1, Math.round(p.ramMb / 1024)), p.ramMb, p.disk, p.hourly, plid, c.id],
      );
    } else if (plid && ex.virt_plid !== plid) {
      await query("UPDATE plans SET virt_plid=$1 WHERE id=$2", [plid, ex.id]);
    }
  }
  await query("UPDATE plans SET active=FALSE WHERE datacenter=$1 AND name <> ALL($2::text[])", [c.id, c.plans.map((p) => p.name)]);
}

export const ensureRespinaCatalog = () => ensure(RESPINA);
export const ensurePishgamanCatalog = () => ensure(PISHGAMAN);
export const ensureFanavaCatalog = () => ensure(FANAVA);
