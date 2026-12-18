import { query, queryOne } from "@/core";
import { listDatacenters, isEnabled } from "@/datacenters";
import { num, when } from "@/web/format";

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
  const byDc = await query<{ datacenter: string; n: number }>("SELECT datacenter, count(*)::int AS n FROM services WHERE status='active' GROUP BY 1 ORDER BY 2 DESC");
  const dcs = await Promise.all(listDatacenters().map(async (d) => ({ id: d.id, title: d.title, ok: d.implemented && d.isConfigured(), on: await isEnabled(d.id) })));
  const cards: [string, string, string?][] = [
    ["کاربران", num(u?.total), `جدید ۲۴ساعت: ${num(u?.d1)}`],
    ["سرویس‌های فعال", num(s?.active), `معلق: ${num(s?.suspended)}`],
    ["پرداخت‌های در انتظار", num(pay?.n), `${num(pay?.sum)} تومان`],
    ["واریز تأییدشده — امروز", num(rev?.d1)],
    ["واریز ۷ روز اخیر", num(rev?.d7)],
    ["واریز ۳۰ روز اخیر", num(rev?.d30)],
    ["مجموع موجودی کاربران", num(bal?.sum)],
    ["گزارش مشکل (تست)", num(trial?.n)],
  ];
  return (
    <>
      <h2>داشبورد</h2>
      <div className="grid">{cards.map(([k, v, sub]) => (<div className="card" key={k}><div className="k">{k}</div><div className="v">{v}</div>{sub && <div className="k">{sub}</div>}</div>))}</div>
      {(pay?.n ?? 0) > 0 && <p><a className="btn pri" href="/admin/payments">بررسی {num(pay?.n)} پرداخت در انتظار ←</a></p>}
      <div className="tw"><table><thead><tr><th>دیتاسنتر</th><th>تنظیم‌شده</th><th>در منوی خرید</th><th>سرویس فعال</th></tr></thead><tbody>
        {dcs.map((d) => (<tr key={d.id}><td>{d.title} <span className="mut ltr">({d.id})</span></td><td><span className={`pill ${d.ok ? "ok" : "warn"}`}>{d.ok ? "بله" : "خیر"}</span></td><td><span className={`pill ${d.on ? "ok" : "bad"}`}>{d.on ? "روشن" : "خاموش"}</span></td><td>{num(byDc.find((x) => x.datacenter === d.id)?.n ?? 0)}</td></tr>))}
      </tbody></table></div>
      <p className="mut">آخرین بروزرسانی: {when(new Date())}</p>
    </>
  );
}
