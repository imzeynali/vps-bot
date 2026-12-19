import Link from "next/link";
import { Check, Power, PowerOff, RotateCw, Trash2, Undo2 } from "lucide-react";
import { query } from "@/core";
import { PAGE_SIZE, num, one, pageOf, when } from "@/web/format";
import { Act } from "../../_c/client";
import { Badge, DT, Pager, SearchBar, Tabs } from "../../_c/ui";

interface Svc { id: number; user_id: number; username: string | null; plan: string; ip: string | null; status: string; power: string; datacenter: string; billing_mode: string; trial: boolean; trial_issue: boolean; monthly_price: number | null; hourly_price: number; created_at: Date }
const ST: Record<string, [string, "ok" | "warn" | "bad" | ""]> = { active: ["فعال", "ok"], suspended: ["معلق", "warn"], provisioning: ["در حال ساخت", "warn"], failed: ["ناموفق", "bad"], deleted: ["حذف‌شده", ""] };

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
  const href = (s: string, p = 1) => `/admin/services?${new URLSearchParams({ s, ...(q ? { q } : {}), ...(p > 1 ? { page: String(p) } : {}) })}`;
  const A = (id: number, action: string, label: React.ReactNode, cls = "", confirm?: string) => <Act key={action} url={`/api/admin/services/${id}`} body={{ action }} label={label} cls={cls} confirm={confirm} />;
  return (
    <>
      <Tabs active={st} items={[["active", "فعال"], ["suspended", "معلق"], ["provisioning", "در حال ساخت"], ["failed", "ناموفق"], ["deleted", "حذف‌شده"], ["all", "همه"]].map(([key, label]) => ({ key: key!, label: label!, href: href(key!) }))} />
      <SearchBar value={q} hidden={{ s: st }} placeholder="شماره سرویس، آیدی/یوزرنیم کاربر یا IP" />
      <DT actions head={["#", "کاربر", "پلن", "دیتاسنتر", "IP", "وضعیت", "پرداخت", "تاریخ", "عملیات"]} empty="سرویسی پیدا نشد." rows={rows.slice(0, PAGE_SIZE).map((s) => {
        const live = s.status === "active";
        const [stLabel, stTone] = ST[s.status] ?? [s.status, ""];
        return {
          key: s.id,
          cells: [
            <span key="i" className="mut">{num(s.id)}</span>,
            <Link key="u" className="ltr" href={`/admin/users/${s.user_id}`}>{s.username ? `@${s.username}` : s.user_id}</Link>,
            s.plan, s.datacenter,
            <span key="p" className="ltr mono">{s.ip ?? "—"}</span>,
            <span key="s" className="row" style={{ gap: 6 }}><Badge tone={stTone}>{stLabel}</Badge>{live && <Badge tone={s.power === "on" ? "ok" : "bad"}>{s.power === "on" ? "روشن" : "خاموش"}</Badge>}{s.trial_issue && <Badge tone="warn">مشکل تست</Badge>}</span>,
            <span key="b">{s.billing_mode === "monthly" ? `ماهانه ${num(s.monthly_price)}` : `ساعتی ${num(s.hourly_price)}`}{s.trial ? " (تست)" : ""}</span>,
            <span key="d" className="mut">{when(s.created_at)}</span>,
            <div key="x" className="row">
              {live && s.power === "off" && A(s.id, "on", <><Power size={15} />روشن</>)}
              {live && s.power === "on" && A(s.id, "off", <><PowerOff size={15} />خاموش</>, "", `سرور #${num(s.id)} خاموش شود؟`)}
              {live && s.power === "on" && A(s.id, "reboot", <><RotateCw size={15} />ریبوت</>, "", `سرور #${num(s.id)} ریبوت شود؟`)}
              {live && s.trial_issue && A(s.id, "trial_ok", <><Check size={15} />ادامه تمدید</>, "ok")}
              {(live || s.status === "suspended") && s.trial && A(s.id, "trial_cancel", <><Undo2 size={15} />لغو و بازگشت وجه</>, "", `سرور #${num(s.id)} حذف و هزینه‌ی تست برگردانده شود؟`)}
              {(live || s.status === "suspended") && A(s.id, "delete", <><Trash2 size={15} />حذف</>, "bad", `⚠️ سرور #${num(s.id)} برای همیشه از دیتاسنتر حذف می‌شود (بدون بازگشت وجه). مطمئنید؟`)}
            </div>,
          ],
        };
      })} />
      <Pager prev={page > 1 ? href(st, page - 1) : undefined} next={rows.length > PAGE_SIZE ? href(st, page + 1) : undefined} />
    </>
  );
}
