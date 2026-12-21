import { beforeEach, describe, expect, it } from "vitest";
import { db } from "./db";
import { getActor } from "./actor";
import { changeUserRole } from "./users";
import { makeUser, resetDb, signIn } from "@/test/helpers";

beforeEach(resetDb);

// LOCAL-03 (A-02, S11): changing an existing user's role.
describe("changeUserRole (LOCAL-03)", () => {
  it("changes the role, ends every session of that user and audits before/after", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const u = await makeUser("sales");
    const s = await signIn(u.email);
    await changeUserRole({ id: mgr.id, role: "manager", active: true }, u.id, "warehouse", "sales");
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).role).toBe("warehouse");
    expect(await db.session.count({ where: { userId: u.id } })).toBe(0);
    await expect(getActor(s.headers)).rejects.toThrow();
    const a = await db.auditEvent.findFirstOrThrow({ where: { entity: "users", entityId: u.id, action: "role_change" } });
    expect(a.beforeAfter).toMatchObject({ before: { role: "sales" }, after: { role: "warehouse", sessionsEnded: 1 } });
  });

  it("refuses a stale change (someone changed the role first) without writing", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const u = await makeUser("sales");
    const actor = { id: mgr.id, role: "manager", active: true };
    const results = await Promise.allSettled([
      changeUserRole(actor, u.id, "warehouse", "sales"),
      changeUserRole(actor, u.id, "quality", "sales"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(String(rejected.reason)).toContain("STALE_ROLE");
    expect(await db.auditEvent.count({ where: { action: "role_change" } })).toBe(1);
  });

  it("rejects self-change, unknown roles, inactive users and actors without users:update", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const sales = await makeUser("sales");
    const off = await makeUser("sales", { active: false });
    const actor = { id: mgr.id, role: "manager", active: true };
    await expect(changeUserRole(actor, mgr.id, "sales", "manager")).rejects.toThrow("CANNOT_CHANGE_OWN_ROLE");
    await expect(changeUserRole(actor, sales.id, "owner", "sales")).rejects.toThrow("INVALID_ROLE");
    await expect(changeUserRole(actor, off.id, "warehouse", "sales")).rejects.toThrow("USER_INACTIVE");
    await expect(changeUserRole({ id: sales.id, role: "sales", active: true }, off.id, "warehouse", "sales")).rejects.toThrow();
    expect(await db.auditEvent.count({ where: { action: "role_change" } })).toBe(0);
  });

  it("a user moved into a role that needs MFA must enrol before any new session", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const u = await makeUser("sales");
    await changeUserRole({ id: mgr.id, role: "manager", active: true }, u.id, "manager", "sales");
    const s = await signIn(u.email);
    expect(s.status).not.toBe(200);
    expect(await db.session.count({ where: { userId: u.id } })).toBe(0);
  });

  it("open leads owned by a user moved out of sales go back to the triage queue", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const u = await makeUser("sales");
    const lead = await db.lead.create({ data: { source: "website", sourceEventId: "role-1", contactName: "דמו", status: "CONTACTED", originalOwnerId: u.id } });
    const r = await changeUserRole({ id: mgr.id, role: "manager", active: true }, u.id, "warehouse", "sales");
    expect(r.freedLeads).toBe(1);
    expect(await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).toMatchObject({ originalOwnerId: null, status: "TRIAGE" });
  });
});
