import { getBot } from "@/bot";
import { settleInvoice } from "@/lib/cryptoPay";
import { verifyWebhook } from "@/lib/zypher";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** وبهوک Zypher — آدرس: {APP_URL}/api/zypher/webhook */
export async function POST(req: Request): Promise<Response> {
  const raw = await req.text();
  if (raw.length > 64_000 || !verifyWebhook(raw, req.headers.get("x-webhook-signature"))) {
    return new Response("invalid signature", { status: 401 });
  }
  let body: { event?: string; data?: { invoiceId?: unknown } };
  try { body = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }
  const id = body.data?.invoiceId;
  if (body.event !== "invoice.paid" || typeof id !== "string") return new Response("ok");
  try {
    await settleInvoice(getBot().api, id);
    return new Response("ok");
  } catch (e) {
    console.error("zypher webhook failed", e);
    return new Response("retry", { status: 500 }); // Zypher دوباره ارسال می‌کند
  }
}
