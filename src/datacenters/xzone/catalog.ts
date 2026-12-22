/**
 * جدول ثابت پلن‌های KVM ایکس‌زون: قیمت فروش (تومان) و مشخصات.
 *  - قیمت‌ها قیمت فروش خود شماست (API فقط قیمت عمده‌فروشی یورویی می‌دهد).
 *  - مشخصات از سایت x-zoneservers.com (بلاگ قیمت ساعتی، به‌روزرسانی ۲۰۲۶/۱۰/۱۵)؛ فقط وقتی API مشخصات ندهد استفاده می‌شود.
 * برای تغییر گروهی قیمت‌ها: اعداد را عوض کنید، PRICE_VERSION را یکی بالا ببرید و xzone:seed را اجرا کنید.
 */
export const PRICE_VERSION = 1;

export interface KnownPlan { name: string; hourly: number; monthly: number; cpu: number; ramMb: number; diskGb: number }

const PLANS: Record<string, KnownPlan> = {
  i: { name: "VPS I KVM", hourly: 2260, monthly: 1627200, cpu: 1, ramMb: 2048, diskGb: 20 },
  ii: { name: "VPS II KVM", hourly: 3514, monthly: 2530080, cpu: 2, ramMb: 4096, diskGb: 40 },
  iii: { name: "VPS III KVM", hourly: 8290, monthly: 5968800, cpu: 2, ramMb: 8192, diskGb: 60 },
  iv: { name: "VPS IV KVM", hourly: 12574, monthly: 9053280, cpu: 4, ramMb: 16384, diskGb: 80 },
  v: { name: "VPS V KVM", hourly: 22541, monthly: 16229520, cpu: 6, ramMb: 24576, diskGb: 100 },
  vi: { name: "VPS VI KVM", hourly: 48275, monthly: 34758000, cpu: 8, ramMb: 32768, diskGb: 120 },
};
export const KNOWN_PLANS = Object.values(PLANS);

/** پلن متناظر با نام محصول API؛ پلن‌های Streaming و Windows قیمت جدا دارند و تطبیق داده نمی‌شوند */
export function knownPlan(productName: string): KnownPlan | null {
  if (/stream|windows/i.test(productName)) return null;
  const m = /\bvps[\s_-]*(iii|ii|iv|vi|v|i)[\s_-]*kvm\b/i.exec(productName);
  return m ? PLANS[m[1]!.toLowerCase()]! : null;
}
