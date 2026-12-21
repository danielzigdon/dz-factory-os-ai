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
type SheetLite = { id: string; version: number; status: string; sourceHash: string; total: number };
type OrderLite = { payloadHash: string; lines: { qty: number; invoicedQty: number }[]; invoices: { total: number }[]; costSheets: SheetLite[] };
export type ActualGap = "NO_LINES" | "NOT_BILLED" | "PARTIAL_BILLING" | "NO_APPROVED_COST" | "COST_FOR_OLD_VERSION";
/**
 * LOCAL-20: actual margin only from a fully billed order and the newest approved cost sheet made for the order's
 * current version. Partial billing is never a verified margin, and a missing cost is never zero.
 */
export function actualMargin(o: OrderLite) {
  const sheets = [...o.costSheets].sort((a, b) => b.version - a.version);
  const approved = sheets.find((x) => x.status === "APPROVED") ?? null;
  const pending = sheets.some((x) => x.status === "REVIEW" && (!approved || x.version > approved.version));
  const billedRevenue = o.invoices.reduce((sum, i) => sum + i.total, 0);
  let gap: ActualGap | null = null;
  if (!o.lines.length) gap = "NO_LINES";
  else if (!o.invoices.length || o.lines.every((l) => l.invoicedQty === 0)) gap = "NOT_BILLED";
  else if (o.lines.some((l) => l.qty <= 0 || l.invoicedQty < l.qty)) gap = "PARTIAL_BILLING";
  else if (!approved) gap = "NO_APPROVED_COST";
  else if (approved.sourceHash !== o.payloadHash) gap = "COST_FOR_OLD_VERSION";
  const revenue = gap ? null : billedRevenue;
  const margin = !gap && revenue! > 0 ? Math.round((revenue! - approved!.total) / revenue! * 1000) / 10 : null;
  return { approved, pending, billedRevenue, revenue, margin, gap };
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
    const a = actualMargin(o);
    const current = !!a.approved && a.approved.sourceHash === o.payloadHash;
    return { id: o.id, orderNo: o.priorityOrderId, expected, sheet, current, approvedVersion: a.approved?.version ?? null,
      revenue: a.revenue, gap: a.gap, margin: authorizeMargin(actor) ? a.margin : null };
  });
}
import { grantFor } from "@yc/domain";
function authorizeMargin(actor: Actor) { return actor.active && !!grantFor(actor.role, "margin", "read"); }
