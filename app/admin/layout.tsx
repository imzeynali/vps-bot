import type { ReactNode } from "react";
import "./admin.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "پنل مدیریت", robots: { index: false, follow: false } };

export default function AdminRoot({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
