import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { requireSession, webEnabled } from "@/web/auth";
import { Shell } from "../_c/shell";

export default async function PanelLayout({ children }: { children: ReactNode }) {
  if (!webEnabled()) notFound();
  const s = await requireSession();
  return <Shell adminId={s.adminId}>{children}</Shell>;
}
