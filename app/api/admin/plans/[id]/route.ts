import { queryOne } from "@/core";
import { HttpError, audit } from "@/web/auth";
import { adminApi, idParam, int, str } from "@/web/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** ویرایش پلن: نام، فعال/غیرفعال، قیمت ساعتی و ماهانه (ماهانه null = بدون ماهانه) */
export const PATCH = adminApi<{ name?: unknown; active?: unknown; hourly_price?: unknown; monthly_price?: unknown }>(async ({ adminId, params, body }) => {
  const id = idParam(params);
  const sets: string[] = [];
  const vals: unknown[] = [];
  const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col}=$${vals.length}`); };
  if (body.name !== undefined) set("name", str(body.name, "نام", 64));
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") throw new HttpError(400, "active نامعتبر");
    set("active", body.active);
  }
  if (body.hourly_price !== undefined) set("hourly_price", int(body.hourly_price, "قیمت ساعتی", 0, 1e10));
  if (body.monthly_price !== undefined) set("monthly_price", body.monthly_price === null || body.monthly_price === "" ? null : int(body.monthly_price, "قیمت ماهانه", 0, 1e11));
  if (!sets.length) throw new HttpError(400, "چیزی برای تغییر نیست");
  vals.push(id);
  const r = await queryOne(`UPDATE plans SET ${sets.join(", ")} WHERE id=$${vals.length} RETURNING id`, vals);
  if (!r) throw new HttpError(404, "پلن پیدا نشد");
  await audit(adminId, "plan_edit", String(id), body as Record<string, unknown>);
  return {};
});
