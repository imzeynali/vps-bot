import { query } from "@/core";
import { PAGE_SIZE, num, one, pageOf, when } from "@/web/format";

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
  const more = rows.length > PAGE_SIZE;
  const link = (p: number) => `/admin/users?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`;
  return (
    <>
      <h2>کاربران</h2>
      <form className="row" style={{ marginBottom: 12 }}><input name="q" defaultValue={q} placeholder="آیدی عددی یا یوزرنیم" /><button className="pri">جستجو</button></form>
      <div className="tw"><table><thead><tr><th>آیدی</th><th>یوزرنیم</th><th>موجودی (تومان)</th><th>سرویس فعال</th><th>عضویت</th></tr></thead><tbody>
        {rows.slice(0, PAGE_SIZE).map((r) => (<tr key={r.id}><td><a className="ltr" href={`/admin/users/${r.id}`}>{r.id}</a></td><td className="ltr">{r.username ? `@${r.username}` : "—"}</td><td>{num(r.balance)}</td><td>{r.services}</td><td>{when(r.created_at)}</td></tr>))}
        {rows.length === 0 && <tr><td colSpan={5} className="mut">کاربری پیدا نشد.</td></tr>}
      </tbody></table></div>
      <div className="pager">{page > 1 && <a className="btn" href={link(page - 1)}>→ قبلی</a>}{more && <a className="btn" href={link(page + 1)}>بعدی ←</a>}</div>
    </>
  );
}
