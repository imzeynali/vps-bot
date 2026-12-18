import { query } from "@/core";
import { num } from "@/web/format";
import { MiniForm } from "../../_c/client";

interface Plan { id: number; name: string; cpu: number; ram_gb: number; disk_gb: number; hourly_price: number; monthly_price: number | null; active: boolean; datacenter: string }
interface Bw { plan_id: number; mbps: number; hourly_price: number; monthly_price: number | null; active: boolean }
const TIERS = [100, 1000, 10000];

export default async function Plans() {
  const plans = await query<Plan>("SELECT id, name, cpu, ram_gb, disk_gb, hourly_price, monthly_price, active, datacenter FROM plans ORDER BY datacenter, ram_mb NULLS LAST, cpu, disk_gb, id LIMIT 600");
  const bw = await query<Bw>("SELECT plan_id, mbps, hourly_price, monthly_price, active FROM bandwidth_prices");
  const groups = new Map<string, Plan[]>();
  for (const p of plans) groups.set(p.datacenter, [...(groups.get(p.datacenter) ?? []), p]);
  return (
    <>
      <h2>پلن‌ها و قیمت‌ها</h2>
      <p className="mut">قیمت ماهانه‌ی خالی = پلن فقط ساعتی. برای CGI قیمتی که کاربر در ربات می‌بیند «قیمت پهنای باند» (سرعت پورت پیش‌فرض ربات) است؛ پلن بدون آن در منوی خرید نمی‌آید.</p>
      {[...groups].map(([dc, list]) => (
        <section key={dc}>
          <h3>{dc} <span className="mut">({list.length})</span></h3>
          <div className="tw"><table><thead><tr><th>#</th><th>مشخصات</th><th>ویرایش</th></tr></thead><tbody>
            {list.map((p) => (
              <tr key={p.id}>
                <td>{p.id}</td>
                <td>{p.cpu}C / {p.ram_gb}GB / {p.disk_gb}GB {p.active ? "" : <span className="pill bad">غیرفعال</span>}</td>
                <td>
                  <MiniForm url={`/api/admin/plans/${p.id}`} method="PATCH" submit="ذخیره" onlyChanged fields={[
                    { name: "name", label: "نام", value: p.name, width: "170px" },
                    { name: "hourly_price", type: "number", label: "ساعتی", value: p.hourly_price },
                    { name: "monthly_price", type: "number", label: "ماهانه", value: p.monthly_price ?? "" },
                    { name: "active", type: "checkbox", label: "فعال", value: p.active ? 1 : 0 },
                  ]} />
                  {dc === "cgi" && (
                    <details style={{ marginTop: 6 }}><summary>قیمت پهنای باند ({bw.filter((b) => b.plan_id === p.id).map((b) => `${b.mbps}: ${num(b.monthly_price ?? 0)}`).join(" | ") || "ثبت نشده"})</summary>
                      {TIERS.map((t) => {
                        const b = bw.find((x) => x.plan_id === p.id && x.mbps === t);
                        return (<div key={t} style={{ marginTop: 6 }}><span className="mut">{t} Mbps</span>
                          <MiniForm url={`/api/admin/plans/${p.id}/bandwidth`} method="PUT" submit="ذخیره" extra={{ mbps: t }} fields={[
                            { name: "hourly", type: "number", label: "ساعتی", value: b?.hourly_price ?? "" },
                            { name: "monthly", type: "number", label: "ماهانه", value: b?.monthly_price ?? "" },
                            { name: "active", type: "checkbox", label: "فعال", value: b ? (b.active ? 1 : 0) : 1 },
                          ]} /></div>);
                      })}
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody></table></div>
        </section>
      ))}
      {plans.length === 0 && <p className="mut">پلنی ثبت نشده است.</p>}
    </>
  );
}
