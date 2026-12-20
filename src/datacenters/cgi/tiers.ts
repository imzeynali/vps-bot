/**
 * ترافیک ماهانه‌ی پلن‌های CGI بر اساس «مشخصات» (هسته-رم(GB)-دیسک(GB)) — نه ترتیب لیست، چون هر لوکیشن
 * فقط بعضی پلن‌ها را دارد. قیمت‌ها در BURST_MONTHLY (seed.ts) است. مقدارها گیگابایت (۵۱۲ = ۰٫۵ ترابایت).
 */
export const TRAFFIC_GB_BY_SPEC: Record<string, number> = {
  "1-1-10": 512, // 0.5 TB
  "1-2-20": 1024, // 1 TB
  "2-4-40": 2048, // 2 TB
  "2-8-80": 4096, // 4 TB
  "3-8-80": 4608, // 4.5 TB
};
export const specKey = (cpu: number, ramGb: number, diskGb: number) => `${cpu}-${ramGb}-${diskGb}`;
/** بهای هر ترابایت ترافیک اضافه (تومان)؛ قابل تغییر با settings.cgi_traffic_price_tb */
export const DEFAULT_TRAFFIC_PRICE_TB = 370_000;
