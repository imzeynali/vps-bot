import Link from "next/link";
import { BellRing, CircleCheck, CircleX, CreditCard, Globe, Megaphone, Server, TriangleAlert, UserPlus, Users, Wallet, type LucideIcon } from "lucide-react";
import { query, queryOne } from "@/core";
import { listDatacenters, isEnabled, isSoldOut } from "@/datacenters";
import { ago, compact, dayLabel, num, when } from "@/web/format";
import { Badge, DT, Empty, Stat } from "../_c/ui";

const PAY: Record<string, [string, "ok" | "warn" | "bad"]> = { pending: ["در انتظار", "warn"], approved: ["تأیید شده", "ok"], rejected: ["رد شده", "bad"] };

interface Ev { k: "user" | "payment" | "service"; id: number; a: string | null; amount: number; at: Date }
const EV: Record<Ev["k"], { icon: LucideIcon; tone: string }> = { user: { icon: UserPlus, tone: "" }, payment: { icon: Wallet, tone: "" }, service: { icon: Server, tone: "" } };
function evText(e: Ev): [string, string, boolean] {
  if (e.k === "user") return ["کاربر جدید", e.a ? `@${e.a}` : `ID ${e.id}`, true];
  if (e.k === "service") return ["سرویس جدید ساخته شد", `#${e.id} · ${e.a ?? ""}`, true];
  const st = PAY[e.a ?? ""]?.[0] ?? "";
  return [`پرداخت ${st}`, `${num(e.amount)} تومان`, false];
}

export default async function Dashboard() {
  const [u, s, pay, rev, bal, trial] = await Promise.all([
    queryOne<{ total: number; d1: number }>("SELECT count(*)::int AS total, count(*) FILTER (WHERE created_at > now() - interval '1 day')::int AS d1 FROM users"),
    queryOne<{ active: number; suspended: number }>("SELECT count(*) FILTER (WHERE status='active')::int AS active, count(*) FILTER (WHERE status='suspended')::int AS suspended FROM services"),
    queryOne<{ n: number; sum: number }>("SELECT count(*)::int AS n, COALESCE(sum(amount),0)::bigint AS sum FROM payments WHERE status='pending'"),
    queryOne<{ d1: number; d7: number; d30: number }>(
      `SELECT COALESCE(sum(amount) FILTER (WHERE approved_at > now() - interval '1 day'),0)::bigint AS d1,
              COALESCE(sum(amount) FILTER (WHERE approved_at > now() - interval '7 days'),0)::bigint AS d7,
              COALESCE(sum(amount) FILTER (WHERE approved_at > now() - interval '30 days'),0)::bigint AS d30 FROM payments WHERE status='approved'`),
    queryOne<{ sum: number }>("SELECT COALESCE(sum(balance),0)::bigint AS sum FROM users"),
    queryOne<{ n: number }>("SELECT count(*)::int AS n FROM services WHERE status='active' AND trial_issue"),
  ]);
  const [byDc, days, events, latest] = await Promise.all([
    query<{ datacenter: string; n: number }>("SELECT datacenter, count(*)::int AS n FROM services WHERE status='active' GROUP BY 1"),
    query<{ day: string; sum: number }>(
      `SELECT to_char(d::date,'YYYY-MM-DD') AS day, COALESCE(sum(p.amount),0)::bigint AS sum
         FROM generate_series(current_date - interval '13 days', current_date, interval '1 day') d
         LEFT JOIN payments p ON p.status='approved' AND p.approved_at >= d AND p.approved_at < d + interval '1 day'
        GROUP BY d ORDER BY d`),
    query<Ev>(
      `(SELECT 'user' AS k, u.id::bigint AS id, u.username AS a, 0::bigint AS amount, u.created_at AS at FROM users u ORDER BY u.created_at DESC LIMIT 6)
       UNION ALL (SELECT 'payment', p.id::bigint, p.status, p.amount::bigint, p.created_at FROM payments p ORDER BY p.created_at DESC LIMIT 6)
       UNION ALL (SELECT 'service', s.id::bigint, s.datacenter, 0::bigint, s.created_at FROM services s ORDER BY s.created_at DESC LIMIT 6)
       ORDER BY at DESC LIMIT 6`),
    query<{ id: number; user_id: number; username: string | null; amount: number; status: string; created_at: Date }>(
      "SELECT p.id, p.user_id, u.username, p.amount, p.status, p.created_at FROM payments p JOIN users u ON u.id=p.user_id ORDER BY p.id DESC LIMIT 6"),
  ]);
  const dcs = await Promise.all(listDatacenters().map(async (d) => ({ id: d.id, title: d.title, ok: d.implemented && d.isConfigured(), on: await isEnabled(d.id), soldOut: await isSoldOut(d.id) })));
  const max = Math.max(1, ...days.map((d) => Number(d.sum)));
  const total14 = days.reduce((a, d) => a + Number(d.sum), 0);

  return (
    <>
      <div className="cols">
        <section className="card hero">
          <div>
            <div className="k">واریز تأییدشده · ۳۰ روز اخیر</div>
            <div className="big">{num(rev?.d30)}<small>تومان</small></div>
          </div>
          <div className="mini">
            <div><span className="k">امروز</span><b>{num(rev?.d1)}</b></div>
            <div><span className="k">۷ روز اخیر</span><b>{num(rev?.d7)}</b></div>
            <div><span className="k">موجودی کاربران</span><b>{num(bal?.sum)}</b></div>
          </div>
          <div className="row">
            <Link className="btn pri" href="/admin/payments"><CreditCard size={17} />{(pay?.n ?? 0) > 0 ? `بررسی ${num(pay?.n)} پرداخت در انتظار` : "پرداخت‌ها"}</Link>
            <Link className="btn ghost" href="/admin/broadcast"><Megaphone size={17} />پیام همگانی</Link>
          </div>
        </section>

        <section className="card">
          <div className="ch"><div className="ct"><Globe size={18} />دیتاسنترها</div><Link href="/admin/datacenters" className="k">مدیریت</Link></div>
          <div className="list">
            {dcs.map((d) => (
              <div className="li tight" key={d.id}>
                <div><b>{d.title}</b>{(byDc.find((x) => x.datacenter === d.id)?.n ?? 0) > 0 && <small>{num(byDc.find((x) => x.datacenter === d.id)?.n)} سرویس فعال</small>}</div>
                <div className="end">{!d.ok ? <Badge tone="warn">تنظیم‌نشده</Badge> : d.on && d.soldOut ? <Badge tone="bad">ناموجود</Badge> : <Badge tone={d.on ? "ok" : "bad"}>{d.on ? "در منوی خرید" : "خاموش"}</Badge>}</div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="stats">
        <Stat icon={Users} label="کاربران" value={num(u?.total)} sub={`جدید ۲۴ ساعت: ${num(u?.d1)}`} />
        <Stat icon={Server} label="سرویس‌های فعال" value={num(s?.active)} sub={`معلق: ${num(s?.suspended)}`} />
        <Stat icon={Wallet} label="پرداخت در انتظار" value={num(pay?.n)} sub={`${num(pay?.sum)} تومان`} tone={(pay?.n ?? 0) > 0 ? "warn" : ""} />
        <Stat icon={TriangleAlert} label="گزارش مشکل (تست)" value={num(trial?.n)} tone={(trial?.n ?? 0) > 0 ? "bad" : ""} sub="نیازمند بررسی" />
      </div>

      <div className="cols">
        <section className="card">
          <div className="ch"><div className="ct"><CreditCard size={18} />واریز ۱۴ روز اخیر</div><span className="k">مجموع: {num(total14)} تومان</span></div>
          <div className="bars" role="img" aria-label="نمودار واریز روزانه">
            <span className="ymax">{compact(max)}</span>
            {days.map((d, i) => (
              <div key={d.day} className={`bar ${i === days.length - 1 ? "today" : ""}`} title={`${dayLabel(d.day)}: ${num(d.sum)} تومان`}>
                <i style={{ height: `${Math.max(2, (Number(d.sum) / max) * 100)}%` }} />
                <span>{i % 2 === (days.length - 1) % 2 ? dayLabel(d.day) : ""}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="card">
          <div className="ch"><div className="ct"><BellRing size={18} />آخرین رویدادها</div></div>
          {events.length === 0 ? <Empty text="هنوز رویدادی ثبت نشده." /> : (
            <div className="list">
              {events.map((e) => {
                const I = EV[e.k].icon;
                const [t, sub, isLtr] = evText(e);
                const bad = e.k === "payment" && e.a === "rejected";
                return (
                  <div className="li" key={`${e.k}${e.id}`}>
                    <div className={`chip ${bad ? "bad" : e.k === "payment" && e.a === "pending" ? "warn" : ""}`}>{bad ? <CircleX size={17} /> : e.k === "payment" && e.a === "approved" ? <CircleCheck size={17} /> : <I size={17} />}</div>
                    <div><b>{t}</b><small className={isLtr ? "ltr" : ""} style={isLtr ? { display: "block", textAlign: "right" } : undefined}>{sub}</small></div>
                    <small className="end">{ago(e.at)}</small>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <div className="ch" style={{ marginTop: 6 }}><div className="ct">آخرین پرداخت‌ها</div><Link href="/admin/payments?s=all" className="k">مشاهده همه</Link></div>
      <DT head={["#", "کاربر", "مبلغ (تومان)", "وضعیت", "زمان"]} rows={latest.map((p) => ({
        key: p.id,
        cells: [
          <span key="i" className="mut">{num(p.id)}</span>,
          <Link key="u" className="ltr" href={`/admin/users/${p.user_id}`}>{p.username ? `@${p.username}` : p.user_id}</Link>,
          <b key="a">{num(p.amount)}</b>,
          <Badge key="s" tone={PAY[p.status]?.[1] ?? ""}>{PAY[p.status]?.[0] ?? p.status}</Badge>,
          <span key="t" className="mut">{when(p.created_at)}</span>,
        ],
      }))} />
    </>
  );
}
