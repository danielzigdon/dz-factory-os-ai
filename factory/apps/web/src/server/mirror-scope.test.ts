import { randomUUID } from "node:crypto";
import { beforeEach, expect, it } from "vitest";
import { db } from "./db";
import { resetDb } from "@/test/helpers";
import { getCustomer, listWorkOrders } from "./mirror";
beforeEach(resetDb);
it("customer cards respect lead and interaction scope", async () => {
  const mine = await db.user.create({ data: { name: "דמו", email: randomUUID() + "@demo.test", role: "sales" } });
  const other = await db.user.create({ data: { name: "דמו", email: randomUUID() + "@demo.test", role: "sales" } });
  const customer = await db.customer.create({ data: { legalName: "חברה סינתטית" } });
  for (const u of [mine, other]) {
    const l = await db.lead.create({ data: { source: "manual", sourceEventId: randomUUID(), contactName: "דמו", customerId: customer.id, originalOwnerId: u.id } });
    await db.interaction.create({ data: { customerId: customer.id, leadId: l.id, actorId: u.id, channel: "phone", direction: "in", summary: "דמו" } });
  }
  const view = await getCustomer({ id: mine.id, role: "sales", active: true }, customer.id);
  expect(view.leads).toHaveLength(1); expect(view.interactions).toHaveLength(1);
});
it("production work orders do not include customer names", async () => {
  const c = await db.customer.create({ data: { legalName: "שם חסוי לדוגמה" } });
  const o = await db.order.create({ data: { priorityOrderId: "SO-DEMO", customerId: c.id, status: "open", orderedAt: new Date(), total: 0, payloadHash: "h", lastSyncedAt: new Date() } });
  await db.workOrder.create({ data: { priorityWoId: "WO-DEMO", orderId: o.id, plannedQty: 1, producedQty: 0, goodQty: 0, status: "open", payloadHash: "h", lastSyncedAt: new Date() } });
  const rows = await listWorkOrders({ id: randomUUID(), role: "operator", active: true });
  expect(rows[0]!.order).not.toHaveProperty("customer");
});

// LOCAL-08: open actions and internal quote history on the customer card, each in the caller's scope.
it("customer card shows open actions and internal quotes in scope, without cost or margin", async () => {
  const mine = await db.user.create({ data: { name: "דמו", email: randomUUID() + "@demo.test", role: "sales" } });
  const other = await db.user.create({ data: { name: "דמו", email: randomUUID() + "@demo.test", role: "sales" } });
  const customer = await db.customer.create({ data: { legalName: "חברה סינתטית" } });
  const quoteFor = async (owner: string) => {
    const lead = await db.lead.create({ data: { source: "manual", sourceEventId: randomUUID(), contactName: "דמו", customerId: customer.id, originalOwnerId: owner } });
    const opp = await db.opportunity.create({ data: { leadId: lead.id, customerId: customer.id, source: "manual", ownerId: owner } });
    const q = await db.quote.create({ data: { opportunityId: opp.id, customerId: customer.id, idempotencyKey: randomUUID() } });
    await db.quoteVersion.create({ data: { quoteId: q.id, version: 1, snapshot: { net: 10_000, total: 11_800, estimatedCost: 7_000, marginPct: 30 }, snapshotHash: randomUUID(), costConfidence: "synthetic" } });
    return lead;
  };
  const myLead = await quoteFor(mine.id), otherLead = await quoteFor(other.id);
  const later = new Date("2027-01-10T08:00Z"), sooner = new Date("2027-01-05T08:00Z");
  await db.activityTask.create({ data: { leadId: myLead.id, title: "שיחת המשך", assignedToId: mine.id, dueAt: later } });
  await db.activityTask.create({ data: { leadId: myLead.id, title: "שליחת דוגמה", assignedToId: mine.id, dueAt: sooner } });
  await db.activityTask.create({ data: { leadId: myLead.id, title: "בוצע", assignedToId: mine.id, dueAt: sooner, completedAt: new Date() } });
  await db.activityTask.create({ data: { leadId: otherLead.id, title: "של אחר", assignedToId: other.id, dueAt: sooner } });

  const sales = await getCustomer({ id: mine.id, role: "sales", active: true }, customer.id);
  expect(sales.openTasks.map((t) => t.title)).toEqual(["שליחת דוגמה", "שיחת המשך"]);
  expect(sales.nextAction?.title).toBe("שליחת דוגמה");
  expect(sales.internalQuotes).toHaveLength(1);
  expect(sales.internalQuotes[0]).toMatchObject({ version: 1, net: 10_000, total: 11_800 });
  expect(JSON.stringify(sales)).not.toMatch(/estimatedCost|marginPct|7000/);

  const manager = await getCustomer({ id: randomUUID(), role: "manager", active: true }, customer.id);
  expect(manager.internalQuotes).toHaveLength(2);
  expect(manager.openTasks).toHaveLength(3);

  const finance = await getCustomer({ id: randomUUID(), role: "finance", active: true }, customer.id);
  expect(finance.openTasks).toEqual([]); // finance reads quotes but not leads or tasks
  expect(finance.internalQuotes).toHaveLength(2);
});
