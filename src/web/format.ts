export const num = (x: unknown) => Number(x ?? 0).toLocaleString("en-US");
export const when = (d: Date | string | null | undefined) => (d ? new Date(d).toLocaleString("fa-IR", { timeZone: "Asia/Tehran", dateStyle: "short", timeStyle: "short" }) : "—");
export const PAGE_SIZE = 50;
export const pageOf = (v: string | string[] | undefined) => Math.max(1, Math.min(10_000, Number(Array.isArray(v) ? v[0] : v) || 1));
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
