import { beforeEach, describe, expect, it } from "vitest";
import { db } from "./db";
import { assignLead, getLead, listLeads, logCustomerSearch, mergeLeads, qualifyLead, linkCustomer, addInteraction, changeStatus } from "./leads";
import { makeUser, resetDb } from "@/test/helpers";

beforeEach(resetDb);
let n = 0;
const lead = (data: Record<string, unknown> = {}) =>
  db.lead.create({ data: { source: "manual", sourceEventId: `e${++n}`, contactName: "דמו", ...data } });
const act = (u: { id: string; role: string; teamId: string | null }) => ({ id: u.id, role: u.role, teamId: u.teamId, active: true });

describe("S02 lead actions", () => {
  it("AC1.7: assign sets original owner + ASSIGNED + one audit row", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const s = await makeUser("sales");
    const l = await lead();
    await assignLead(act(mgr), l.id, s.id);
    expect(await db.lead.findUniqueOrThrow({ where: { id: l.id } })).toMatchObject({ originalOwnerId: s.id, status: "ASSIGNED" });
    expect(await db.auditEvent.count({ where: { entityId: l.id, action: "assign" } })).toBe(1);
  });

  it("sales cannot assign; deputy assigns only inside the team", async () => {
    const s = await makeUser("sales");
    const d = await makeUser("deputy", { teamId: "t1" });
    const other = await makeUser("sales", { teamId: "t2" });
    const l = await lead({ originalOwnerId: s.id, status: "ASSIGNED" });
    await expect(assignLead(act(s), l.id, s.id)).rejects.toMatchObject({ status: 403 });
    await expect(assignLead(act(d), l.id, other.id)).rejects.toMatchObject({ status: 403 });
    await assignLead(act(d), l.id, s.id);
  });

  it("rejects assigning to an inactive user or a role that cannot work leads", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const off = await makeUser("sales", { active: false });
    const tv = await makeUser("tv");
    const l = await lead();
    await expect(assignLead(act(mgr), l.id, off.id)).rejects.toThrow("INVALID_OWNER");
    await expect(assignLead(act(mgr), l.id, tv.id)).rejects.toThrow("INVALID_OWNER");
  });

  it("sales sees only own leads; unknown ids are not readable", async () => {
    const a = await makeUser("sales");
    const b = await makeUser("sales");
    await lead({ originalOwnerId: a.id, status: "ASSIGNED" });
    const lb = await lead({ originalOwnerId: b.id, status: "ASSIGNED" });
    const rows = await listLeads(act(a), "all");
    expect(rows).toHaveLength(1);
    await expect(getLead(act(a), lb.id)).rejects.toMatchObject({ status: 403 });
  });

  it("TC-DUP-07: QUALIFIED is blocked until a manual customer search; then an internal customer is created", async () => {
    const s = await makeUser("sales");
    const l = await lead({ originalOwnerId: s.id, status: "CONTACTED", companyName: "חברה (דמו)" });
    await expect(qualifyLead(act(s), l.id)).rejects.toThrow("CUSTOMER_SEARCH_REQUIRED");
    await logCustomerSearch(act(s), l.id, "חברה");
    const { customerId } = await qualifyLead(act(s), l.id);
    const c = await db.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect(c.priorityCustomerId).toBeNull();
    expect((await db.lead.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("QUALIFIED");
  });

  it("qualify with a linked customer creates no new customer; invalid transitions are refused", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const c = await db.customer.create({ data: { legalName: "לקוח (דמו)" } });
    const l = await lead({ status: "NEW" });
    await expect(qualifyLead(act(mgr), l.id)).rejects.toThrow("INVALID_TRANSITION");
    await linkCustomer(act(mgr), l.id, c.id);
    await assignLead(act(mgr), l.id, mgr.id);
    await changeStatus(act(mgr), l.id, "CONTACTED");
    await qualifyLead(act(mgr), l.id);
    expect(await db.customer.count()).toBe(1);
  });

  it("TC-DUP-08: merge moves tasks and interactions to B in one transaction, A becomes MERGED, B owner unchanged, one audit", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const ownerB = await makeUser("sales");
    const a = await lead();
    const b = await lead({ originalOwnerId: ownerB.id, status: "ASSIGNED" });
    await db.activityTask.createMany({ data: [{ leadId: a.id, title: "1" }, { leadId: a.id, title: "2" }] });
    await db.interaction.createMany({ data: [1, 2, 3].map((i) => ({ leadId: a.id, channel: "phone", direction: "in", summary: String(i) })) });
    await db.attachment.create({ data: { entity: "lead", entityId: a.id, storageKey: "k", mime: "text/plain", size: 1, sha256: "x" } });
    const moved = await mergeLeads(act(mgr), a.id, b.id);
    expect(moved).toEqual({ tasks: 2, interactions: 3, attachments: 1, opportunity: 0 });
    expect(await db.activityTask.count({ where: { leadId: b.id } })).toBe(2);
    expect(await db.interaction.count({ where: { leadId: b.id } })).toBe(3);
    expect(await db.lead.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: "MERGED", mergedIntoId: b.id });
    expect((await db.lead.findUniqueOrThrow({ where: { id: b.id } })).originalOwnerId).toBe(ownerB.id);
    expect(await db.auditEvent.count({ where: { action: "merge" } })).toBe(1);
    expect((await listLeads(act(mgr), "all")).map((l) => l.id)).not.toContain(a.id);
  });

  it("TC-DUP-09: merge across different Priority customers is blocked with a manager alert and no change", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const c1 = await db.customer.create({ data: { legalName: "א (דמו)", priorityCustomerId: "P-1" } });
    const c2 = await db.customer.create({ data: { legalName: "ב (דמו)", priorityCustomerId: "P-2" } });
    const a = await lead({ customerId: c1.id });
    const b = await lead({ customerId: c2.id });
    await expect(mergeLeads(act(mgr), a.id, b.id)).rejects.toThrow("DIFFERENT_PRIORITY_CUSTOMERS");
    expect((await db.lead.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("NEW");
    expect(await db.notification.count({ where: { eventId: { startsWith: "merge-block" } } })).toBe(1);
  });

  it("TC-DUP-10: merge without leads:merge → 403, no change", async () => {
    const s = await makeUser("sales");
    const a = await lead({ originalOwnerId: s.id });
    const b = await lead({ originalOwnerId: s.id });
    await expect(mergeLeads(act(s), a.id, b.id)).rejects.toMatchObject({ status: 403 });
    expect((await db.lead.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("NEW");
  });

  it("A-09: a logged call by the responsible person marks the lead handled", async () => {
    const s = await makeUser("sales");
    const l = await lead({ originalOwnerId: s.id, status: "ASSIGNED" });
    await addInteraction(act(s), l.id, "שיחה ראשונה");
    expect((await db.lead.findUniqueOrThrow({ where: { id: l.id } })).handledAt).not.toBeNull();
  });
});
