import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, Gift, UserRound, Wallet } from "lucide-react";
import { query, queryOne } from "@/core";
import { num, when } from "@/web/format";
import { MiniForm } from "../../../_c/client";
import { Avatar, Badge, DT, PageHead, Stat } from "../../../_c/ui";

const PAY: Record<string, [string, "ok" | "warn" | "bad"]> = { pending: ["در انتظار", "warn"], approved: ["تأیید شده", "ok"], rejected: ["رد شده", "bad"] };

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
      <div className="card row" style={{ flexWrap: "nowrap", gap: 14 }}>
        <Avatar name={u.username} />
        <div style={{ minWidth: 0 }}>
          <b className="ltr" style={{ fontSize: 17 }}>{u.username ? `@${u.username}` : "بدون یوزرنیم"}</b>
          <div className="k ltr">ID {u.id}</div>
        </div>
      </div>
      <div className="stats">
        <Stat icon={Wallet} label="موجودی (تومان)" value={num(u.balance)} />
        <Stat icon={CalendarDays} label="عضویت" value={<span style={{ fontSize: 15 }}>{when(u.created_at)}</span>} />
        <Stat icon={UserRound} label="معرف" value={u.referrer_id ? <Link className="ltr" href={`/admin/users/${u.referrer_id}`}>{u.referrer_id}</Link> : "—"} />
        <Stat icon={Gift} label="پورسانت زیرمجموعه‌ها" value={num(refs?.sum)} sub={`${num(refs?.n)} مورد · تومان`} />
      </div>
      <div className="card">
        <div className="ch"><div className="ct"><Wallet size={18} />تغییر موجودی</div></div>
        <p className="k" style={{ marginTop: -6 }}>مبلغ منفی = کاهش؛ موجودی هیچ‌وقت منفی نمی‌شود.</p>
        <MiniForm url={`/api/admin/users/${u.id}/balance`} submit="اعمال تغییر" fields={[{ name: "amount", type: "number", label: "مبلغ (تومان)", value: "" }, { name: "notify", type: "checkbox", label: "اطلاع به کاربر در ربات", value: 1 }]} />
      </div>
      <PageHead title="سرویس‌ها" />
      <DT head={["#", "پلن", "دیتاسنتر", "IP", "وضعیت", "پرداخت", "تاریخ"]} empty="سرویسی ندارد." rows={svcs.map((s) => ({
        key: s.id,
        cells: [<Link key="i" href={`/admin/services?q=${s.id}`}>{num(s.id)}</Link>, s.plan, s.datacenter, <span key="p" className="ltr mono">{s.ip ?? "—"}</span>, <Badge key="s" tone={s.status === "active" ? "ok" : s.status === "failed" ? "bad" : "warn"}>{s.status}/{s.power}</Badge>, s.billing_mode === "monthly" ? "ماهانه" : "ساعتی", <span key="d" className="mut">{when(s.created_at)}</span>],
      }))} />
      <PageHead title="پرداخت‌ها" />
      <DT head={["#", "مبلغ", "وضعیت", "تاریخ"]} empty="پرداختی ندارد." rows={pays.map((p) => ({ key: p.id, cells: [num(p.id), <b key="a">{num(p.amount)}</b>, <Badge key="s" tone={PAY[p.status]?.[1] ?? ""}>{PAY[p.status]?.[0] ?? p.status}</Badge>, <span key="d" className="mut">{when(p.created_at)}</span>] }))} />
      <PageHead title="تغییرهای دستی موجودی" />
      <DT head={["مبلغ", "موجودی بعد", "ادمین", "تاریخ"]} empty="تغییری ثبت نشده." rows={adjs.map((a) => ({ key: a.id, cells: [<b key="a" className={`ltr ${a.amount > 0 ? "pos" : "neg"}`}>{a.amount > 0 ? "+" : ""}{num(a.amount)}</b>, num(a.balance_after), <span key="i" className="ltr mut">{a.admin_id}</span>, <span key="d" className="mut">{when(a.created_at)}</span>] }))} />
    </>
  );
}
