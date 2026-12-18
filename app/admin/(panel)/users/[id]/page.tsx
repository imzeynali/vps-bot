import { notFound } from "next/navigation";
import { query, queryOne } from "@/core";
import { num, when } from "@/web/format";
import { MiniForm } from "../../../_c/client";

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,15}$/.test(id)) notFound();
  const u = await queryOne<{ id: number; username: string | null; balance: number; referrer_id: number | null; created_at: Date }>("SELECT id, username, balance, referrer_id, created_at FROM users WHERE id=$1", [Number(id)]);
  if (!u) notFound();
  const [svcs, pays, adjs, refs] = await Promise.all([
    query<{ id: number; plan: string; ip: string | null; status: string; power: string; datacenter: string; billing_mode: string; created_at: Date }>(
      "SELECT s.id, p.name AS plan, s.ip, s.status, s.power, s.datacenter, s.billing_mode, s.created_at FROM services s JOIN plans p ON p.id=s.plan_id WHERE s.user_id=$1 ORDER BY s.id DESC LIMIT 50", [u.id]),
    query<{ id: number; amount: number; status: string; created_at: Date }>("SELECT id, amount, status, created_at FROM payments WHERE user_id=$1 ORDER BY id DESC LIMIT 20", [u.id]),
    query<{ id: number; admin_id: number; amount: number; balance_after: number; created_at: Date }>("SELECT id, admin_id, amount, balance_after, created_at FROM balance_adjustments WHERE user_id=$1 ORDER BY id DESC LIMIT 20", [u.id]),
    queryOne<{ n: number; sum: number }>("SELECT count(*)::int AS n, COALESCE(sum(amount),0)::bigint AS sum FROM referral_earnings WHERE referrer_id=$1", [u.id]),
  ]);
  return (
    <>
      <h2>کاربر <span className="ltr">{u.id}</span> {u.username && <span className="mut ltr">@{u.username}</span>}</h2>
      <div className="grid">
        <div className="card"><div className="k">موجودی</div><div className="v">{num(u.balance)}</div></div>
        <div className="card"><div className="k">عضویت</div><div>{when(u.created_at)}</div></div>
        <div className="card"><div className="k">معرف</div><div>{u.referrer_id ? <a className="ltr" href={`/admin/users/${u.referrer_id}`}>{u.referrer_id}</a> : "—"}</div></div>
        <div className="card"><div className="k">زیرمجموعه‌ها (پورسانت)</div><div>{num(refs?.sum)} تومان</div></div>
      </div>
      <div className="card"><b>تغییر موجودی</b> <span className="mut">(مبلغ منفی = کاهش؛ موجودی منفی نمی‌شود)</span>
        <MiniForm url={`/api/admin/users/${u.id}/balance`} submit="اعمال" fields={[{ name: "amount", type: "number", label: "مبلغ (تومان)", value: "" }, { name: "notify", type: "checkbox", label: "اطلاع به کاربر در ربات", value: 1 }]} /></div>
      <h3>سرویس‌ها</h3>
      <div className="tw"><table><thead><tr><th>#</th><th>پلن</th><th>دیتاسنتر</th><th>IP</th><th>وضعیت</th><th>پرداخت</th><th>تاریخ</th></tr></thead><tbody>
        {svcs.map((s) => (<tr key={s.id}><td><a href={`/admin/services?q=${s.id}`}>{s.id}</a></td><td>{s.plan}</td><td>{s.datacenter}</td><td className="ltr">{s.ip ?? "—"}</td><td>{s.status}/{s.power}</td><td>{s.billing_mode === "monthly" ? "ماهانه" : "ساعتی"}</td><td>{when(s.created_at)}</td></tr>))}
        {svcs.length === 0 && <tr><td colSpan={7} className="mut">—</td></tr>}
      </tbody></table></div>
      <h3>پرداخت‌ها</h3>
      <div className="tw"><table><thead><tr><th>#</th><th>مبلغ</th><th>وضعیت</th><th>تاریخ</th></tr></thead><tbody>
        {pays.map((p) => (<tr key={p.id}><td>{p.id}</td><td>{num(p.amount)}</td><td>{p.status}</td><td>{when(p.created_at)}</td></tr>))}
        {pays.length === 0 && <tr><td colSpan={4} className="mut">—</td></tr>}
      </tbody></table></div>
      <h3>تغییرهای دستی موجودی</h3>
      <div className="tw"><table><thead><tr><th>مبلغ</th><th>موجودی بعد</th><th>ادمین</th><th>تاریخ</th></tr></thead><tbody>
        {adjs.map((a) => (<tr key={a.id}><td className="ltr">{a.amount > 0 ? "+" : ""}{num(a.amount)}</td><td>{num(a.balance_after)}</td><td className="ltr">{a.admin_id}</td><td>{when(a.created_at)}</td></tr>))}
        {adjs.length === 0 && <tr><td colSpan={4} className="mut">—</td></tr>}
      </tbody></table></div>
    </>
  );
}
