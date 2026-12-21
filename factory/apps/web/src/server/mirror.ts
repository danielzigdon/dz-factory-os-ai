import "server-only";
import type { Actor } from "@yc/domain";
import { grantFor, redactSensitive } from "@yc/domain";
import type { Prisma } from "@yc/db";
import { authorize } from "./actor";
import { leadScopeWhere } from "./leads";
import { oppScope } from "./quotes";
import { db } from "./db";
import { badRequest } from "./errors";

// Read-only views over the Priority mirror (A-04): S03 customers, S07 work orders, S08 orders/deliveries.
// Nothing here writes a mirror table.

/** Orders due within this many days with quantity still to deliver count as at risk. Default, pending decision. */
export const AT_RISK_DAYS = 3;
const DAY = 86_400_000;

type OrderWithRels = Prisma.OrderGetPayload<{ include: { lines: true; workOrders: true; shipments: true; invoices: true; customer: true } }>;

/** UAT 6 / AC4.3: ordered, produced, good, shipped, invoiced and the balance still to deliver. */
export function orderProgress(o: OrderWithRels, now = new Date()) {
  const ordered = o.lines.reduce((s, l) => s + l.qty, 0);
  const shipped = o.lines.reduce((s, l) => s + l.shippedQty, 0);
  const invoiced = o.lines.reduce((s, l) => s + l.invoicedQty, 0);
  const produced = o.workOrders.reduce((s, w) => s + w.producedQty, 0);
  const good = o.workOrders.reduce((s, w) => s + w.goodQty, 0);
  const remaining = Math.max(0, ordered - shipped);
  const late = !!o.dueAt && o.dueAt < now && remaining > 0;
  const atRisk = !!o.dueAt && remaining > 0 && o.dueAt.getTime() - now.getTime() <= AT_RISK_DAYS * DAY;
  return { ordered, produced, good, shipped, invoiced, remaining, late, atRisk };
}

const ORDER_INCLUDE = { lines: true, workOrders: true, shipments: true, invoices: true, customer: true } as const;

export async function listOrders(actor: Actor, filter: "open" | "risk" | "all" = "open", now = new Date()) {
  authorize(actor, "orders", "read");
  const rows = await db.order.findMany({ include: ORDER_INCLUDE, orderBy: [{ dueAt: "asc" }, { priorityOrderId: "asc" }], take: 500 });
  const out = rows.map((o) => ({ ...o, progress: orderProgress(o, now) }));
  if (filter === "all") return out;
  if (filter === "risk") return out.filter((o) => o.progress.atRisk);
  return out.filter((o) => o.progress.remaining > 0);
}

export async function getOrder(actor: Actor, id: string, now = new Date()) {
  authorize(actor, "orders", "read");
  const o = await db.order.findUnique({
    where: { id },
    include: { ...ORDER_INCLUDE, lines: { include: { item: true }, orderBy: { lineNo: "asc" } }, workOrders: { include: { item: true }, orderBy: { priorityWoId: "asc" } }, quote: { select: { id: true, opportunityId: true, priorityQuoteId: true, status: true } } },
  });
  if (!o) throw badRequest("NOT_FOUND");
  return { ...o, progress: orderProgress(o, now) };
}

export async function listWorkOrders(actor: Actor, status?: string) {
  authorize(actor, "work_orders", "read");
  return db.workOrder.findMany({
    where: status ? { status } : {},
    include: { order: { select: { id: true, priorityOrderId: true, dueAt: true } }, item: true },
    orderBy: [{ plannedStart: "asc" }, { priorityWoId: "asc" }], take: 500,
  });
}

export async function listCustomers(actor: Actor, q = "") {
  authorize(actor, "customers", "read");
  const term = q.trim().slice(0, 80);
  const where: Prisma.CustomerWhereInput = { mergedIntoId: null, ...(term ? { OR: [{ legalName: { contains: term, mode: "insensitive" } }, { priorityCustomerId: { contains: term, mode: "insensitive" } }, { city: { contains: term } }] } : {}) };
  return db.customer.findMany({
    where, orderBy: { legalName: "asc" }, take: 200,
    select: { id: true, legalName: true, priorityCustomerId: true, city: true, phoneNormalized: true, _count: { select: { orders: !!grantFor(actor.role, "orders", "read"), leads: { where: grantFor(actor.role, "leads", "read") ? leadScopeWhere(actor) : { id: "00000000-0000-0000-0000-000000000000" } } } } },
  });
}

/** S03: customer card. Orders only for roles that may read them; quote money is never cost or margin. */
export async function getCustomer(actor: Actor, id: string, now = new Date()) {
  authorize(actor, "customers", "read");
  const c = await db.customer.findUnique({
    where: { id },
    include: {
      contacts: true,
      leads: { where: grantFor(actor.role, "leads", "read") ? leadScopeWhere(actor) : { id: "00000000-0000-0000-0000-000000000000" }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, status: true, createdAt: true, contactName: true, source: true, opportunity: { select: { id: true, stage: true } } } },
      interactions: { where: grantFor(actor.role, "interactions", "read") && grantFor(actor.role, "leads", "read") ? { lead: leadScopeWhere(actor) } : { id: "00000000-0000-0000-0000-000000000000" }, orderBy: { at: "desc" }, take: 20 },
      quotes: { where: { origin: "priority", priorityQuoteId: { not: null } }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, priorityQuoteId: true, status: true, externalVersion: true } },
    },
  });
  if (!c) throw badRequest("NOT_FOUND");
  const orders = grantFor(actor.role, "orders", "read")
    ? (await db.order.findMany({ where: { customerId: id }, include: ORDER_INCLUDE, orderBy: { orderedAt: "desc" }, take: 50 })).map((o) => ({ ...o, progress: orderProgress(o, now) }))
    : null;
  // LOCAL-08: internal quote history, in the same scope as the opportunity list. Only the version number and the
  // customer-facing amounts leave the snapshot; cost and margin never do.
  const qScope = grantFor(actor.role, "quotes", "read");
  const internalQuotes = qScope
    ? (await db.quote.findMany({
        where: { origin: "internal", AND: [{ OR: [{ customerId: id }, { opportunity: { customerId: id } }] }, { opportunity: oppScope(actor, qScope) }] },
        orderBy: { createdAt: "desc" }, take: 20,
        select: { id: true, status: true, createdAt: true, opportunityId: true, versions: { orderBy: { version: "desc" }, take: 1, select: { version: true, snapshot: true } } },
      })).map(({ versions, ...q }) => {
        const snap = (versions[0]?.snapshot ?? {}) as { net?: number; total?: number };
        return { ...q, version: versions[0]?.version ?? null, net: snap.net ?? null, total: snap.total ?? null };
      })
    : [];
  // Open tasks on this customer's leads, within the caller's lead and task scope; the earliest due is the next action.
  const tScope = grantFor(actor.role, "tasks", "read");
  const openTasks = tScope && grantFor(actor.role, "leads", "read")
    ? await db.activityTask.findMany({
        where: { completedAt: null, lead: { AND: [leadScopeWhere(actor), { customerId: id }] }, ...(tScope === "own" ? { assignedToId: actor.id } : {}) },
        orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: 20,
        select: { id: true, title: true, dueAt: true, leadId: true },
      })
    : [];
  return redactSensitive({ ...c, orders, internalQuotes, openTasks, nextAction: openTasks[0] ?? null }, actor.role);
}
