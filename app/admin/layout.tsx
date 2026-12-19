import type { ReactNode } from "react";
import type { Viewport } from "next";
import "./admin.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "پنل مدیریت", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, viewportFit: "cover", themeColor: "#050806" };

// تم ذخیره‌شده قبل از اولین رندر اعمال می‌شود (بدون پرش رنگ)
const THEME_JS = `try{var t=localStorage.getItem("adm-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export default function AdminRoot({ children }: { children: ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: THEME_JS }} />
      {children}
    </>
  );
}
