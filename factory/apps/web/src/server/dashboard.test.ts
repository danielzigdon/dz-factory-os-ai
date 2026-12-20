import { beforeAll, describe, expect, it } from "vitest";
import { db } from "./db";
import { getDashboard } from "./dashboard";
import { GET } from "@/app/api/jobs/tick/route";
import { makeUser, resetDb } from "@/test/helpers";

const act = (u: { id: string; role: string; teamId: string | null }) => ({ id: u.id, role: u.role, teamId: u.teamId, active: true });
let manager: Awaited<ReturnType<typeof makeUser>>;
let sales: Awaited<ReturnType<typeof makeUser>>;

beforeAll(async () => {
  await resetDb();
  manager = await makeUser("manager", { twoFactorEnabled: true });
  sales = await makeUser("sales");
  const sources = ["website", "email", "phone", "whatsapp", "manual"];
  const statuses = ["NEW", "ASSIGNED", "CONTACTED", "QUALIFIED", "DISQUALIFIED"];
  const now = Date.now();
  // AC2.6: 10,000 synthetic leads.
  await db.lead.createMany({
    data: Array.from({ length: 10_000 }, (_, i) => ({
      source: sources[i % 5]!, sourceEventId: `perf-${i}`, contactName: `דמו ${i}`, status: statuses[i % 5]!,
      originalOwnerId: i % 3 === 0 ? sales.id : null, createdAt: new Date(now - (i % 60) * 86_400_000),
    })),
  });
}, 60_000);

describe("S01 CRM dashboard (AC2.6)", () => {
  it("counts follow the actor's scope", async () => {
    const all = await getDashboard(act(manager));
    const own = await getDashboard(act(sales));
    expect(all.open).toBe(6_000);
    expect(own.open).toBeLessThan(all.open);
    expect(own.unassigned).toBe(0);
    expect(all.bySource).toHaveLength(5);
  });

  it("p95 under 1.5 s with 10,000 leads", async () => {
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t = performance.now();
      await getDashboard(act(manager));
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(0.95 * times.length) - 1]!;
    console.log(`dashboard p95 ${p95.toFixed(0)} ms`);
    expect(p95).toBeLessThan(1500);
  });

  it("the job endpoint refuses calls without the cron secret", async () => {
    process.env.CRON_SECRET = "test-cron-secret-value";
    expect((await GET(new Request("http://x/api/jobs/tick"))).status).toBe(401);
    expect((await GET(new Request("http://x/api/jobs/tick", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
    await db.lead.deleteMany({ where: { sourceEventId: { startsWith: "perf-" } } });
    const ok = await GET(new Request("http://x/api/jobs/tick", { headers: { authorization: "Bearer test-cron-secret-value" } }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ sla: { checked: 0 } });
  });
});
