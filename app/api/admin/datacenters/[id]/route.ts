import { getDatacenter, setEnabled, setSoldOut } from "@/datacenters";
import { applyAndVerify, fieldsOf, refreshCatalog, validate } from "@/lib/apiAdmin";
import { HttpError, audit } from "@/web/auth";
import { adminApi } from "@/web/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** تست اتصال، بروزرسانی کاتالوگ، روشن/خاموش و موجود/ناموجود در منوی خرید و ویرایش فیلدهای API (مقدارها هرگز برگردانده نمی‌شوند) */
export const POST = adminApi<{ action?: unknown; enabled?: unknown; soldOut?: unknown; field?: unknown; value?: unknown; force?: unknown }>(async ({ adminId, params, body }) => {
  const id = params.id ?? "";
  const dc = getDatacenter(id);
  if (!dc) throw new HttpError(404, "دیتاسنتر پیدا نشد");
  switch (body.action) {
    case "test": {
      if (!dc.isConfigured()) return { message: "هنوز تنظیم نشده است" };
      const h = await dc.health().catch((e) => ({ ok: false, detail: e instanceof Error ? e.message : String(e), ms: undefined }));
      await audit(adminId, "dc_test", id, { ok: h.ok });
      return { message: `${h.ok ? "✅" : "❌"} ${h.detail}${h.ms ? ` (${h.ms}ms)` : ""}` };
    }
    case "refresh": {
      const detail = await refreshCatalog(id).catch((e) => { throw new HttpError(502, e instanceof Error ? e.message : String(e)); });
      await audit(adminId, "dc_refresh", id);
      return { message: detail };
    }
    case "toggle": {
      if (typeof body.enabled !== "boolean") throw new HttpError(400, "enabled نامعتبر");
      await setEnabled(id, body.enabled);
      await audit(adminId, "dc_toggle", id, { enabled: body.enabled });
      return {};
    }
    case "stock": {
      if (typeof body.soldOut !== "boolean") throw new HttpError(400, "soldOut نامعتبر");
      await setSoldOut(id, body.soldOut);
      await audit(adminId, "dc_stock", id, { soldOut: body.soldOut });
      return {};
    }
    case "set": {
      const def = fieldsOf(id).find((f) => f.env === body.field);
      if (!def || typeof body.value !== "string") throw new HttpError(400, "فیلد نامعتبر");
      const bad = validate(def, body.value.trim());
      if (bad) throw new HttpError(400, bad);
      const r = await applyAndVerify(id, { [def.env]: body.value.trim() }, body.force === true);
      await audit(adminId, "dc_set_field", id, { field: def.env, saved: r.saved });
      if (!r.saved) throw new HttpError(422, `ذخیره نشد: ${r.detail}`);
      return { message: r.detail };
    }
  }
  throw new HttpError(400, "عملیات نامعتبر");
});
