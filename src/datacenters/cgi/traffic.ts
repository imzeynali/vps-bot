import { CgiError, call } from "./http";

/**
 * خواندن شمارنده‌ی تجمعی ترافیک شبکه‌ی یک سرور از CGI (OpenStack). دو منبع، به ترتیب:
 *  ۱) Nova diagnostics  (GET /servers/{id}/diagnostics) — بایت‌های tx/rx کارت شبکه؛ با ریبوت/ریبیلد صفر می‌شود
 *  ۲) Gnocchi/Ceilometer (network.outgoing.bytes / network.incoming.bytes) اگر سرویس «metric» در کاتالوگ باشد
 * منبعی که جواب داد در حافظه می‌ماند. اگر هیچ‌کدام در دسترس نبود CgiError می‌دهد (ابزار: npm run cgi:traffic-probe).
 */
export interface Counters { tx: number; rx: number; source: "nova" | "gnocchi" }

const g = globalThis as unknown as { __cgiTrafficSrc?: Counters["source"] };

/** Nova: قالب جدید (≥۲٫۴۸) nic_details[].tx_octets؛ قالب قدیمی libvirt: کلیدهای <iface>_tx / <iface>_rx */
export function parseNovaDiagnostics(j: unknown): { tx: number; rx: number } | null {
  const o = j as { nic_details?: Array<{ tx_octets?: number; rx_octets?: number }> } & Record<string, unknown>;
  if (Array.isArray(o?.nic_details) && o.nic_details.length) {
    let tx = 0, rx = 0;
    for (const n of o.nic_details) { tx += Number(n.tx_octets ?? 0); rx += Number(n.rx_octets ?? 0); }
    return { tx, rx };
  }
  let tx = 0, rx = 0, found = false;
  for (const [k, v] of Object.entries(o ?? {})) {
    if (typeof v !== "number") continue;
    if (/_tx$/.test(k)) { tx += v; found = true; } else if (/_rx$/.test(k)) { rx += v; found = true; }
  }
  return found ? { tx, rx } : null;
}

async function viaNova(region: string, id: string): Promise<Counters> {
  const r = await call("compute", "GET", `/servers/${id}/diagnostics`, { region });
  const c = parseNovaDiagnostics(r.json);
  if (!c) throw new CgiError("diagnostics شمارنده‌ی شبکه ندارد", "config");
  return { ...c, source: "nova" };
}

async function viaGnocchi(region: string, id: string): Promise<Counters> {
  const found = await call<Array<{ metrics?: Record<string, string> }>>("metric", "POST", "/v1/search/resource/instance_network_interface", { region, body: { "=": { instance_id: id } } });
  const list = Array.isArray(found.json) ? found.json : [];
  let tx = 0, rx = 0, got = false;
  for (const res of list) {
    for (const [name, dir] of [["network.outgoing.bytes", "tx"], ["network.incoming.bytes", "rx"]] as const) {
      const mid = res.metrics?.[name];
      if (!mid) continue;
      const ms = await call<Array<[string, number, number]>>("metric", "GET", `/v1/metric/${mid}/measures`, { region, query: { aggregation: "max", refresh: "true" } });
      const last = Array.isArray(ms.json) ? ms.json[ms.json.length - 1] : undefined;
      const v = Number(last?.[2]);
      if (Number.isFinite(v)) { if (dir === "tx") tx += v; else rx += v; got = true; }
    }
  }
  if (!got) throw new CgiError("متریک ترافیک در Gnocchi پیدا نشد", "config");
  return { tx, rx, source: "gnocchi" };
}

const READERS = { nova: viaNova, gnocchi: viaGnocchi } as const;

export async function readCounters(region: string, serverId: string): Promise<Counters> {
  const order = (["nova", "gnocchi"] as const).slice().sort((a, b) => (a === g.__cgiTrafficSrc ? -1 : b === g.__cgiTrafficSrc ? 1 : 0));
  const errs: string[] = [];
  for (const src of order) {
    try {
      const c = await READERS[src](region, serverId);
      g.__cgiTrafficSrc = src;
      return c;
    } catch (e) {
      errs.push(`${src}: ${e instanceof Error ? e.message : e}`);
    }
  }
  throw new CgiError("خواندن ترافیک از CGI ممکن نشد — " + errs.join(" | "), "config");
}

/** برای ابزار عیب‌یابی: خروجی خام هر دو منبع */
export async function probe(region: string, serverId: string) {
  const out: Record<string, unknown> = {};
  for (const src of ["nova", "gnocchi"] as const) {
    try { out[src] = await READERS[src](region, serverId); } catch (e) { out[src] = `✘ ${e instanceof Error ? e.message : e}`; }
  }
  try { out.novaRaw = (await call("compute", "GET", `/servers/${serverId}/diagnostics`, { region })).json; } catch { /* همان خطا بالا */ }
  return out;
}
