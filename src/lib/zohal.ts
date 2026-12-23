import { config } from "./config";

/**
 * استعلام شاهکار زحل (تطابق کد ملی و موبایل):
 * POST /api/v0/services/inquiry/shahkar  با هدر Authorization: Bearer <ZOHAL_TOKEN>
 * زحل فقط به IPهایی پاسخ می‌دهد که در پنل آن ثبت شده باشند (IP سرور ربات).
 */
export type ShahkarResult =
  | { status: "matched" }
  | { status: "mismatch" }
  | { status: "invalid"; detail: string } // ورودی نامعتبر (result=6 با HTTP 400)
  | { status: "unavailable"; detail: string }; // تنظیم‌نشده/قطعی/خطای زحل ← نه تأیید، نه رد

interface ZohalReply {
  result?: number;
  response_body?: { data?: { matched?: unknown }; message?: string; error_code?: string | null };
}

export async function shahkar(mobile: string, nationalCode: string): Promise<ShahkarResult> {
  const { token, baseUrl, timeoutMs } = config.zohal;
  if (!token) return { status: "unavailable", detail: "ZOHAL_TOKEN تنظیم نشده است" };
  try {
    const r = await fetch(`${baseUrl}/api/v0/services/inquiry/shahkar`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ mobile, national_code: nationalCode }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
    const j = (await r.json().catch(() => null)) as ZohalReply | null;
    const body = j?.response_body;
    // فقط پاسخ کاملاً موفق معتبر است؛ هر چیز دیگر هرگز کاربر را تأیید نمی‌کند
    if (r.ok && j?.result === 1 && !body?.error_code && typeof body?.data?.matched === "boolean") {
      return { status: body.data.matched ? "matched" : "mismatch" };
    }
    const detail = `HTTP ${r.status} result=${j?.result ?? "?"} ${body?.error_code ?? ""} ${body?.message ?? ""}`.trim();
    return r.status === 400 && j?.result === 6 ? { status: "invalid", detail } : { status: "unavailable", detail };
  } catch (e) {
    return { status: "unavailable", detail: e instanceof Error ? e.message : String(e) };
  }
}
