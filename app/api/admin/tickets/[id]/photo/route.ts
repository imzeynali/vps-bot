import { queryOne, config } from "@/core";
import { getBot } from "@/bot";
import { HttpError } from "@/web/auth";
import { adminApi, idParam } from "@/web/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** عکس ضمیمه‌ی تیکت (فایل تلگرام) فقط برای ادمین واردشده؛ آدرس دانلود تلگرام (حاوی توکن ربات) هرگز به مرورگر داده نمی‌شود */
export const GET = adminApi(async ({ req, params }) => {
  const q = new URL(req.url).searchParams;
  const m = Number(q.get("m")), i = Number(q.get("i"));
  if (!Number.isInteger(m) || m < 1 || m > 2147483647 || !Number.isInteger(i) || i < 0) throw new HttpError(400, "درخواست نامعتبر");
  const r = await queryOne<{ file_id: string | null }>("SELECT photos->>($3::int) AS file_id FROM ticket_messages WHERE id=$1 AND ticket_id=$2", [m, idParam(params), i]);
  if (!r?.file_id) throw new HttpError(404, "عکسی ثبت نشده");
  const file = await getBot().api.getFile(r.file_id).catch(() => null);
  if (!file?.file_path) throw new HttpError(404, "فایل در تلگرام پیدا نشد");
  const res = await fetch(`https://api.telegram.org/file/bot${config.botToken}/${file.file_path}`);
  if (!res.ok || !res.body) throw new HttpError(502, "دریافت فایل ناموفق بود");
  const type = TYPES[file.file_path.split(".").pop()?.toLowerCase() ?? ""];
  return new Response(res.body, {
    headers: {
      "Content-Type": type ?? "application/octet-stream",
      ...(type ? {} : { "Content-Disposition": "attachment" }),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
});
