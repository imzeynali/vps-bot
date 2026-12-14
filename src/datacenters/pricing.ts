/**
 * قیمت ساعتی (تومان) «تصادفی» متناسب با مشخصات: cores×1500 + ramGB×1000 + diskGB×15، ضرب در ضریب تصادفی ۰٫۹ تا ۱٫۲۵، گرد به ۱۰ تومان.
 * فقط جایگزین موقت است و ربطی به هزینه‌ی واقعی دیتاسنتر ندارد؛ قیمت واقعی را از پنل ادمین بگذارید.
 */
export interface Specs { cores: number; ramMb: number; diskGb: number }
export function randomHourlyPrice(p: Specs, rnd: () => number = Math.random): number {
  const base = p.cores * 1500 + (p.ramMb / 1024) * 1000 + p.diskGb * 15;
  return Math.max(100, Math.round((base * (0.9 + rnd() * 0.35)) / 10) * 10);
}
