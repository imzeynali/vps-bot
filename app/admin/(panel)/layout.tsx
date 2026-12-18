import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { requireSession, webEnabled } from "@/web/auth";
import { LogoutButtons } from "../_c/client";

const NAV: [string, string][] = [
  ["/admin", "📊 داشبورد"], ["/admin/users", "👥 کاربران"], ["/admin/payments", "💳 پرداخت‌ها"], ["/admin/services", "🖥 سرویس‌ها"],
  ["/admin/plans", "🧩 پلن‌ها و قیمت"], ["/admin/datacenters", "🌐 دیتاسنترها"], ["/admin/settings", "⚙️ تنظیمات"], ["/admin/broadcast", "📣 پیام همگانی"], ["/admin/audit", "🧾 لاگ عملیات"],
];

export default async function PanelLayout({ children }: { children: ReactNode }) {
  if (!webEnabled()) notFound();
  const s = await requireSession();
  return (
    <div className="shell">
      <aside className="side">
        <h1>🛡 پنل مدیریت</h1>
        {NAV.map(([h, t]) => (<a key={h} href={h}>{t}</a>))}
        <div className="sp" />
        <div className="mut" style={{ padding: "0 10px", fontSize: 12 }}>ادمین <span className="ltr">{s.adminId}</span></div>
        <div className="row" style={{ padding: "6px 10px" }}><LogoutButtons /></div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
