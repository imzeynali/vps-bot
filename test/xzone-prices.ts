/** تست بدون دیتابیس: تطبیق نام پلن، قیمت‌ها و خواندن مشخصات. اجرا: npx tsx test/xzone-prices.ts */
import assert from "node:assert/strict";

async function main() {
  const { KNOWN_PLANS, knownPlan } = await import("../src/datacenters/xzone/catalog");
  const { parseProducts } = await import("../src/datacenters/xzone/seed");
  for (const k of KNOWN_PLANS) {
    assert.equal(knownPlan(k.name), k);
    assert.equal(k.monthly, k.hourly * 720);
    assert.equal(knownPlan(`${k.name} Streaming`), null);
  }
  const [a, b, c] = parseProducts([
    { id: "a", name: "VPS III KVM", category: "VPS", specs: {} },
    { id: "b", name: "VPS X", category: "VPS", specs: { vCores: 4, ramGB: 8, "Disk Size": "1 TB" } },
    { id: "c", name: "VPS VI KVM", category: "VPS" },
  ] as any);
  assert.deepEqual([a!.cpu, a!.ramMb, a!.diskGb], [2, 8192, 60]);
  assert.deepEqual([b!.cpu, b!.ramMb, b!.diskGb], [4, 8192, 1000]);
  assert.deepEqual([c!.cpu, c!.ramMb, c!.diskGb], [8, 32768, 120]);
  console.log("✅ xzone prices/specs");
}
main().catch((e) => { console.error(e); process.exit(1); });
export {};
