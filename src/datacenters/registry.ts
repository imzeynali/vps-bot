import { getFlag, queryOne, setFlag } from "@/core";
import type { DatacenterProvider, Region } from "./types";

const providers = new Map<string, DatacenterProvider>();

export function registerDatacenter(p: DatacenterProvider) {
  if (!/^[a-z0-9_]+$/.test(p.id)) throw new Error(`شناسه‌ی دیتاسنتر نامعتبر: ${p.id}`);
  if (providers.has(p.id)) throw new Error(`دیتاسنتر تکراری: ${p.id}`);
  providers.set(p.id, p);
}

export const getDatacenter = (id: string) => providers.get(id);
export const listDatacenters = (region?: Region) => [...providers.values()].filter((p) => !region || p.region === region);

/** روشن/خاموش بودن در منوی خرید (پیش‌فرض: روشن). خاموش کردن روی سرویس‌های موجود اثری ندارد. */
export const isEnabled = (id: string) => getFlag(`dc_enabled:${id}`, true);
export const setEnabled = (id: string, on: boolean) => setFlag(`dc_enabled:${id}`, on);

/** «ناموجود» (دستی از پنل ادمین): در منو قرمز دیده می‌شود ولی خرید ندارد. سرویس‌های موجود بدون تغییر می‌مانند. */
export const isSoldOut = (id: string) => getFlag(`dc_soldout:${id}`, false);
export const setSoldOut = (id: string, on: boolean) => setFlag(`dc_soldout:${id}`, on);

/** ترتیب نمایش دیتاسنترها در منوی خرید (دیتاسنترهای دیگر فقط برای سرویس‌های موجود کار می‌کنند و در منو نیستند) */
export const MENU_DATACENTERS = ["cgi", "upcloud", "xzone", "pishgaman", "respina", "fanava"];

/** قابل خرید = پیاده‌سازی شده + تنظیم‌شده + روشن + موجود */
export async function isPurchasable(p: DatacenterProvider): Promise<boolean> {
  return p.implemented && p.isConfigured() && (await isEnabled(p.id)) && !(await isSoldOut(p.id));
}

/** دیتاسنتر یک سرویس (سرویس‌های قدیمی بدون مقدار = virtualizor) */
export async function datacenterIdOfService(serviceId: number): Promise<string> {
  const r = await queryOne<{ datacenter: string | null }>("SELECT datacenter FROM services WHERE id=$1", [serviceId]);
  return r?.datacenter || "virtualizor";
}
