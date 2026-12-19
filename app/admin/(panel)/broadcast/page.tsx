import { BroadcastForm } from "../../_c/client";
import { PageHead } from "../../_c/ui";

export default function Broadcast() {
  return (
    <>
      <PageHead sub="پیام (متن ساده) برای همه‌ی کاربران ربات ارسال می‌شود. کاربرانی که ربات را بلاک کرده‌اند «ناموفق» شمرده می‌شوند." />
      <BroadcastForm />
    </>
  );
}
