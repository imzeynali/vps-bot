import Link from "next/link";
import { query } from "@/core";
import type { Ticket, TicketStatus } from "@/lib/tickets";
import { PAGE_SIZE, ago, fa, one, pageOf } from "@/web/format";
import { Avatar, Empty, PageHead, Pager } from "../../_c/ui";
import { STATUS } from "./status";

export default async function Tickets({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const s = one(sp.s);
  const active = s in STATUS ? (s as TicketStatus) : "";
  const page = pageOf(sp.page);
  const counts = await query<{ status: TicketStatus; n: number }>("SELECT status, count(*)::int AS n FROM tickets GROUP BY status");
  const count = (k: string) => counts.filter((c) => !k || c.status === k).reduce((a, c) => a + c.n, 0);
  const rows = await query<Ticket & { username: string | null; last: string; by_admin: boolean }>(
    `SELECT t.*, u.username, m.body AS last, m.admin_id IS NOT NULL AS by_admin
       FROM tickets t JOIN users u ON u.id=t.user_id
       JOIN LATERAL (SELECT body, admin_id FROM ticket_messages WHERE ticket_id=t.id ORDER BY id DESC LIMIT 1) m ON true
      WHERE $1 = '' OR t.status = $1
      ORDER BY t.updated_at DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`, [active]);
  const link = (k: string, p = 1) => `/admin/tickets?${new URLSearchParams({ ...(k ? { s: k } : {}), ...(p > 1 ? { page: String(p) } : {}) })}`;
  return (
    <>
      <PageHead title="پشتیبانی" sub="تیکت‌های کاربران را اینجا پیگیری کنید." />
      <div className="chips">
        {["", ...Object.keys(STATUS)].map((k) => (
          <Link key={k} href={link(k)} className={`${k} ${k === active ? "on" : ""}`}>
            {k ? STATUS[k as TicketStatus].label : "همه"}<b>{fa(count(k))}</b>
          </Link>
        ))}
      </div>
      {rows.length === 0 && <div className="tw"><Empty text="تیکتی در این دسته نیست." /></div>}
      {rows.slice(0, PAGE_SIZE).map((t) => (
        <Link key={t.id} href={`/admin/tickets/${t.id}`} className={`tk ${t.status}`}>
          <Avatar name={t.username} />
          <div className="tk-b">
            <div><b>{t.subject}</b> <small>#{fa(t.id)} · {t.dept} · <bdi>{t.username ? `@${t.username}` : t.user_id}</bdi></small></div>
            <p>{t.by_admin ? "پشتیبانی" : "کاربر"}: {t.last || "📎 عکس"}</p>
          </div>
          <div className="tk-e"><span className={`pill ${STATUS[t.status].tone}`}>{STATUS[t.status].label}</span><small>{ago(t.updated_at)}</small></div>
        </Link>
      ))}
      <Pager prev={page > 1 ? link(active, page - 1) : undefined} next={rows.length > PAGE_SIZE ? link(active, page + 1) : undefined} />
    </>
  );
}
