import { Cpu, HardDrive, MemoryStick } from "lucide-react";
import { query } from "@/core";
import { num } from "@/web/format";
import { MiniForm } from "../../_c/client";
import { Badge, DT, Empty, PageHead } from "../../_c/ui";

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
      <PageHead sub="قیمت ماهانه‌ی خالی = پلن فقط ساعتی. برای CGI قیمتی که کاربر در ربات می‌بیند «قیمت پهنای باند» (سرعت پورت پیش‌فرض ربات) است؛ پلن بدون آن در منوی خرید نمی‌آید." />
      {[...groups].map(([dc, list]) => (
        <section key={dc}>
          <PageHead title={dc} sub={`${num(list.length)} پلن`} />
          <DT head={["#", "مشخصات", "ویرایش"]} rows={list.map((p) => ({
            key: p.id,
            cells: [
              <span key="i" className="mut">{num(p.id)}</span>,
              <span key="s" className="row" style={{ gap: 0 }}>
                <span className="spec"><Cpu size={14} />{num(p.cpu)} هسته</span><span className="spec"><MemoryStick size={14} />{num(p.ram_gb)} GB</span><span className="spec"><HardDrive size={14} />{num(p.disk_gb)} GB</span>
                {!p.active && <Badge tone="bad">غیرفعال</Badge>}
              </span>,
              <div key="e">
                <MiniForm url={`/api/admin/plans/${p.id}`} method="PATCH" submit="ذخیره" onlyChanged fields={[
                  { name: "name", label: "نام", value: p.name, width: "170px" },
                  { name: "hourly_price", type: "number", label: "ساعتی", value: p.hourly_price },
                  { name: "monthly_price", type: "number", label: "ماهانه", value: p.monthly_price ?? "" },
                  { name: "active", type: "checkbox", label: "فعال", value: p.active ? 1 : 0 },
                ]} />
                {dc === "cgi" && (
                  <details style={{ marginTop: 8 }}><summary>قیمت پهنای باند ({bw.filter((b) => b.plan_id === p.id).map((b) => `${b.mbps}: ${num(b.monthly_price ?? 0)}`).join(" | ") || "ثبت نشده"})</summary>
                    {TIERS.map((t) => {
                      const b = bw.find((x) => x.plan_id === p.id && x.mbps === t);
                      return (<div key={t} style={{ marginTop: 8 }}><span className="k ltr">{t} Mbps</span>
                        <MiniForm url={`/api/admin/plans/${p.id}/bandwidth`} method="PUT" submit="ذخیره" extra={{ mbps: t }} fields={[
                          { name: "hourly", type: "number", label: "ساعتی", value: b?.hourly_price ?? "" },
                          { name: "monthly", type: "number", label: "ماهانه", value: b?.monthly_price ?? "" },
                          { name: "active", type: "checkbox", label: "فعال", value: b ? (b.active ? 1 : 0) : 1 },
                        ]} /></div>);
                    })}
                  </details>
                )}
              </div>,
            ],
          }))} />
        </section>
      ))}
      {plans.length === 0 && <div className="card"><Empty text="پلنی ثبت نشده است." /></div>}
    </>
  );
}
