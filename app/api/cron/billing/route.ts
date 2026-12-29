import { NextResponse } from "next/server";
import { getBot } from "@/bot";
import { config } from "@/lib/config";
import { runBilling } from "@/lib/billing";
import { reconcileCards } from "@/lib/bluCard";
import { reconcileCrypto } from "@/lib/cryptoPay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: Request) {
  const auth = req.headers.get("authorization");
  if (!config.cronSecret || auth !== `Bearer ${config.cronSecret}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const result = await runBilling(getBot().api);
  const cryptoCredited = await reconcileCrypto(getBot().api).catch((e) => (console.error("crypto reconcile failed", e), 0));
  const cardCredited = await reconcileCards(getBot().api).catch((e) => (console.error("card reconcile failed", e), 0));
  return NextResponse.json({ ok: true, ...result, cryptoCredited, cardCredited });
}

export const GET = handle;
export const POST = handle;
