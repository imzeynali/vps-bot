import { query, queryOne } from "@/core";
import { getBot } from "@/bot";
import { deleteServer, powerAction } from "@/lib/provider";
import { approveTrial, cancelTrial } from "@/lib/trial";
import { HttpError, audit } from "@/web/auth";
import { adminApi, idParam } from "@/web/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const errText = (e: unknown) => (e instanceof Error ? e.message : "خطا").slice(0, 300);

/** عملیات سرویس: روشن/خاموش/ریبوت، تأیید یا لغو دوره‌ی تست، حذف */
export const POST = adminApi<{ action?: unknown }>(async ({ adminId, params, body }) => {
  const id = idParam(params);
  const action = body.action;
  const s = await queryOne<{ status: string; power: string }>("SELECT status, power FROM services WHERE id=$1", [id]);
  if (!s) throw new HttpError(404, "سرویس پیدا نشد");
  if (action === "on" || action === "off" || action === "reboot") {
    if (s.status !== "active") throw new HttpError(409, "سرویس فعال نیست");
    if (action === "on" && s.power === "on") throw new HttpError(409, "سرور از قبل روشن است");
    if (action === "off" && s.power === "off") throw new HttpError(409, "سرور از قبل خاموش است");
    if (action === "reboot" && s.power === "off") throw new HttpError(409, "سرور خاموش است؛ ابتدا روشن کنید");
    try { await powerAction(id, action); } catch (e) { throw new HttpError(502, `خطا در ارتباط با دیتاسنتر: ${errText(e)}`); }
    if (action !== "reboot") await query("UPDATE services SET power=$1 WHERE id=$2", [action, id]);
  } else if (action === "trial_ok") {
    if (!(await approveTrial(getBot().api, id))) throw new HttpError(409, "سرویس تست‌شده‌ی فعال پیدا نشد");
  } else if (action === "trial_cancel") {
    const r = await cancelTrial(getBot().api, id);
    if (!r.ok) throw new HttpError(409, r.msg);
    await audit(adminId, "service_trial_cancel", String(id));
    return { message: r.msg };
  } else if (action === "delete") {
    if (s.status !== "active" && s.status !== "suspended") throw new HttpError(409, "سرویس فعال نیست");
    try { await deleteServer(id); } catch (e) { throw new HttpError(502, `حذف از دیتاسنتر انجام نشد: ${errText(e)}`); }
    await query("UPDATE services SET status='deleted', deleted_at=now() WHERE id=$1 AND status IN ('active','suspended')", [id]);
  } else throw new HttpError(400, "عملیات نامعتبر");
  await audit(adminId, `service_${String(action)}`, String(id));
  return {};
});
