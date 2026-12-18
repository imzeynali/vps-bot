import { adminApi } from "@/web/api";
import { pollLogin } from "@/web/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = adminApi(async () => ({ state: await pollLogin() }), { auth: false });
