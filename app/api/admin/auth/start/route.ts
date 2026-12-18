import { adminApi } from "@/web/api";
import { startLogin } from "@/web/auth";
import { getBot } from "@/bot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const g = globalThis as unknown as { __botUser?: string };

export const POST = adminApi(
  async () => {
    const { id, expiresAt } = await startLogin();
    g.__botUser ??= (await getBot().api.getMe()).username;
    return { link: `https://t.me/${g.__botUser}?start=wl_${id}`, expiresAt };
  },
  { auth: false },
);
