import { queryOne, query } from "@/core";
import { HttpError, audit } from "@/web/auth";
import { adminApi, idParam, int } from "@/web/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TIERS = [100, 1000, 10000];

/** قیمت پهنای باند پلن‌های CGI (همان چیزی که منوی خرید و صورتحساب می‌خوانند) */
export const PUT = adminApi<{ mbps?: unknown; hourly?: unknown; monthly?: unknown; active?: unknown }>(async ({ adminId, params, body }) => {
  const id = idParam(params);
  const mbps = int(body.mbps, "سرعت");
  if (!TIERS.includes(mbps)) throw new HttpError(400, `سرعت باید یکی از ${TIERS.join(" / ")} باشد`);
  if (!(await queryOne("SELECT 1 FROM plans WHERE id=$1 AND datacenter='cgi'", [id]))) throw new HttpError(404, "پلن CGI پیدا نشد");
  const hourly = int(body.hourly, "قیمت ساعتی", 1, 1e10);
  const monthly = body.monthly === null || body.monthly === "" || body.monthly === undefined ? null : int(body.monthly, "قیمت ماهانه", 1, 1e11);
  const active = body.active !== false;
  await query(
    `INSERT INTO bandwidth_prices (plan_id, mbps, hourly_price, monthly_price, active) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (plan_id, mbps) DO UPDATE SET hourly_price=EXCLUDED.hourly_price, monthly_price=EXCLUDED.monthly_price, active=EXCLUDED.active`,
    [id, mbps, hourly, monthly, active],
  );
  await audit(adminId, "bandwidth_price", `${id}:${mbps}`, { hourly, monthly, active });
  return {};
});
