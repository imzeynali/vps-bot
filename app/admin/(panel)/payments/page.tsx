import Link from "next/link";
import { query } from "@/core";
import { PAGE_SIZE, num, one, pageOf, when } from "@/web/format";
import { Badge, DT, Pager, Tabs } from "../../_c/ui";

const ST: Record<string, [string, "ok" | "warn" | "bad"]> = { pending: ["در انتظار", "warn"], approved: ["تأیید شده", "ok"], rejected: ["رد شده", "bad"] };

export default async function Payments({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const st = ["approved", "rejected", "all"].includes(one(sp.s)) ? one(sp.s) : "approved";
  const page = pageOf(sp.page);
  const rows = await query<{ id: number; user_id: number; username: string | null; amount: number; status: string; created_at: Date }>(
    `SELECT p.id, p.user_id, u.username, p.amount, p.status, p.created_at
       FROM payments p JOIN users u ON u.id=p.user_id ${st === "all" ? "" : "WHERE p.status=$1"} ORDER BY p.id DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`, st === "all" ? [] : [st]);
  const href = (s: string, p = 1) => `/admin/payments?s=${s}${p > 1 ? `&page=${p}` : ""}`;
  return (
    <>
      <Tabs active={st} items={[{ key: "approved", label: "تأیید شده", href: href("approved") }, { key: "rejected", label: "رد شده", href: href("rejected") }, { key: "all", label: "همه", href: href("all") }]} />
      <DT head={["#", "کاربر", "مبلغ (تومان)", "وضعیت", "تاریخ"]} empty="موردی نیست." rows={rows.slice(0, PAGE_SIZE).map((p) => ({
        key: p.id,
        cells: [
          <span key="i" className="mut">{num(p.id)}</span>,
          <Link key="u" className="ltr" href={`/admin/users/${p.user_id}`}>{p.username ? `@${p.username}` : p.user_id}</Link>,
          <b key="a">{num(p.amount)}</b>,
          <Badge key="s" tone={ST[p.status]?.[1] ?? ""}>{ST[p.status]?.[0] ?? p.status}</Badge>,
          <span key="d" className="mut">{when(p.created_at)}</span>,
        ],
      }))} />
      <Pager prev={page > 1 ? href(st, page - 1) : undefined} next={rows.length > PAGE_SIZE ? href(st, page + 1) : undefined} />
    </>
  );
}
