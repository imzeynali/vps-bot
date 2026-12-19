import Link from "next/link";
import { Check, ImageIcon, X } from "lucide-react";
import { query } from "@/core";
import { PAGE_SIZE, num, one, pageOf, when } from "@/web/format";
import { Act } from "../../_c/client";
import { Badge, DT, Pager, Tabs } from "../../_c/ui";

const ST: Record<string, [string, "ok" | "warn" | "bad"]> = { pending: ["در انتظار", "warn"], approved: ["تأیید شده", "ok"], rejected: ["رد شده", "bad"] };

export default async function Payments({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const st = ["pending", "approved", "rejected", "all"].includes(one(sp.s)) ? one(sp.s) : "pending";
  const page = pageOf(sp.page);
  const rows = await query<{ id: number; user_id: number; username: string | null; amount: number; status: string; created_at: Date; has_receipt: boolean }>(
    `SELECT p.id, p.user_id, u.username, p.amount, p.status, p.created_at, (p.receipt_file_id IS NOT NULL) AS has_receipt
       FROM payments p JOIN users u ON u.id=p.user_id ${st === "all" ? "" : "WHERE p.status=$1"} ORDER BY p.id DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`, st === "all" ? [] : [st]);
  const href = (s: string, p = 1) => `/admin/payments?s=${s}${p > 1 ? `&page=${p}` : ""}`;
  return (
    <>
      <Tabs active={st} items={[{ key: "pending", label: "در انتظار", href: href("pending") }, { key: "approved", label: "تأیید شده", href: href("approved") }, { key: "rejected", label: "رد شده", href: href("rejected") }, { key: "all", label: "همه", href: href("all") }]} />
      <DT actions head={["#", "کاربر", "مبلغ (تومان)", "وضعیت", "تاریخ", "رسید", "عملیات"]} empty="موردی نیست." rows={rows.slice(0, PAGE_SIZE).map((p) => ({
        key: p.id,
        cells: [
          <span key="i" className="mut">{num(p.id)}</span>,
          <Link key="u" className="ltr" href={`/admin/users/${p.user_id}`}>{p.username ? `@${p.username}` : p.user_id}</Link>,
          <b key="a">{num(p.amount)}</b>,
          <Badge key="s" tone={ST[p.status]?.[1] ?? ""}>{ST[p.status]?.[0] ?? p.status}</Badge>,
          <span key="d" className="mut">{when(p.created_at)}</span>,
          p.has_receipt ? <a key="r" className="btn sm" href={`/api/admin/payments/${p.id}/receipt`} target="_blank" rel="noopener noreferrer"><ImageIcon size={15} />مشاهده</a> : <span key="r" className="mut">—</span>,
          p.status === "pending" ? (
            <div key="x" className="row">
              <Act url={`/api/admin/payments/${p.id}`} body={{ action: "approve" }} label={<><Check size={16} />تأیید</>} cls="ok" confirm={`پرداخت #${num(p.id)} به مبلغ ${num(p.amount)} تومان تأیید شود؟`} />
              <Act url={`/api/admin/payments/${p.id}`} body={{ action: "reject" }} label={<><X size={16} />رد</>} cls="bad" confirm={`پرداخت #${num(p.id)} رد شود؟`} />
            </div>
          ) : null,
        ],
      }))} />
      <Pager prev={page > 1 ? href(st, page - 1) : undefined} next={rows.length > PAGE_SIZE ? href(st, page + 1) : undefined} />
    </>
  );
}
