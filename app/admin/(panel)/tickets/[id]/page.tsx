import Link from "next/link";
import { notFound } from "next/navigation";
import { queryOne } from "@/core";
import { getTicket, ticketMessages } from "@/lib/tickets";
import { fa, when } from "@/web/format";
import { Act } from "../../../_c/client";
import { STATUS } from "../status";
import { Reply, Meta } from "./forms";

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = /^\d{1,9}$/.test(id) ? await getTicket(Number(id)) : null;
  if (!t) notFound();
  const user = await queryOne<{ username: string | null }>("SELECT username FROM users WHERE id=$1", [t.user_id]);
  const name = user?.username ? `@${user.username}` : String(t.user_id);
  const url = `/api/admin/tickets/${t.id}`;
  const closed = t.status === "closed";
  return (
    <div className="card">
      <div className="row sb">
        <div className="row"><b>#{fa(t.id)} — {t.subject}</b><span className={`pill ${STATUS[t.status].tone}`}>{STATUS[t.status].label}</span></div>
        <Act url={url} body={{ action: closed ? "reopen" : "close" }} label={closed ? "بازکردن دوباره" : "بستن تیکت"} confirm={closed ? undefined : "این تیکت بسته شود؟"} />
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <Meta url={url} dept={t.dept} priority={t.priority} />
        <Link href={`/admin/users/${t.user_id}`}>کاربر: <bdi>{name}</bdi></Link>
      </div>
      <ol className="tl">
        {(await ticketMessages(t.id)).map((m) => (
          <li key={m.id} className={m.admin_id ? "adm" : ""}>
            <small>{m.admin_id ? "پشتیبانی" : <bdi>{name}</bdi>} · {when(m.created_at)}</small>
            {m.body && <p>{m.body}</p>}
            {m.photos.map((_, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <a key={i} href={`${url}/photo?m=${m.id}&i=${i}`} target="_blank" rel="noreferrer"><img src={`${url}/photo?m=${m.id}&i=${i}`} alt={`ضمیمه ${i + 1}`} /></a>
            ))}
          </li>
        ))}
      </ol>
      {!closed && <Reply url={url} />}
    </div>
  );
}
