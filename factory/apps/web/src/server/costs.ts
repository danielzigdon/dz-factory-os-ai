import "server-only";
import type { Actor } from "@yc/domain";
import type { Prisma } from "@yc/db";
import { authorize } from "./actor";
import { audit } from "./audit";
import { db } from "./db";
import { badRequest, conflict, forbidden } from "./errors";

export const COST_CATEGORIES = ["labor", "material", "energy", "rework", "scrap", "transport", "overhead"] as const;
export type CostEntry = { category: typeof COST_CATEGORIES[number]; amount: number; source: string };
const uuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
export async function createCostSheet(actor: Actor, orderId: string, entries: CostEntry[]) {
  authorize(actor, "cost", "write");
  if (!uuid(orderId) || entries.length !== COST_CATEGORIES.length ||
      new Set(entries.map((e) => e.category)).size !== COST_CATEGORIES.length ||
      entries.some((e) => !COST_CATEGORIES.includes(e.category) || !Number.isSafeInteger(e.amount) || e.amount < 0 ||
        e.amount > 100_000_000 || e.source.trim().length < 3 || e.source.length > 120)) throw badRequest("INVALID_INPUT");
  const total = entries.reduce((sum, e) => sum + e.amount, 0);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order) throw badRequest("NOT_FOUND");
    const prev = await tx.costSheet.findFirst({ where: { orderId }, orderBy: { version: "desc" } });
    const sheet = await tx.costSheet.create({ data: { orderId, version: (prev?.version ?? 0) + 1, entries: entries as unknown as Prisma.InputJsonValue,
      sourceHash: order.payloadHash, total, createdById: actor.id } });
    await audit(tx, { actorId: actor.id, entity: "cost_sheets", entityId: sheet.id, action: "submit", after: { version: sheet.version, orderId } });
    return sheet;
  });
}
export async function decideCostSheet(actor: Actor, id: string, approve: boolean) {
  authorize(actor, "cost", "approve");
  if (!uuid(id)) throw badRequest("NOT_FOUND");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM cost_sheets WHERE id = ${id}::uuid FOR UPDATE`;
    const sheet = await tx.costSheet.findUnique({ where: { id } });
    if (!sheet || sheet.status !== "REVIEW") throw conflict("NOT_PENDING");
    if (sheet.createdById === actor.id) throw forbidden();
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${sheet.orderId}::uuid FOR SHARE`;
    const order = await tx.order.findUniqueOrThrow({ where: { id: sheet.orderId } });
    const latest = await tx.costSheet.findFirstOrThrow({ where: { orderId: sheet.orderId }, orderBy: { version: "desc" } });
    if (approve && (latest.id !== id || order.payloadHash !== sheet.sourceHash)) throw conflict("STALE_VERSION");
    const result = await tx.costSheet.update({ where: { id }, data: { status: approve ? "APPROVED" : "REJECTED", approvedById: actor.id, approvedAt: new Date() } });
    await audit(tx, { actorId: actor.id, entity: "cost_sheets", entityId: id, action: approve ? "approve" : "reject" });
    return result;
  });
}
export async function costOverview(actor: Actor) {
  authorize(actor, "cost", "read");
  authorize(actor, "orders", "read");
  const orders = await db.order.findMany({ orderBy: { orderedAt: "desc" }, take: 200, include: {
    lines: true, invoices: true, costSheets: { orderBy: { version: "desc" } },
    quote: { include: { versions: { orderBy: { version: "desc" }, take: 1 } } },
  } });
  return orders.map((o) => {
    const sheet = o.costSheets[0] ?? null;
    const expected = (o.quote?.versions[0]?.snapshot as { estimatedCost?: number } | undefined)?.estimatedCost ?? null;
    const billed = o.lines.length > 0 && o.lines.every((l) => l.qty > 0 && l.invoicedQty >= l.qty) && o.invoices.length > 0;
    const revenue = billed ? o.invoices.reduce((sum, i) => sum + i.total, 0) : null;
    const current = sheet?.status === "APPROVED" && sheet.sourceHash === o.payloadHash;
    const margin = current && revenue !== null && revenue > 0 ? Math.round((revenue - sheet!.total) / revenue * 1000) / 10 : null;
    return { id: o.id, orderNo: o.priorityOrderId, expected, sheet, current,
      revenue, margin: actor.role && authorizeMargin(actor) ? margin : null };
  });
}
import { grantFor } from "@yc/domain";
function authorizeMargin(actor: Actor) { return actor.active && !!grantFor(actor.role, "margin", "read"); }
