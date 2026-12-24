import { Activity, Download, Pause, Play } from "lucide-react";
import { MENU_DATACENTERS, listDatacenters, isEnabled, isSoldOut } from "@/datacenters";
import { fieldsOf, mask } from "@/lib/apiAdmin";
import { Act, MiniForm } from "../../_c/client";
import { Badge, PageHead } from "../../_c/ui";

export default async function Datacenters() {
  const dcs = await Promise.all(listDatacenters().map(async (d) => ({ d, on: await isEnabled(d.id), soldOut: await isSoldOut(d.id), fields: fieldsOf(d.id).map((f) => ({ env: f.env, label: f.label, hint: f.hint, secret: !!f.secret, shown: mask(f) })) })));
  return (
    <>
      <PageHead sub="مقدار کلیدها ماسک‌شده نمایش داده می‌شود و هیچ‌وقت کامل به مرورگر نمی‌آید. ویرایش، ابتدا اتصال را تست می‌کند و فقط در صورت موفقیت ذخیره می‌شود." />
      {dcs.map(({ d, on, soldOut, fields }) => (
        <div className="card" key={d.id}>
          <div className="row sb">
            <div className="row"><b style={{ fontSize: 16 }}>{d.title}</b><span className="k ltr">{d.id}</span></div>
            <div className="row">
              <Badge tone={d.implemented && d.isConfigured() ? "ok" : "warn"}>{d.implemented ? (d.isConfigured() ? "تنظیم‌شده" : "تنظیم‌نشده") : "به‌زودی"}</Badge>
              <Badge tone={on ? "ok" : "bad"}>{on ? "در منوی خرید" : "خاموش"}</Badge>
              {soldOut && <Badge tone="bad">ناموجود</Badge>}
            </div>
          </div>
          <div className="row" style={{ margin: "14px 0" }}>
            <Act url={`/api/admin/datacenters/${d.id}`} body={{ action: "test" }} label={<><Activity size={15} />تست اتصال</>} refresh={false} />
            <Act url={`/api/admin/datacenters/${d.id}`} body={{ action: "refresh" }} label={<><Download size={15} />بروزرسانی کاتالوگ</>} confirm="کاتالوگ از API بروزرسانی شود؟" refresh={false} />
            <Act url={`/api/admin/datacenters/${d.id}`} body={{ action: "toggle", enabled: !on }} label={on ? <><Pause size={15} />خاموش از منوی خرید</> : <><Play size={15} />روشن در منوی خرید</>} cls={on ? "" : "ok"} confirm={on ? "این دیتاسنتر از منوی خرید حذف شود؟ (سرویس‌های موجود می‌مانند)" : undefined} />
            {MENU_DATACENTERS.includes(d.id) && (
              <Act url={`/api/admin/datacenters/${d.id}`} body={{ action: "stock", soldOut: !soldOut }} label={soldOut ? "موجود کردن" : "ناموجود کردن"} cls={soldOut ? "ok" : ""} confirm={soldOut ? undefined : "این دیتاسنتر «ناموجود» نمایش داده شود و خرید آن بسته شود؟"} />
            )}
          </div>
          {fields.length > 0 && (
            <details><summary>تنظیمات API ({fields.length} فیلد)</summary>
              <div className="list" style={{ marginTop: 10 }}>
                {fields.map((f) => (
                  <div key={f.env} className="li" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
                    <div style={{ minWidth: 200 }}><b className="ltr mono">{f.env}</b><small>{f.label}</small><small className="ltr mono" style={{ display: "block" }}>{f.shown}</small></div>
                    <MiniForm url={`/api/admin/datacenters/${d.id}`} submit="تست و ذخیره" extra={{ action: "set", field: f.env }} fields={[{ name: "value", label: f.hint, placeholder: "مقدار جدید", width: "260px" }]} />
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      ))}
    </>
  );
}
