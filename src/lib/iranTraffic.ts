import type { Api } from "grammy";
import { query, queryOne, withTx } from "@/core";
import * as V from "@/datacenters/virtualizor/api";
import { tagLedger } from "./ledger";
import { svcLabel } from "./svcName";

/**
 * ترافیک سرورهای ایران (همه‌ی دیتاسنترهای سوار بر Virtualizor):
 *  - ۱۰ گیگ اول هر سرور هدیه است (یک‌بار در طول عمر سرور).
 *  - بعد از آن هر گیگِ «کامل» ۱٬۲۰۰ تومان (settings.iran_traffic_price_gb)، جدا از هزینه‌ی ساعتی/ماهانه، خودکار از کیف پول.
 *  - مصرف از used_bandwidth پنل (گیگابایت) خوانده می‌شود و «تفاضل» دو قرائت جمع می‌شود؛ ریست ماهانه‌ی پنل مصرف را صفر نمی‌کند.
 *  - اگر موجودی برای گیگ‌های مصرف‌شده کافی نباشد، تا حد موجودی کسر و سرور (مثل هزینه‌ی ساعتی) متوقف می‌شود.
 */
export const IRAN_DCS = ["virtualizor", "pishgaman", "respina", "fanava"];
export const isIranDc = (dc: string | null | undefined) => !!dc && IRAN_DCS.includes(dc);
export const IRAN_FREE_GB = 10;
export const IRAN_PRICE_GB = 1200;
const POLL_EVERY_MS = 10 * 60_000;

export async function iranTrafficPrice(): Promise<number> {
  const r = await queryOne<{ value: string }>("SELECT value FROM settings WHERE key='iran_traffic_price_gb'");
  const v = Number(r?.value);
  return Number.isFinite(v) && v > 0 ? Math.round(v) : IRAN_PRICE_GB;
}

export interface IranTraffic { usedGb: number; billedGb: number; paid: number; price: number; stale: boolean; suspended: boolean }

const month = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit" }).format(d);
const n = (x: number) => x.toLocaleString("en-US");

interface Row { used_gb: string; last_counter: string | null; last_read_at: Date | null; billed_gb: number }

/**
 * یک قرائت را ثبت و گیگ‌های تازه را کسر می‌کند (همه در یک تراکنش؛ هر گیگ فقط یک‌بار).
 * counter = null یعنی قرائت تازه نداریم و فقط بدهیِ ثبت‌شده تسویه می‌شود. final = تسویه‌ی قبل از حذف (بدون توقف سرور).
 */
export async function applyIranReading(api: Api | null, id: number, counter: number | null, at = new Date(), final = false) {
  const price = await iranTrafficPrice();
  const res = await withTx(async (c) => {
    const s = (await c.query<{ user_id: number; status: string; created_at: Date; vps_id: number | null }>(
      "SELECT user_id, status, created_at, vps_id FROM services WHERE id=$1 AND datacenter = ANY($2) AND status IN ('active','suspended') FOR UPDATE",
      [id, IRAN_DCS])).rows[0];
    if (!s) return null;
    await c.query("INSERT INTO iran_traffic (service_id) VALUES ($1) ON CONFLICT DO NOTHING", [id]);
    const r = (await c.query<Row>("SELECT * FROM iran_traffic WHERE service_id=$1 FOR UPDATE", [id])).rows[0]!;
    const before = Number(r.used_gb);
    let used = before;
    // قرائتِ قدیمی‌تر از آخرین قرائتِ ثبت‌شده نادیده گرفته می‌شود (جلوگیری از شمارش دوباره)
    if (counter !== null && (!r.last_read_at || at >= r.last_read_at)) {
      const last = r.last_counter === null ? null : Number(r.last_counter);
      let delta = 0;
      // اولین قرائت: سرور تازه‌ساخت کامل حساب می‌شود؛ سرور قدیمی فقط مبنا ثبت می‌شود (بدون کسر گذشته)
      if (last === null) delta = at.getTime() - s.created_at.getTime() < 2 * 3600_000 ? counter : 0;
      else if (counter >= last) delta = counter - last;
      // کاهش شمارنده: فقط با عوض شدن ماه «ریست پنل» حساب می‌شود؛ وگرنه فقط مبنای جدید (به نفع کاربر)
      else if (month(at) !== month(r.last_read_at!)) delta = counter;
      used = before + delta;
      await c.query("UPDATE iran_traffic SET used_gb=$2, last_counter=$3, last_read_at=$4 WHERE service_id=$1", [id, used, counter, at]);
    }
    const due = Math.max(0, Math.floor(used - IRAN_FREE_GB + 1e-6) - r.billed_gb);
    let gb = 0, balance = 0, suspended = false;
    if (due > 0) {
      balance = Number((await c.query<{ balance: number }>("SELECT balance FROM users WHERE id=$1 FOR UPDATE", [s.user_id])).rows[0]!.balance);
      gb = Math.min(due, Math.max(0, Math.floor(balance / price)));
      if (gb > 0) {
        await tagLedger(c, "traffic", id);
        await c.query("UPDATE users SET balance = balance - $1 WHERE id=$2", [gb * price, s.user_id]);
        await c.query("UPDATE iran_traffic SET billed_gb = billed_gb + $2, paid = paid + $3 WHERE service_id=$1", [id, gb, gb * price]);
        await c.query("INSERT INTO traffic_purchases (service_id, user_id, gb, amount) VALUES ($1,$2,$3,$4)", [id, s.user_id, gb, gb * price]);
      }
      if (gb < due && s.status === "active" && !final) {
        await c.query("UPDATE services SET status='suspended', power='off' WHERE id=$1", [id]);
        suspended = true;
      }
    }
    return { userId: s.user_id, vpsId: s.vps_id, before, used, suspended };
  });
  if (!res) return null;

  if (res.suspended && res.vpsId) await V.powerVps(res.vpsId, "poweroff").catch((e) => console.error("traffic poweroff failed", id, e));
  if (api && !final) {
    const crossed = (gb: number) => res.before < gb && res.used >= gb;
    const text = res.suspended
      ? `🔴 به دلیل کمبود موجودی برای هزینه‌ی ترافیک، سرور ${await svcLabel(id)} خاموش و متوقف شد.`
      : crossed(IRAN_FREE_GB)
        ? `📊 ${IRAN_FREE_GB} گیگ ترافیک هدیه‌ی سرور ${await svcLabel(id)} تمام شد. از این پس هر گیگ ${n(price)} تومان از موجودی شما کسر می‌شود.`
        : crossed(IRAN_FREE_GB * 0.8)
          ? `⚠️ ۸۰٪ ترافیک هدیه‌ی سرور ${await svcLabel(id)} مصرف شده است. بعد از ${IRAN_FREE_GB} گیگ، هر گیگ ${n(price)} تومان کسر می‌شود.`
          : null;
    if (text) await api.sendMessage(res.userId, text).catch(() => {});
  }
  return res;
}

/** شمارنده‌ی پنل (GB)؛ پاسخِ بدون مقدار خطاست، نه صفر */
export async function readIranCounter(vpsId: number): Promise<number> {
  const raw = (await V.getVps(vpsId))?.raw.used_bandwidth;
  const v = Number(raw);
  if (raw === undefined || raw === null || raw === "" || !Number.isFinite(v) || v < 0) throw new V.VirtError("پنل مقدار used_bandwidth برنگرداند", "network");
  return v;
}

/** مصرف فعلی یک سرویس؛ حداکثر هر maxAgeSec ثانیه یک‌بار از پنل می‌خواند */
export async function pollIranService(api: Api | null, id: number, maxAgeSec = 60, final = false): Promise<IranTraffic | null> {
  const s = await queryOne<{ vps_id: number | null; status: string; last_read_at: Date | null }>(
    "SELECT s.vps_id, s.status, t.last_read_at FROM services s LEFT JOIN iran_traffic t ON t.service_id=s.id WHERE s.id=$1 AND s.datacenter = ANY($2)", [id, IRAN_DCS]);
  if (!s) return null;
  let stale = false, suspended = false;
  const fresh = !!s.last_read_at && Date.now() - s.last_read_at.getTime() < maxAgeSec * 1000;
  if (!fresh && s.vps_id) {
    const at = new Date();
    let counter: number | null = null;
    try { counter = await readIranCounter(s.vps_id); } catch (e) {
      stale = true;
      console.error(`iran traffic read failed (service ${id}):`, e instanceof Error ? e.message : e);
    }
    suspended = (await applyIranReading(api, id, counter, at, final))?.suspended ?? false;
  }
  const t = await queryOne<{ used_gb: string; billed_gb: number; paid: string }>("SELECT used_gb, billed_gb, paid FROM iran_traffic WHERE service_id=$1", [id]);
  return { usedGb: Number(t?.used_gb ?? 0), billedGb: t?.billed_gb ?? 0, paid: Number(t?.paid ?? 0), price: await iranTrafficPrice(), stale, suspended };
}

/** cron: قرائت دوره‌ای همه‌ی سرورهای فعال ایران (قدیمی‌ترین تلاش اول) */
export async function pollAllIranTraffic(api: Api): Promise<{ polled: number }> {
  if (!V.isConfigured()) return { polled: 0 };
  const rows = await query<{ id: number }>(
    `SELECT s.id FROM services s LEFT JOIN iran_traffic t ON t.service_id=s.id
      WHERE s.datacenter = ANY($1) AND s.status='active' AND s.vps_id IS NOT NULL
        AND (t.last_try_at IS NULL OR t.last_try_at < now() - $2 * interval '1 millisecond')
      ORDER BY t.last_try_at NULLS FIRST LIMIT 100`, [IRAN_DCS, POLL_EVERY_MS]);
  for (let i = 0; i < rows.length; i += 5) {
    await Promise.all(rows.slice(i, i + 5).map(async ({ id }) => {
      try {
        await query("INSERT INTO iran_traffic (service_id, last_try_at) VALUES ($1, now()) ON CONFLICT (service_id) DO UPDATE SET last_try_at=now()", [id]);
        await pollIranService(api, id, 0);
      } catch (e) { console.error("iran traffic poll", id, e); }
    }));
  }
  return { polled: rows.length };
}
