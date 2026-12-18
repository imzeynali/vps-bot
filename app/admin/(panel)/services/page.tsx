import { query } from "@/core";
import { PAGE_SIZE, num, one, pageOf, when } from "@/web/format";
import { Act } from "../../_c/client";

interface Svc { id: number; user_id: number; username: string | null; plan: string; ip: string | null; status: string; power: string; datacenter: string; billing_mode: string; trial: boolean; trial_issue: boolean; monthly_price: number | null; hourly_price: number; created_at: Date }

export default async function Services({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = one(sp.q).trim().slice(0, 64);
  const st = ["active", "suspended", "provisioning", "failed", "deleted", "all"].includes(one(sp.s)) ? one(sp.s) : "active";
  const page = pageOf(sp.page);
  const params: unknown[] = [];
  const where: string[] = [];
  if (st !== "all") { params.push(st); where.push(`s.status=$${params.length}`); }
  if (q) { params.push(/^\d{1,15}$/.test(q) ? Number(q) : -1, `%${q.replace(/[%_]/g, "")}%`); where.push(`(s.id=$${params.length - 1} OR s.user_id=$${params.length - 1} OR s.ip ILIKE $${params.length} OR u.username ILIKE $${params.length})`); }
  const rows = await query<Svc>(
    `SELECT s.id, s.user_id, u.username, p.name AS plan, s.ip, s.status, s.power, s.datacenter, s.billing_mode, s.trial, s.trial_issue, s.monthly_price, s.hourly_price, s.created_at
       FROM services s JOIN plans p ON p.id=s.plan_id JOIN users u ON u.id=s.user_id ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY s.id DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`, params);
  const tab = (k: string, t: string) => <a key={k} className={`btn ${st === k ? "pri" : ""}`} href={`/admin/services?${new URLSearchParams({ s: k, ...(q ? { q } : {}) })}`}>{t}</a>;
  return (
    <>
      <h2>سرویس‌ها</h2>
      <div className="row" style={{ marginBottom: 10 }}>{tab("active", "فعال")}{tab("suspended", "معلق")}{tab("provisioning", "در حال ساخت")}{tab("failed", "ناموفق")}{tab("deleted", "حذف‌شده")}{tab("all", "همه")}</div>
      <form className="row" style={{ marginBottom: 12 }}><input type="hidden" name="s" value={st} /><input name="q" defaultValue={q} placeholder="شماره سرویس، آیدی/یوزرنیم کاربر یا IP" /><button className="pri">جستجو</button></form>
      <div className="tw"><table><thead><tr><th>#</th><th>کاربر</th><th>پلن</th><th>دیتاسنتر</th><th>IP</th><th>وضعیت</th><th>پرداخت</th><th>تاریخ</th><th>عملیات</th></tr></thead><tbody>
        {rows.slice(0, PAGE_SIZE).map((s) => {
          const live = s.status === "active";
          return (
            <tr key={s.id}>
              <td>{s.id}</td>
              <td><a className="ltr" href={`/admin/users/${s.user_id}`}>{s.user_id}</a></td>
              <td>{s.plan}</td><td>{s.datacenter}</td><td className="ltr">{s.ip ?? "—"}</td>
              <td>{s.status}{live ? `/${s.power}` : ""} {s.trial_issue && <span className="pill warn">مشکل تست</span>}</td>
              <td>{s.billing_mode === "monthly" ? `ماهانه ${num(s.monthly_price)}` : `ساعتی ${num(s.hourly_price)}`}{s.trial ? " (تست)" : ""}</td>
              <td>{when(s.created_at)}</td>
              <td><div className="row">
                {live && s.power === "off" && <Act url={`/api/admin/services/${s.id}`} body={{ action: "on" }} label="روشن" />}
                {live && s.power === "on" && <Act url={`/api/admin/services/${s.id}`} body={{ action: "off" }} label="خاموش" confirm={`سرور #${s.id} خاموش شود؟`} />}
                {live && s.power === "on" && <Act url={`/api/admin/services/${s.id}`} body={{ action: "reboot" }} label="ریبوت" confirm={`سرور #${s.id} ریبوت شود؟`} />}
                {live && s.trial_issue && <Act url={`/api/admin/services/${s.id}`} body={{ action: "trial_ok" }} label="✅ ادامه تمدید" cls="ok" />}
                {(live || s.status === "suspended") && s.trial && <Act url={`/api/admin/services/${s.id}`} body={{ action: "trial_cancel" }} label="↩️ لغو و بازگشت وجه" confirm={`سرور #${s.id} حذف و هزینه‌ی تست برگردانده شود؟`} />}
                {(live || s.status === "suspended") && <Act url={`/api/admin/services/${s.id}`} body={{ action: "delete" }} label="🗑 حذف" cls="bad" confirm={`⚠️ سرور #${s.id} برای همیشه از دیتاسنتر حذف می‌شود (بدون بازگشت وجه). مطمئنید؟`} />}
              </div></td>
            </tr>
          );
        })}
        {rows.length === 0 && <tr><td colSpan={9} className="mut">سرویسی پیدا نشد.</td></tr>}
      </tbody></table></div>
      <div className="pager">{page > 1 && <a className="btn" href={`/admin/services?${new URLSearchParams({ s: st, ...(q ? { q } : {}), page: String(page - 1) })}`}>→ قبلی</a>}{rows.length > PAGE_SIZE && <a className="btn" href={`/admin/services?${new URLSearchParams({ s: st, ...(q ? { q } : {}), page: String(page + 1) })}`}>بعدی ←</a>}</div>
    </>
  );
}
