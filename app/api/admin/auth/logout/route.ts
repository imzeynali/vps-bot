import { adminApi } from "@/web/api";
import { audit, logout } from "@/web/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = adminApi<{ all?: boolean }>(async ({ adminId, body }) => {
  await audit(adminId, body.all ? "logout_all" : "logout", null);
  await logout(body.all === true);
  return {};
});
