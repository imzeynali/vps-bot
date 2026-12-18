import { getSettings } from "@/core";
import { MiniForm } from "../../_c/client";

export default async function Settings() {
  const s = await getSettings();
  const rows: [string, string, string | number][] = [
    ["card_number", "شماره کارت", s.cardNumber], ["card_owner", "نام صاحب کارت", s.cardOwner], ["support", "یوزرنیم پشتیبانی", s.support],
    ["min_topup", "حداقل شارژ (تومان)", s.minTopup], ["min_balance_to_buy", "حداقل موجودی برای خرید (تومان)", s.minBalanceToBuy], ["ref_percent", "درصد پورسانت معرف", s.refPercent],
  ];
  return (
    <>
      <h2>تنظیمات ربات</h2>
      <div className="card">{rows.map(([k, label, val]) => (
        <div key={k} style={{ marginBottom: 12 }}><div className="k">{label}</div>
          <MiniForm url="/api/admin/settings" submit="ذخیره" extra={{ key: k }} fields={[{ name: "value", label, value: val, width: "320px" }]} /></div>))}</div>
    </>
  );
}
