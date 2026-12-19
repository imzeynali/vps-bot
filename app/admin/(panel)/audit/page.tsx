import { query } from "@/core";
import { when } from "@/web/format";
import { DT } from "../../_c/ui";

export default async function Audit() {
  const rows = await query<{ id: number; admin_id: number; action: string; target: string | null; detail: unknown; ip: string | null; created_at: Date }>("SELECT id, admin_id, action, target, detail, ip, created_at FROM admin_audit ORDER BY id DESC LIMIT 200");
  return (
    <DT head={["زمان", "ادمین", "عملیات", "هدف", "جزئیات", "IP"]} empty="هنوز عملیاتی ثبت نشده." rows={rows.map((r) => ({
      key: r.id,
      cells: [
        <span key="t" className="mut">{when(r.created_at)}</span>,
        <span key="a" className="ltr mono">{r.admin_id}</span>,
        <span key="c" className="ltr mono">{r.action}</span>,
        <span key="g" className="ltr mono">{r.target ?? "—"}</span>,
        <span key="d" className="ltr mut mono" style={{ display: "block", maxWidth: 360, overflow: "hidden", textOverflow: "ellipsis" }}>{r.detail ? JSON.stringify(r.detail).slice(0, 200) : ""}</span>,
        <span key="p" className="ltr mono">{r.ip}</span>,
      ],
    }))} />
  );
}
