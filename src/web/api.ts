import { NextResponse } from "next/server";
import { HttpError, assertSameOrigin, getSession, webEnabled } from "./auth";

export interface ApiCtx<B = Record<string, unknown>> { req: Request; adminId: number; params: Record<string, string>; body: B }

/** پوشش مشترک مسیرهای API ادمین: ادمین‌بودن (نشست) + same-origin + JSON + خطای یکدست */
export function adminApi<B = Record<string, unknown>>(fn: (c: ApiCtx<B>) => Promise<unknown>, opts: { auth?: boolean } = {}) {
  return async (req: Request, ctx: { params: Promise<Record<string, string>> }): Promise<Response> => {
    try {
      if (!webEnabled()) throw new HttpError(404, "غیرفعال است");
      await assertSameOrigin(req);
      const s = await getSession();
      if (opts.auth !== false && !s) throw new HttpError(401, "وارد نشده‌اید");
      let body = {} as B;
      if (req.method !== "GET" && req.method !== "HEAD") {
        const text = await req.text();
        if (text.length > 64_000) throw new HttpError(413, "درخواست بزرگ است");
        if (text) {
          try { body = JSON.parse(text) as B; } catch { throw new HttpError(400, "JSON نامعتبر"); }
        }
      }
      const out = await fn({ req, adminId: s?.adminId ?? 0, params: await ctx.params, body });
      if (out instanceof Response) return out;
      return NextResponse.json({ ok: true, ...(out && typeof out === "object" ? (out as object) : {}) }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      if (e instanceof HttpError) return NextResponse.json({ ok: false, error: e.message }, { status: e.status });
      console.error("admin api error", e);
      return NextResponse.json({ ok: false, error: "خطای داخلی سرور" }, { status: 500 });
    }
  };
}

export const int = (v: unknown, name: string, min = 0, max = 1e12): number => {
  const n = typeof v === "string" && /^-?\d+$/.test(v.trim()) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name} نامعتبر است`);
  return n;
};
export const str = (v: unknown, name: string, max = 200, min = 1): string => {
  if (typeof v !== "string" || v.trim().length < min || v.length > max) throw new HttpError(400, `${name} نامعتبر است`);
  return v.trim();
};
export const idParam = (p: Record<string, string>, k = "id"): number => {
  if (!/^\d{1,15}$/.test(p[k] ?? "")) throw new HttpError(400, "شناسه نامعتبر");
  return Number(p[k]);
};
