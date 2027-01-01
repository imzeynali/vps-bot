/**
 * قانون «حداقل شارژ حساب» (تنظیم min_topup) — هر دقیقه همراه کرون صورتحساب:
 *  موجودی < حداقل ← همه‌ی سرورها همان لحظه خاموش + پیام هشدار؛
 *                   سرور ایران بعد از ۲۴ ساعت و سرور خارج بعد از ۲ ساعت حذف می‌شود.
 *  شارژ تا حداقل یا بیشتر (قبل از حذف) ← مهلت لغو و سرورها روشن می‌شوند.
 */
import type { Api } from "grammy";
import { query } from "./db";
import { getSettings } from "./settings";
import { deleteServer, powerAction } from "./provider";
import { IRAN_DCS } from "./iranTraffic";
import { svcLabel } from "./svcName";
import { esc, report, reportError, stamp } from "./adminGroup";

export const IRAN_DELETE_HOURS = 24;
export const FOREIGN_DELETE_HOURS = 2;

export const LOW_BALANCE_TEXT =
  "موجودی حساب شما از حداقل شارژ لازم کمتر است ، جهت جلوگیری از خاموش شدن ،تعلیق و حذف سرورهایتان در ساعات آینده نسبت به شارژ حساب خود اقدام کنید⚠️\n\n" +
  "با تشکر ، تیم پشتیبانی کلونیز🧑‍💻";

// style=success: دکمه‌ی سبز تلگرام
const topupMarkup = { inline_keyboard: [[{ text: "💳 شارژ حساب", callback_data: "topup", style: "success" as const }]] };

const defaultOps = { powerAction, deleteServer };
const errMsg = (e: unknown) => esc(e instanceof Error ? e.message : e).slice(0, 400);

export async function enforceMinBalance(api: Api, ops = defaultOps): Promise<void> {
  const min = (await getSettings()).minTopup;
  const fail = (what: string, id: number, e: unknown) => {
    console.error(what, id, e);
    void reportError(api, `🚨 <b>${what} — سرور #${id}</b>\n<code>${errMsg(e)}</code>`);
  };

  // ۱) شارژ شده‌ها: لغو مهلت و روشن کردن (دوره‌ی خاموشی کسر نمی‌شود)
  const resumed = await query<{ id: number; user_id: number }>(
    `UPDATE services s SET status='active', power='on', lowbal_delete_at=NULL, last_billed_at=now()
       FROM users u WHERE u.id=s.user_id AND s.status='suspended' AND s.lowbal_delete_at IS NOT NULL AND u.balance >= $1
     RETURNING s.id, s.user_id`,
    [min],
  );
  for (const s of resumed) {
    await ops.powerAction(s.id, "on").catch((e) => fail("روشن کردن ناموفق", s.id, e));
    await api.sendMessage(s.user_id, `✅ حساب شما شارژ شد و سرور ${await svcLabel(s.id)} دوباره فعال شد.`).catch(() => {});
  }

  // ۲) تعلیق و شروع مهلت حذف
  const marked = await query<{ user_id: number }>(
    `UPDATE services s SET status='suspended',
            lowbal_delete_at = now() + make_interval(hours => CASE WHEN s.datacenter = ANY($2) THEN $3::int ELSE $4::int END)
       FROM users u WHERE u.id=s.user_id AND s.status IN ('active','suspended') AND s.lowbal_delete_at IS NULL AND u.balance < $1
     RETURNING s.user_id`,
    [min, IRAN_DCS, IRAN_DELETE_HOURS, FOREIGN_DELETE_HOURS],
  );

  // ۳) خاموش کردن (power='on' می‌ماند تا وقتی موفق شود ← اجرای بعدی دوباره تلاش می‌کند)
  const toOff = await query<{ id: number }>(
    "SELECT id FROM services WHERE status='suspended' AND lowbal_delete_at IS NOT NULL AND power<>'off'",
  );
  for (const { id } of toOff) {
    try {
      await ops.powerAction(id, "off");
      await query("UPDATE services SET power='off' WHERE id=$1", [id]);
    } catch (e) {
      fail("خاموش کردن ناموفق", id, e);
    }
  }

  // ۴) پیام هشدار: برای هر کاربر یک‌بار
  for (const userId of new Set(marked.map((m) => m.user_id))) {
    await api.sendMessage(userId, LOW_BALANCE_TEXT, { reply_markup: topupMarkup }).catch((e) => console.error("low balance warning failed", userId, e));
  }

  // ۵) حذف سرورهایی که مهلتشان تمام شده
  const expired = await query<{ id: number; user_id: number }>(
    "SELECT id, user_id FROM services WHERE status='suspended' AND lowbal_delete_at <= now() ORDER BY lowbal_delete_at",
  );
  for (const s of expired) {
    // درست قبل از حذف دوباره موجودی بررسی شود (شاید همین الان شارژ شده باشد)
    const still = await query(
      "SELECT 1 FROM services s JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND s.status='suspended' AND u.balance < $2",
      [s.id, min],
    );
    if (!still.length) continue;
    try {
      const label = await svcLabel(s.id);
      await ops.deleteServer(s.id); // اگر خطا داد، اجرای بعدی دوباره تلاش می‌کند
      await query("UPDATE services SET status='deleted', deleted_at=now() WHERE id=$1", [s.id]);
      await api.sendMessage(s.user_id, `🗑 به دلیل عدم شارژ حساب در مهلت مقرر، سرور ${label} حذف شد.`).catch(() => {});
      void report(api, "servers", `🗑 <b>حذف سرور (کمتر از حداقل شارژ)</b>\n🕒 ${stamp()}\n🖥 #${s.id} | 👤 <code>${s.user_id}</code>`);
    } catch (e) {
      fail("حذف ناموفق", s.id, e);
    }
  }
}
