const FA = "۰۱۲۳۴۵۶۷۸۹";
/** ارقام لاتین ← فارسی (فقط برای نمایش) */
export const fa = (s: string | number) => String(s).replace(/\d/g, (d) => FA[Number(d)]!);
export const num = (x: unknown) => fa(Number(x ?? 0).toLocaleString("en-US"));
/** مبلغ کوتاه برای محور نمودار: ۲٫۵ میلیون / ۴۰۰ هزار */
export const compact = (n: number) => {
  if (n >= 1e9) return `${fa((n / 1e9).toFixed(1).replace(/\.0$/, "").replace(".", "٫"))} میلیارد`;
  if (n >= 1e6) return `${fa((n / 1e6).toFixed(1).replace(/\.0$/, "").replace(".", "٫"))} میلیون`;
  if (n >= 1e3) return `${fa(Math.round(n / 1e3))} هزار`;
  return fa(n);
};
export const when = (d: Date | string | null | undefined) => {
  if (!d) return "—";
  const x = new Date(d);
  const o = { timeZone: "Asia/Tehran" } as const;
  return `${x.toLocaleDateString("fa-IR", { ...o, dateStyle: "short" })}  ${x.toLocaleTimeString("fa-IR", { ...o, hour: "2-digit", minute: "2-digit" })}`;
};
/** «۲۷ آذر» از رشته‌ی YYYY-MM-DD */
export const dayLabel = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("fa-IR", { timeZone: "UTC", day: "numeric", month: "short" });
/** «۳ ساعت پیش» */
export const ago = (d: Date | string) => {
  const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return "همین الان";
  if (s < 3600) return `${fa(Math.floor(s / 60))} دقیقه پیش`;
  if (s < 86400) return `${fa(Math.floor(s / 3600))} ساعت پیش`;
  return `${fa(Math.floor(s / 86400))} روز پیش`;
};
export const PAGE_SIZE = 50;
export const pageOf = (v: string | string[] | undefined) => Math.max(1, Math.min(10_000, Number(Array.isArray(v) ? v[0] : v) || 1));
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
