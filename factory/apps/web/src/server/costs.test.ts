import { randomUUID } from "node:crypto";
import { beforeEach, expect, it } from "vitest";
import { db } from "./db";
import { resetDb } from "@/test/helpers";
import { COST_CATEGORIES, costOverview, createCostSheet, decideCostSheet } from "./costs";
beforeEach(resetDb);
const actor = (role: string) => ({ id: randomUUID(), role, active: true });
const finance = actor("finance"), manager = actor("manager");
const entries = COST_CATEGORIES.map((category) => ({ category, amount: 1000, source: "DEMO-" + category }));
async function order() {
  return db.order.create({ data: { priorityOrderId: "SO-COST", status: "open", orderedAt: new Date(), total: 10000,
    payloadHash: "v1", lastSyncedAt: new Date(), lines: { create: { lineNo: 1, qty: 10, shippedQty: 10, invoicedQty: 10 } },
    invoices: { create: { priorityInvoiceId: "INV-COST", invoicedQty: 10, total: 10000, issuedAt: new Date(), payloadHash: "v1", lastSyncedAt: new Date() } } } });
}
it("requires complete sourced costs and independent approval before showing actual margin", async () => {
  const o = await order();
  await expect(createCostSheet(manager, o.id, entries)).rejects.toMatchObject({ status: 403 });
  await expect(createCostSheet(finance, o.id, entries.slice(1))).rejects.toMatchObject({ status: 400 });
  const sheet = await createCostSheet(finance, o.id, entries);
  expect((await costOverview(manager))[0]!.margin).toBeNull();
  await decideCostSheet(manager, sheet.id, true);
  expect((await costOverview(manager))[0]!.margin).toBe(30);
  await expect(db.costSheet.update({ where: { id: sheet.id }, data: { total: 1 } })).rejects.toThrow(/COST_SHEET_IMMUTABLE/);
});
it("rejects approval against a changed source and preserves prior versions", async () => {
  const o = await order(), sheet = await createCostSheet(finance, o.id, entries);
  await db.order.update({ where: { id: o.id }, data: { payloadHash: "v2" } });
  await expect(decideCostSheet(manager, sheet.id, true)).rejects.toMatchObject({ code: "STALE_VERSION" });
  const next = await createCostSheet(finance, o.id, entries);
  expect(next.version).toBe(2);
  await decideCostSheet(manager, next.id, true);
  expect(await db.costSheet.count({ where: { orderId: o.id } })).toBe(2);
  await expect(costOverview(actor("operator"))).rejects.toMatchObject({ status: 403 });
});
