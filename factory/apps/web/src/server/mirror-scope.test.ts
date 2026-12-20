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
