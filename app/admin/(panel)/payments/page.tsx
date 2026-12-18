import { query } from "@/core";
import { PAGE_SIZE, num, one, pageOf, when } from "@/web/format";
import { Act } from "../../_c/client";

const ST: Record<string, [string, string]> = { pending: ["در انتظار", "warn"], approved: ["تأیید شده", "ok"], rejected: ["رد شده", "bad"] };

export default async function Payments({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const st = ["pending", "approved", "rejected", "all"].includes(one(sp.s)) ? one(sp.s) : "pending";
  const page = pageOf(sp.page);
  const rows = await query<{ id: number; user_id: number; username: string | null; amount: number; status: string; created_at: Date; has_receipt: boolean }>(
    `SELECT p.id, p.user_id, u.username, p.amount, p.status, p.created_at, (p.receipt_file_id IS NOT NULL) AS has_receipt
       FROM payments p JOIN users u ON u.id=p.user_id ${st === "all" ? "" : "WHERE p.status=$1"} ORDER BY p.id DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`, st === "all" ? [] : [st]);
  const tab = (k: string, t: string) => <a key={k} className={`btn ${st === k ? "pri" : ""}`} href={`/admin/payments?s=${k}`}>{t}</a>;
  return (
    <>
      <h2>پرداخت‌ها</h2>
      <div className="row" style={{ marginBottom: 12 }}>{tab("pending", "در انتظار")}{tab("approved", "تأیید شده")}{tab("rejected", "رد شده")}{tab("all", "همه")}</div>
      <div className="tw"><table><thead><tr><th>#</th><th>کاربر</th><th>مبلغ (تومان)</th><th>وضعیت</th><th>تاریخ</th><th>رسید</th><th>عملیات</th></tr></thead><tbody>
        {rows.slice(0, PAGE_SIZE).map((p) => (
          <tr key={p.id}>
            <td>{p.id}</td>
            <td><a className="ltr" href={`/admin/users/${p.user_id}`}>{p.user_id}</a> <span className="mut ltr">{p.username ? `@${p.username}` : ""}</span></td>
            <td>{num(p.amount)}</td>
            <td><span className={`pill ${ST[p.status]?.[1] ?? ""}`}>{ST[p.status]?.[0] ?? p.status}</span></td>
            <td>{when(p.created_at)}</td>
            <td>{p.has_receipt ? <a href={`/api/admin/payments/${p.id}/receipt`} target="_blank" rel="noopener noreferrer">مشاهده</a> : "—"}</td>
            <td>{p.status === "pending" && (<div className="row"><Act url={`/api/admin/payments/${p.id}`} body={{ action: "approve" }} label="✅ تأیید" cls="ok" confirm={`تأیید پرداخت #${p.id} به مبلغ ${num(p.amount)} تومان؟`} /><Act url={`/api/admin/payments/${p.id}`} body={{ action: "reject" }} label="❌ رد" cls="bad" confirm={`رد پرداخت #${p.id}؟`} /></div>)}</td>
          </tr>
        ))}
        {rows.length === 0 && <tr><td colSpan={7} className="mut">موردی نیست.</td></tr>}
      </tbody></table></div>
      <div className="pager">{page > 1 && <a className="btn" href={`/admin/payments?s=${st}&page=${page - 1}`}>→ قبلی</a>}{rows.length > PAGE_SIZE && <a className="btn" href={`/admin/payments?s=${st}&page=${page + 1}`}>بعدی ←</a>}</div>
    </>
  );
}
