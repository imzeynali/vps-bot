import { getDatacenter } from "@/datacenters";

/** پرچم دیتاسنتر در مسیر «خرید سرور ابری»: ایران 🇮🇷، خارج 🇪🇺 */
export const dcFlag = (id: string) => (getDatacenter(id)?.region === "ir" ? "🇮🇷" : "🇪🇺");
