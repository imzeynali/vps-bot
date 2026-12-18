import { listDatacenters, isEnabled } from "@/datacenters";
import { fieldsOf, mask } from "@/lib/apiAdmin";
import { Act, MiniForm } from "../../_c/client";

export default async function Datacenters() {
  const dcs = await Promise.all(listDatacenters().map(async (d) => ({ d, on: await isEnabled(d.id), fields: fieldsOf(d.id).map((f) => ({ env: f.env, label: f.label, hint: f.hint, secret: !!f.secret, shown: mask(f) })) })));
  return (
    <>
      <h2>دیتاسنترها</h2>
      <p className="mut">مقدار کلیدها ماسک‌شده نمایش داده می‌شود و هیچ‌وقت کامل به مرورگر نمی‌آید. ویرایش، ابتدا اتصال را تست می‌کند و فقط در صورت موفقیت ذخیره می‌شود.</p>
      {dcs.map(({ d, on, fields }) => (
        <div className="card" key={d.id}>
          <div className="row"><b>{d.title}</b><span className="mut ltr">{d.id}</span>
            <span className={`pill ${d.implemented && d.isConfigured() ? "ok" : "warn"}`}>{d.implemented ? (d.isConfigured() ? "تنظیم‌شده" : "تنظیم‌نشده") : "به‌زودی"}</span>
            <span className={`pill ${on ? "ok" : "bad"}`}>{on ? "در منوی خرید" : "خاموش"}</span></div>
          <div className="row" style={{ margin: "10px 0" }}>
            <Act url={`/api/admin/datacenters/${d.id}`} body={{ action: "test" }} label="🩺 تست اتصال" refresh={false} />
            <Act url={`/api/admin/datacenters/${d.id}`} body={{ action: "refresh" }} label="📥 بروزرسانی کاتالوگ" confirm="کاتالوگ از API بروزرسانی شود؟" refresh={false} />
            <Act url={`/api/admin/datacenters/${d.id}`} body={{ action: "toggle", enabled: !on }} label={on ? "⏸ خاموش از منوی خرید" : "▶️ روشن در منوی خرید"} confirm={on ? "این دیتاسنتر از منوی خرید حذف شود؟ (سرویس‌های موجود می‌مانند)" : undefined} />
          </div>
          {fields.length > 0 && (
            <details><summary>تنظیمات API ({fields.length} فیلد)</summary>
              <div className="tw" style={{ marginTop: 8 }}><table><tbody>{fields.map((f) => (
                <tr key={f.env}><td className="ltr">{f.env}</td><td>{f.label}</td><td className="ltr mut">{f.shown}</td>
                  <td><MiniForm url={`/api/admin/datacenters/${d.id}`} submit="تست و ذخیره" extra={{ action: "set", field: f.env }} fields={[{ name: "value", label: f.hint, placeholder: "مقدار جدید", width: "260px" }]} /></td></tr>))}</tbody></table></div>
            </details>
          )}
        </div>
      ))}
    </>
  );
}
