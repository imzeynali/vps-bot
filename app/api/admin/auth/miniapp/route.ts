import { adminApi } from "@/web/api";
import { HttpError, miniAppLogin } from "@/web/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** ورود: initData مینی‌اپ تلگرام ← نشست. خطا فقط کد کوتاه می‌دهد (denied / expired). */
export const POST = adminApi<{ initData?: unknown }>(
  async ({ body }) => {
    const raw = typeof body.initData === "string" ? body.initData : "";
    if (!raw || raw.length > 4096) throw new HttpError(400, "denied");
    const state = await miniAppLogin(raw);
    if (state !== "ok") throw new HttpError(state === "expired" ? 401 : 403, state);
    return {};
  },
  { auth: false },
);
