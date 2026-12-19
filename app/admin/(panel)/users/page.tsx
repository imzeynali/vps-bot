import Link from "next/link";
import { query } from "@/core";
import { PAGE_SIZE, num, one, pageOf, when } from "@/web/format";
import { Avatar, DT, Pager, SearchBar } from "../../_c/ui";

export default async function Users({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = one(sp.q).trim().slice(0, 64);
  const page = pageOf(sp.page);
  const isId = /^\d{1,15}$/.test(q);
  const where = q ? "WHERE u.id = $1 OR u.username ILIKE $2" : "";
  const params: unknown[] = q ? [isId ? Number(q) : -1, `%${q.replace(/^@/, "").replace(/[%_]/g, "")}%`] : [];
  const rows = await query<{ id: number; username: string | null; balance: number; created_at: Date; services: number }>(
    `SELECT u.id, u.username, u.balance, u.created_at, (SELECT count(*)::int FROM services s WHERE s.user_id=u.id AND s.status IN ('active','suspended')) AS services
       FROM users u ${where} ORDER BY u.created_at DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`, params);
  const link = (p: number) => `/admin/users?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`;
  return (
    <>
      <SearchBar value={q} placeholder="آیدی عددی یا یوزرنیم" />
      <DT head={["کاربر", "آیدی", "موجودی (تومان)", "سرویس فعال", "عضویت"]} empty="کاربری پیدا نشد." rows={rows.slice(0, PAGE_SIZE).map((r) => ({
        key: r.id,
        cells: [
          <Link key="n" href={`/admin/users/${r.id}`} className="row" style={{ flexWrap: "nowrap" }}><Avatar name={r.username} /><span className="ltr">{r.username ? `@${r.username}` : "بدون یوزرنیم"}</span></Link>,
          <Link key="i" className="ltr mut" href={`/admin/users/${r.id}`}>{r.id}</Link>,
          <b key="b">{num(r.balance)}</b>,
          num(r.services),
          <span key="c" className="mut">{when(r.created_at)}</span>,
        ],
      }))} />
      <Pager prev={page > 1 ? link(page - 1) : undefined} next={rows.length > PAGE_SIZE ? link(page + 1) : undefined} />
    </>
  );
}
