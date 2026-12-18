import { query } from "@/core";
import { when } from "@/web/format";

export default async function Audit() {
  const rows = await query<{ id: number; admin_id: number; action: string; target: string | null; detail: unknown; ip: string | null; created_at: Date }>("SELECT id, admin_id, action, target, detail, ip, created_at FROM admin_audit ORDER BY id DESC LIMIT 200");
  return (
    <>
      <h2>لاگ عملیات ادمین‌ها</h2>
      <div className="tw"><table><thead><tr><th>زمان</th><th>ادمین</th><th>عملیات</th><th>هدف</th><th>جزئیات</th><th>IP</th></tr></thead><tbody>
        {rows.map((r) => (<tr key={r.id}><td>{when(r.created_at)}</td><td className="ltr">{r.admin_id}</td><td className="ltr">{r.action}</td><td className="ltr">{r.target ?? "—"}</td><td className="ltr mut" style={{ whiteSpace: "normal", maxWidth: 360 }}>{r.detail ? JSON.stringify(r.detail).slice(0, 200) : ""}</td><td className="ltr">{r.ip}</td></tr>))}
        {rows.length === 0 && <tr><td colSpan={6} className="mut">—</td></tr>}
      </tbody></table></div>
    </>
  );
}
