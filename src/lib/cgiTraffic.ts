import type { Api } from "grammy";
import { config, query, queryOne, withTx } from "@/core";
import { readCounters } from "@/datacenters/cgi/traffic";
import { DEFAULT_TRAFFIC_PRICE_TB, TRAFFIC_GB_BY_SPEC, specKey } from "@/datacenters/cgi/tiers";
import { tagLedger } from "./ledger";

/**
 * ماژول محاسبه‌ی ترافیک مصرفی سرویس‌های CGI.
 *  - شمارنده‌ی تجمعی را از CGI می‌خواند (datacenters/cgi/traffic.ts) و «تفاضل» را به مصرف دوره اضافه می‌کند؛
 *    ریست شمارنده (ریبوت/ریبیلد/مهاجرت: مقدار کمتر از قبلی) تشخیص داده می‌شود و مصرف از دست نمی‌رود.
 *  - دوره‌ی مصرف ۳۰ روزه از تاریخ ساخت سرویس؛ با شروع دوره، مصرف و ترافیک خریداری‌شده صفر می‌شود.
 *  - سقف = ترافیک پایه‌ی پلن + ترافیک اضافه‌ی خریداری‌شده در دوره‌ی جاری.
 *  - هشدار ۸۰٪ و ۱۰۰٪ (هر کدام یک‌بار در هر دوره) همراه دکمه‌ی خرید ترافیک.
 *  - جهت: پیش‌فرض فقط ترافیک خروجی (settings.cgi_traffic_dir = out)؛ مقدار both = ورودی + خروجی.
 */
const GB = 1024 ** 3;
const PERIOD_MS = 30 * 86_400_000;
const POLL_EVERY_MS = 10 * 60_000;

export interface TrafficInfo {
  usedBytes: number; baseGb: number; extraGb: number; quotaGb: number; pct: number;
  periodStart: Date; periodEnd: Date; stale: boolean;
}
interface Row { service_id: number; period_start: Date; used_bytes: string; last_counter: string | null; last_read_at: Date | null; base_gb: number; extra_gb: number; notified_80: boolean; notified_100: boolean }

const setting = async (key: string) => (await queryOne<{ value: string }>("SELECT value FROM settings WHERE key=$1", [key]))?.value;
export async function trafficPricePerTb(): Promise<number> {
  const v = Number(await setting("cgi_traffic_price_tb"));
  return Number.isFinite(v) && v > 0 ? Math.round(v) : DEFAULT_TRAFFIC_PRICE_TB;
}

async function ensureRow(id: number): Promise<Row | null> {
  const s = await queryOne<{ created_at: Date; tr: number | null; cpu: number; ram_gb: number; disk_gb: number }>(
    `SELECT s.created_at, (p.dc_data->>'traffic_gb')::int AS tr, p.cpu, p.ram_gb, p.disk_gb
       FROM services s JOIN plans p ON p.id=s.plan_id WHERE s.id=$1 AND s.datacenter='cgi'`, [id]);
  if (!s) return null;
  const base = s.tr ?? TRAFFIC_GB_BY_SPEC[specKey(s.cpu, s.ram_gb, s.disk_gb)] ?? 0;
  await query("INSERT INTO traffic_usage (service_id, period_start, base_gb) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [id, s.created_at, base]);
  return (await queryOne<Row>("SELECT * FROM traffic_usage WHERE service_id=$1", [id])) ?? null;
}

const infoOf = (r: Row, stale: boolean): TrafficInfo => {
  const quotaGb = r.base_gb + r.extra_gb;
  const used = Number(r.used_bytes);
  return {
    usedBytes: used, baseGb: r.base_gb, extraGb: r.extra_gb, quotaGb,
    pct: quotaGb > 0 ? Math.min(999, Math.round((used / (quotaGb * GB)) * 100)) : 0,
    periodStart: r.period_start, periodEnd: new Date(r.period_start.getTime() + PERIOD_MS), stale,
  };
};

/** یک قرائت جدید شمارنده را در مصرف دوره اعمال می‌کند (قفل ردیف؛ ریست شمارنده و تغییر دوره را مدیریت می‌کند) */
export async function applyReading(id: number, counter: number, source: string, createdAt: Date) {
  await withTx(async (c) => {
    const r = (await c.query<Row>("SELECT * FROM traffic_usage WHERE service_id=$1 FOR UPDATE", [id])).rows[0];
    if (!r) return;
    const now = Date.now();
    let start = new Date(r.period_start).getTime();
    let used = Number(r.used_bytes), extra = r.extra_gb, n80 = r.notified_80, n100 = r.notified_100;
    if (now - start >= PERIOD_MS) {
      start += Math.floor((now - start) / PERIOD_MS) * PERIOD_MS; // دوره‌ی جدید
      used = 0; extra = 0; n80 = false; n100 = false;
    }
    const last = r.last_counter === null ? null : Number(r.last_counter);
    // اولین قرائت: سرور تازه ساخته شده ← شمارنده از صفر شروع شده؛ سرور قدیمی ← فقط مبنا ثبت می‌شود
    const delta = last === null ? (now - new Date(createdAt).getTime() < 2 * 3600_000 ? counter : 0) : counter >= last ? counter - last : counter;
    await c.query(
      "UPDATE traffic_usage SET period_start=$2, used_bytes=$3, last_counter=$4, last_read_at=now(), extra_gb=$5, notified_80=$6, notified_100=$7, source=$8 WHERE service_id=$1",
      [id, new Date(start), used + delta, counter, extra, n80, n100, source],
    );
  });
}

/**
 * خواندن‌های هم‌زمانِ یک سرویس (cron + کاربر) باید یکی شوند: اگر قرائت قدیمی‌تر بعد از جدیدتر اعمال شود،
 * «ریست شمارنده» تشخیص داده می‌شود و کل شمارنده دوباره به مصرف اضافه می‌شود.
 */
const inflight = new Map<number, Promise<TrafficInfo | null>>();

/** مصرف فعلی یک سرویس؛ حداکثر هر maxAgeSec ثانیه یک‌بار از CGI می‌خواند. null = سرویس CGI نیست. */
export function pollService(id: number, maxAgeSec = 60): Promise<TrafficInfo | null> {
  let p = inflight.get(id);
  if (!p) {
    p = pollOnce(id, maxAgeSec).finally(() => inflight.delete(id));
    inflight.set(id, p);
  }
  return p;
}

async function pollOnce(id: number, maxAgeSec: number): Promise<TrafficInfo | null> {
  const row = await ensureRow(id);
  if (!row) return null;
  let stale = false;
  const fresh = row.last_read_at && Date.now() - new Date(row.last_read_at).getTime() < maxAgeSec * 1000;
  if (!fresh) {
    const s = await queryOne<{ external_id: string | null; dc_meta: { region?: string } | null; status: string; created_at: Date }>("SELECT external_id, dc_meta, status, created_at FROM services WHERE id=$1", [id]);
    if (s?.external_id && s.status === "active") {
      try {
        const c = await readCounters(s.dc_meta?.region || config.cgi.region, s.external_id);
        const both = (await setting("cgi_traffic_dir")) === "both";
        await applyReading(id, Math.round(both ? c.tx + c.rx : c.tx), c.source, s.created_at);
      } catch (e) {
        stale = true;
        console.error(`traffic read failed (service ${id}):`, e instanceof Error ? e.message : e);
      }
    } else stale = true;
  }
  const fresh2 = await queryOne<Row>("SELECT * FROM traffic_usage WHERE service_id=$1", [id]);
  return fresh2 ? infoOf(fresh2, stale) : null;
}

// ───────── خرید ترافیک (فقط کیف پول) ─────────
export const TRAFFIC_PACKS_HALF_TB = [1, 2, 4, 10]; // ۰٫۵ / ۱ / ۲ / ۵ ترابایت
export const packLabel = (half: number) => `${half / 2} ترا`;
export const packGb = (half: number) => half * 512;
export const packPrice = async (half: number) => Math.round(((await trafficPricePerTb()) * half) / 2);

export type BuyResult = { ok: true; amount: number; balance: number; info: TrafficInfo } | { ok: false; error: string; lowBalance?: boolean };
export async function buyTraffic(userId: number, serviceId: number, half: number): Promise<BuyResult> {
  if (!TRAFFIC_PACKS_HALF_TB.includes(half)) return { ok: false, error: "بسته‌ی نامعتبر" };
  const amount = await packPrice(half);
  const row = await ensureRow(serviceId);
  if (!row) return { ok: false, error: "این سرویس پیدا نشد." };
  const res = await withTx<BuyResult | null>(async (c) => {
    const s = (await c.query<{ id: number }>("SELECT id FROM services WHERE id=$1 AND user_id=$2 AND status='active' AND datacenter='cgi' FOR UPDATE", [serviceId, userId])).rows[0];
    if (!s) return { ok: false, error: "این سرور فعال نیست یا یافت نشد." };
    const bal = (await c.query<{ balance: number }>("SELECT balance FROM users WHERE id=$1 FOR UPDATE", [userId])).rows[0]?.balance ?? 0;
    if (bal < amount) return { ok: false, error: `موجودی کیف پول کافی نیست. نیاز: ${amount.toLocaleString("en-US")} تومان — موجودی: ${Number(bal).toLocaleString("en-US")} تومان`, lowBalance: true };
    // اگر دوره‌ی ۳۰ روزه تمام شده و هنوز قرائتی نیامده، اول دوره را جلو ببر؛ وگرنه ترافیک خریداری‌شده در قرائت بعدی صفر می‌شود
    await c.query(
      `UPDATE traffic_usage
          SET period_start = period_start + floor(extract(epoch FROM now() - period_start) / $2) * $2 * interval '1 second',
              used_bytes = 0, extra_gb = 0
        WHERE service_id=$1 AND now() - period_start >= $2 * interval '1 second'`,
      [serviceId, PERIOD_MS / 1000],
    );
    await tagLedger(c, "traffic", serviceId);
    await c.query("UPDATE users SET balance = balance - $1 WHERE id=$2", [amount, userId]);
    await c.query("UPDATE traffic_usage SET extra_gb = extra_gb + $2, notified_80=FALSE, notified_100=FALSE WHERE service_id=$1", [serviceId, packGb(half)]);
    await c.query("INSERT INTO traffic_purchases (service_id, user_id, gb, amount) VALUES ($1,$2,$3,$4)", [serviceId, userId, packGb(half), amount]);
    return { ok: true, amount, balance: Number(bal) - amount, info: null as never };
  });
  if (!res || !res.ok) return res ?? { ok: false, error: "خطا" };
  const after = await queryOne<Row>("SELECT * FROM traffic_usage WHERE service_id=$1", [serviceId]);
  return { ...res, info: infoOf(after!, false) };
}

// ───────── نمایش ─────────
export const gbText = (bytes: number) => (bytes / GB).toFixed(1);
export const barOf = (pct: number, cells = 10) => {
  const f = Math.max(0, Math.min(cells, Math.round((Math.min(pct, 100) / 100) * cells)));
  return "▰".repeat(f) + "▱".repeat(cells - f);
};
export const usageText = (i: TrafficInfo) => `ترافیک: ${gbText(i.usedBytes)} از ${i.quotaGb} GB (${i.pct}%) ${barOf(i.pct)}`;

// ───────── cron: قرائت دوره‌ای + هشدار ─────────
export async function pollAllTraffic(api: Api): Promise<{ polled: number }> {
  const ids = await query<{ id: number; user_id: number }>(
    `SELECT s.id, s.user_id FROM services s LEFT JOIN traffic_usage t ON t.service_id=s.id
      WHERE s.datacenter='cgi' AND s.status='active' AND s.external_id IS NOT NULL
        AND (t.last_read_at IS NULL OR t.last_read_at < now() - ($1 || ' milliseconds')::interval)
      ORDER BY t.last_read_at NULLS FIRST LIMIT 40`, [String(POLL_EVERY_MS)]);
  let polled = 0;
  for (let i = 0; i < ids.length; i += 4) {
    await Promise.all(ids.slice(i, i + 4).map(async (s) => {
      try {
        const info = await pollService(s.id, 0);
        polled++;
        if (info && !info.stale && info.quotaGb > 0) await notify(api, s.id, s.user_id, info);
      } catch (e) { console.error("traffic poll", s.id, e); }
    }));
  }
  return { polled };
}

async function notify(api: Api, id: number, userId: number, i: TrafficInfo) {
  const level = i.pct >= 100 ? "notified_100" : i.pct >= 80 ? "notified_80" : null;
  if (!level) return;
  const won = await query<{ service_id: number }>(`UPDATE traffic_usage SET ${level}=TRUE WHERE service_id=$1 AND NOT ${level} RETURNING service_id`, [id]);
  if (won.length === 0) return; // قبلاً هشدار داده شده
  const label = (await queryOne<{ n: string }>("SELECT COALESCE(dc_meta->>'label', '#'||id) AS n FROM services WHERE id=$1", [id]))?.n ?? `#${id}`;
  const text = i.pct >= 100
    ? `🚨 ترافیک سرور ${label} تمام شد (${gbText(i.usedBytes)} از ${i.quotaGb} GB).\nبرای ادامه، ترافیک اضافه بخرید.`
    : `⚠️ ${i.pct}% از ترافیک سرور ${label} مصرف شده (${gbText(i.usedBytes)} از ${i.quotaGb} GB).`;
  await api.sendMessage(userId, text, { reply_markup: { inline_keyboard: [[{ text: "📊 خرید ترافیک", callback_data: `ctr:m:${id}`, style: "success" } as never]] } }).catch(() => {});
}
