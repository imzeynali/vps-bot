/** ساخت خودکار گروه امنیتی allow_all در ریجنی که آن را ندارد (بدون دیتابیس؛ fetch شبیه‌سازی شده) */
import assert from "node:assert/strict";

process.env.CGI_AUTH_URL = "http://cgi.test/identity/v3";
process.env.CGI_APP_CRED_ID = "id";
process.env.CGI_APP_CRED_SECRET = "secret";

const groups: { id: string; name: string }[] = [];
const rules: string[] = [];
let failRules = false;
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers });

globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const u = new URL(String(input));
  if (u.pathname.endsWith("/auth/tokens"))
    return json(201, { token: { expires_at: new Date(Date.now() + 3600_000).toISOString(), catalog: [{ type: "network", endpoints: [{ interface: "public", region: "us-east", url: "http://cgi.test/network" }] }] } }, { "x-subject-token": "t" });
  const body = init.body ? JSON.parse(String(init.body)) : {};
  if (init.method === "GET") return json(200, { security_groups: groups.filter((g) => g.name === u.searchParams.get("name")) });
  if (init.method === "DELETE") { groups.pop(); return json(204, null); }
  if (u.pathname.endsWith("/security-groups")) {
    const g = { id: `sg-${groups.length + 1}`, name: body.security_group.name };
    groups.push(g);
    return json(201, { security_group: g });
  }
  if (failRules) return json(500, {});
  rules.push(body.security_group_rule.ethertype);
  return json(201, {});
}) as typeof fetch;

async function main() {
  const OS = await import("@/datacenters/cgi/openstack");
  failRules = true;
  await assert.rejects(OS.securityGroupId("us-east", "allow_all"));
  assert.equal(groups.length, 0, "گروه ناقص باید حذف شود");
  failRules = false;
  const [a, b] = await Promise.all([OS.securityGroupId("us-east", "allow_all"), OS.securityGroupId("us-east", "allow_all")]);
  assert.equal(a, b);
  assert.equal(groups.length, 1);
  assert.deepEqual(rules, ["IPv4", "IPv6"]);
  await assert.rejects(OS.securityGroupId("us-east", "custom"), /پیدا نشد/);
  assert.equal(groups.length, 1);
  console.log("✔ گروه امنیتی: ساخت خودکار، پاکسازی گروه ناقص، بدون تکرار");
}
main().catch((e) => { console.error(e); process.exit(1); });
