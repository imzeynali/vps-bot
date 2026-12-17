import { query, queryOne } from "@/core";
import * as V from "./api";

/**
 * کاتالوگ Respina (روی پنل Virtualizor): یک لوکیشن + ۴ پلن ثابت (Mini/Micro/Medium/Small) + سیستم‌عامل‌ها.
 * ساخت سرور با Plan های Virtualizor به نام s1..s4 انجام می‌شود: هر پلن Respina با «هسته و رم» به نزدیک‌ترین Plan پنل وصل می‌شود (plans.virt_plid).
 * idempotent است: قیمت‌هایی که ادمین عوض کرده بازنویسی نمی‌شود؛ فقط ردیف‌های ناقص (لوکیشن/پلن/OS/virt_plid) کامل می‌شوند.
 */
const PLANS = [
  { name: "Micro", cpu: 1, ramMb: 1024, disk: 10, hourly: 1180 },
  { name: "Mini", cpu: 1, ramMb: 2048, disk: 15, hourly: 1416 },
  { name: "Small", cpu: 2, ramMb: 2048, disk: 20, hourly: 2291 },
  { name: "Medium", cpu: 3, ramMb: 4096, disk: 35, hourly: 3055 },
];
const KEY = "rs_main";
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

export async function ensureRespinaCatalog(): Promise<void> {
  // ── لوکیشن ──
  if (!(await queryOne("SELECT 1 FROM locations WHERE datacenter='respina' AND active AND dc_ref IS NOT NULL"))) {
    const envSer = process.env.RESPINA_SERID;
    const base = await queryOne<{ serid: number }>("SELECT serid FROM locations WHERE datacenter='virtualizor' AND active ORDER BY key LIMIT 1");
    const serid = envSer && Number.isInteger(Number(envSer)) ? Number(envSer) : (base?.serid ?? 0);
    await query(
      "INSERT INTO locations (key, title, serid, datacenter, dc_ref, active) VALUES ($1,'🇮🇷 رسپینا',$2,'respina',$1,TRUE) ON CONFLICT (key) DO UPDATE SET datacenter='respina', dc_ref=$1, active=TRUE",
      [KEY, serid],
    );
  }

  // ── Planهای پنل: s1..s4 ──
  const d = V.isConfigured() ? await V.discover().catch(() => null) : null;
  const panel = (d?.ok ? d.plans : []).filter((p) => /^s[1-4]$/i.test(p.name.trim()));

  // ── سیستم‌عامل‌ها: OS Templateهای پنل Virtualizor (osid = OSID پنل) ──
  for (const o of OSES) {
    await query(
      "INSERT INTO os_templates (key, name, osid, datacenter, active) VALUES ($1,$2,$3,'respina',TRUE) ON CONFLICT (key) DO UPDATE SET name=EXCLUDED.name, osid=EXCLUDED.osid, datacenter='respina', active=TRUE",
      [`rs_os${o.osid}`, o.name, o.osid],
    );
  }
  await query("UPDATE os_templates SET active=FALSE WHERE datacenter='respina' AND key <> ALL($1::text[])", [OSES.map((o) => `rs_os${o.osid}`)]);

  // ── پلن‌ها ──
  for (const p of PLANS) {
    // نزدیک‌ترین Plan پنل (s1..s4) با هسته و رم یکسان یا نزدیک
    const best = [...panel].sort((a, b) => score(a, p) - score(b, p))[0];
    const plid = best ? best.id : null;
    const ex = await queryOne<{ id: number; virt_plid: number | null }>("SELECT id, virt_plid FROM plans WHERE datacenter='respina' AND name=$1 ORDER BY id LIMIT 1", [p.name]);
    if (!ex) {
      await query(
        `INSERT INTO plans (name, cpu, ram_gb, ram_mb, disk_gb, hourly_price, monthly_price, active, virt_plid, datacenter, dc_data)
         VALUES ($1,$2,$3,$4,$5,$6,NULL,TRUE,$7,'respina','{"traffic_gb":10}'::jsonb)`,
        [p.name, p.cpu, Math.max(1, Math.round(p.ramMb / 1024)), p.ramMb, p.disk, p.hourly, plid],
      );
    } else if (plid && ex.virt_plid !== plid) {
      await query("UPDATE plans SET virt_plid=$1 WHERE id=$2", [plid, ex.id]);
    }
  }
  // پلن‌های کپی‌شده‌ی قبلی (iran:seed) که جزو این ۴ تا نیستند از منوی Respina کنار می‌روند
  await query("UPDATE plans SET active=FALSE WHERE datacenter='respina' AND name <> ALL($1::text[])", [PLANS.map((p) => p.name)]);
}

const score = (panel: { cores: number | null; ramMb: number | null }, p: { cpu: number; ramMb: number }) =>
  Math.abs((panel.cores ?? 0) - p.cpu) * 10_000 + Math.abs((panel.ramMb ?? 0) - p.ramMb);
