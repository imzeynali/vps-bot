import { query } from "@/core";
import { getBot } from "@/bot";
import { HttpError, audit } from "@/web/auth";
import { adminApi } from "@/web/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Job { total: number; sent: number; failed: number; running: boolean; startedAt: number }
const g = globalThis as unknown as { __broadcasting?: boolean; __webBroadcast?: Job };

export const GET = adminApi(async () => ({ job: g.__webBroadcast ?? null }));

/** پیام همگانی به همه‌ی کاربران ربات (متن ساده، حدود ۲۵ پیام در ثانیه)؛ هم‌زمان با ارسال همگانیِ داخل ربات اجرا نمی‌شود */
export const POST = adminApi<{ text?: unknown; confirm?: unknown }>(async ({ adminId, body }) => {
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (text.length < 2 || text.length > 3500) throw new HttpError(400, "متن باید بین ۲ تا ۳۵۰۰ نویسه باشد");
  if (body.confirm !== true) throw new HttpError(400, "تأیید لازم است");
  if (g.__broadcasting) throw new HttpError(409, "یک ارسال همگانی در حال انجام است");
  const ids = (await query<{ id: number }>("SELECT id FROM users ORDER BY id")).map((r) => Number(r.id));
  const job: Job = { total: ids.length, sent: 0, failed: 0, running: true, startedAt: Date.now() };
  g.__webBroadcast = job;
  g.__broadcasting = true;
  const api = getBot().api;
  void (async () => {
    for (const id of ids) {
      await api.sendMessage(id, text).then(() => job.sent++, () => job.failed++);
      await new Promise((r) => setTimeout(r, 40));
    }
  })().finally(() => { job.running = false; g.__broadcasting = false; });
  await audit(adminId, "broadcast", null, { total: ids.length, length: text.length });
  return { job };
});
