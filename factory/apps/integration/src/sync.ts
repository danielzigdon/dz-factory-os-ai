import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@yc/db";
import { canMoveQuote } from "@yc/domain";
import type { PCustomer, PInvoice, PItem, POrder, PQuote, PShipment, PWorkOrder, PriorityReadAdapter } from "./types";

// Read mirror sync (A-04, AC4.1–AC4.7). This module and the integration worker are the only writers of the
// mirror tables. Each record is hashed; an unchanged hash means no write at all (AC4.2). A bad record is
// rejected and reported in sync_errors without stopping the run (AC4.4). Nothing here writes to Priority.

export const ENTITIES = ["items", "customers", "orders", "work_orders", "shipments", "invoices", "quote_links", "quotes"] as const;
export type Entity = (typeof ENTITIES)[number];
type Stat = { created: number; updated: number; unchanged: number; failed: number };
export type SyncStats = Record<Entity, Stat>;

const stable = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(stable) : v && typeof v === "object"
    ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])]))
    : v;
export const payloadHash = (v: unknown) => createHash("sha256").update(JSON.stringify(stable(v))).digest("hex");

class RecordError extends Error {}
const fail = (msg: string): never => { throw new RecordError(msg); };
const d = (s: string | null) => (s ? new Date(s) : null);

export interface SyncOptions { trigger: "schedule" | "manual" | "retry"; actorId?: string | null; now?: Date; /** a run row already requested from S12 */ runId?: string }

export class SyncBusyError extends Error {
  constructor() { super("SYNC_BUSY"); }
}
/** Hold a transaction-scoped lease while the mock worker runs. A crashed connection releases it. */
export async function runSync(db: PrismaClient, adapter: PriorityReadAdapter, opts: SyncOptions) {
  if (adapter.mode !== "mock") throw new Error("Only the mock Priority adapter is approved");
  if (adapter.company !== "DEMO-A") throw new Error("Only synthetic company DEMO-A is configured");
  return db.$transaction(async (lease) => {
    const rows = await lease.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('yc:integration:sync', 0)) AS locked`;
    if (!rows[0]?.locked) throw new SyncBusyError();
    if (opts.runId) {
      const requested = await db.syncRun.findUnique({ where: { id: opts.runId } });
      if (requested?.status !== "requested") throw new SyncBusyError();
    }
    await db.syncRun.updateMany({ where: { status: "running" }, data: { status: "failed", finishedAt: new Date(), stats: { error: "Worker interrupted" } } });
    return runSyncWithLease(db, adapter, opts);
  }, { timeout: 300_000, maxWait: 10_000 });
}

async function runSyncWithLease(db: PrismaClient, adapter: PriorityReadAdapter, opts: SyncOptions) {
  if (adapter.mode !== "mock") throw new Error("Only the mock Priority adapter is approved");
  if (adapter.company !== "DEMO-A") throw new Error("Only synthetic company DEMO-A is configured");
  const now = opts.now ?? new Date();
  const run = opts.runId
    ? await db.syncRun.update({ where: { id: opts.runId }, data: { status: "running", startedAt: now } })
    : await db.syncRun.create({ data: { trigger: opts.trigger, actorId: opts.actorId ?? null, startedAt: now } });
  const stats = Object.fromEntries(ENTITIES.map((e) => [e, { created: 0, updated: 0, unchanged: 0, failed: 0 }])) as SyncStats;
  let fatal: string | null = null;

  const each = async <T,>(entity: Entity, rows: T[], id: (r: T) => string, apply: (r: T, hash: string) => Promise<"created" | "updated" | "unchanged">) => {
    for (const r of rows) {
      const ext = id(r);
      try {
        const res = await apply(r, payloadHash(r));
        stats[entity][res]++;
        await db.syncError.updateMany({ where: { entity, externalId: ext, resolvedAt: null }, data: { resolvedAt: now } });
      } catch (e) {
        if (!(e instanceof RecordError)) throw e;
        stats[entity].failed++;
        await recordError(db, run.id, entity, ext, e.message, now);
      }
    }
  };

  try {
    const [items, customers, orders, wos, ships, invs, quotes] = await Promise.all([
      adapter.listItems(), adapter.listCustomers(), adapter.listOrders(), adapter.listWorkOrders(),
      adapter.listShipments(), adapter.listInvoices(), adapter.listQuotes(),
    ]);
    await each("items", items, (r) => r.partName, (r, h) => syncItem(db, r, h, now));
    await each("customers", customers, (r) => r.custId, (r, h) => syncCustomer(db, r, h, now));
    await each("orders", orders, (r) => r.orderId, (r, h) => syncOrder(db, r, h, now));
    await each("work_orders", wos, (r) => r.woId, (r, h) => syncWorkOrder(db, r, h, now));
    await each("shipments", ships, (r) => r.deliveryId, (r, h) => syncShipment(db, r, h, now));
    await each("invoices", invs, (r) => r.invoiceId, (r, h) => syncInvoice(db, r, h, now));
    const pending = await db.quote.findMany({ where: { status: "SYNC_PENDING", externalDocumentId: { not: null } } });
    await each("quote_links", pending, (q) => q.externalDocumentId!, (q) => verifyLink(db, adapter, q.id, now));
    await each("quotes", quotes, (r) => r.quoteId, (r, h) => importQuote(db, r, h, now));
    await linkOrdersToQuotes(db, now);
  } catch (e) {
    fatal = (e as Error).message;
  }
  const failed = Object.values(stats).reduce((s, x) => s + x.failed, 0);
  const status = fatal ? "failed" : failed ? "partial" : "ok";
  await db.syncRun.update({ where: { id: run.id }, data: { status, finishedAt: new Date(), stats: { ...stats, ...(fatal ? { error: fatal } : {}) } } });
  return { runId: run.id, status, stats };
}

async function recordError(db: PrismaClient, runId: string, entity: string, externalId: string, message: string, now: Date) {
  const open = await db.syncError.findFirst({ where: { entity, externalId, resolvedAt: null } });
  if (!open) {
    await db.syncError.create({ data: { runId, entity, externalId, message, createdAt: now } });
    return;
  }
  // A requested retry that failed again counts toward the limit (AC4.4).
  await db.syncError.update({
    where: { id: open.id },
    data: { message, ...(open.retryRequestedAt ? { retryCount: { increment: 1 }, retryRequestedAt: null } : {}) },
  });
}

async function syncItem(db: PrismaClient, r: PItem, h: string, now: Date) {
  const cur = await db.item.findUnique({ where: { priorityPartName: r.partName } });
  if (cur?.payloadHash === h) return "unchanged";
  const data = { description: r.description, uom: r.uom, type: r.type, payloadHash: h, lastSyncedAt: now };
  if (cur) { await db.item.update({ where: { id: cur.id }, data }); return "updated"; }
  await db.item.create({ data: { priorityPartName: r.partName, ...data } });
  return "created";
}

async function syncCustomer(db: PrismaClient, r: PCustomer, h: string, now: Date) {
  if (!r.name.trim()) fail("שם לקוח חסר");
  const cur = await db.customer.findUnique({ where: { priorityCustomerId: r.custId } });
  if (cur?.payloadHash === h) return "unchanged";
  // CRM-owned fields (business ID, dedup keys) are never overwritten from the mirror; A-01 linking stays human.
  const data = { legalName: r.name, city: r.city, payloadHash: h, lastSyncedAt: now };
  if (cur) { await db.customer.update({ where: { id: cur.id }, data }); return "updated"; }
  await db.customer.create({ data: { priorityCustomerId: r.custId, ...data } });
  return "created";
}

async function syncOrder(db: PrismaClient, r: POrder, h: string, now: Date) {
  for (const l of r.lines) {
    if (l.qty < 0 || l.shippedQty < 0 || l.invoicedQty < 0) fail(`שורה ${l.lineNo}: כמות שלילית`);
    if (l.shippedQty > l.qty) fail(`שורה ${l.lineNo}: סופק ${l.shippedQty} מתוך ${l.qty} שהוזמנו`);
    if (l.invoicedQty > l.shippedQty) fail(`שורה ${l.lineNo}: חויב יותר ממה שסופק`);
  }
  const customer = await db.customer.findUnique({ where: { priorityCustomerId: r.custId } });
  if (!customer) fail(`לקוח ${r.custId} לא קיים במראה`);
  const cur = await db.order.findUnique({ where: { priorityOrderId: r.orderId } });
  if (cur?.payloadHash === h) return "unchanged";
  const items = new Map((await db.item.findMany()).map((i) => [i.priorityPartName, i.id]));
  const data = {
    customerId: customer!.id, priorityQuoteRef: r.quoteRef, status: r.status, orderedAt: new Date(r.orderedAt), dueAt: d(r.dueAt),
    total: r.total, payloadHash: h, lastSyncedAt: now,
  };
  const lines = r.lines.map((l) => ({ lineNo: l.lineNo, itemId: items.get(l.partName) ?? null, qty: l.qty, shippedQty: l.shippedQty, invoicedQty: l.invoicedQty, ral: l.ral }));
  await db.$transaction(async (tx) => {
    if (cur) {
      await tx.orderLine.deleteMany({ where: { orderId: cur.id } });
      await tx.order.update({ where: { id: cur.id }, data: { ...data, lines: { create: lines } } });
    } else {
      await tx.order.create({ data: { priorityOrderId: r.orderId, ...data, lines: { create: lines } } });
    }
  });
  return cur ? "updated" : "created";
}

async function orderId(db: PrismaClient, ext: string) {
  const o = await db.order.findUnique({ where: { priorityOrderId: ext }, select: { id: true } });
  if (!o) fail(`הזמנה ${ext} לא קיימת במראה`);
  return o!.id;
}

async function syncWorkOrder(db: PrismaClient, r: PWorkOrder, h: string, now: Date) {
  if (r.producedQty > r.plannedQty || r.goodQty > r.producedQty) fail("כמויות ייצור לא עקביות");
  const oid = await orderId(db, r.orderId);
  const cur = await db.workOrder.findUnique({ where: { priorityWoId: r.woId } });
  if (cur?.payloadHash === h) return "unchanged";
  const item = await db.item.findUnique({ where: { priorityPartName: r.partName } });
  const data = {
    orderId: oid, itemId: item?.id ?? null, plannedQty: r.plannedQty, producedQty: r.producedQty, goodQty: r.goodQty, status: r.status,
    ral: r.ral, station: r.station, plannedStart: d(r.plannedStart), plannedEnd: d(r.plannedEnd), payloadHash: h, lastSyncedAt: now,
  };
  if (cur) { await db.workOrder.update({ where: { id: cur.id }, data }); return "updated"; }
  await db.workOrder.create({ data: { priorityWoId: r.woId, ...data } });
  return "created";
}

async function syncShipment(db: PrismaClient, r: PShipment, h: string, now: Date) {
  const oid = await orderId(db, r.orderId);
  const cur = await db.shipment.findUnique({ where: { priorityDeliveryId: r.deliveryId } });
  if (cur?.payloadHash === h) return "unchanged";
  const data = { orderId: oid, shippedQty: r.shippedQty, status: r.status, shippedAt: d(r.shippedAt), payloadHash: h, lastSyncedAt: now };
  if (cur) { await db.shipment.update({ where: { id: cur.id }, data }); return "updated"; }
  await db.shipment.create({ data: { priorityDeliveryId: r.deliveryId, ...data } });
  return "created";
}

async function syncInvoice(db: PrismaClient, r: PInvoice, h: string, now: Date) {
  const oid = await orderId(db, r.orderId);
  const cur = await db.invoice.findUnique({ where: { priorityInvoiceId: r.invoiceId } });
  if (cur?.payloadHash === h) return "unchanged";
  const data = { orderId: oid, invoicedQty: r.invoicedQty, total: r.total, issuedAt: new Date(r.issuedAt), payloadHash: h, lastSyncedAt: now };
  if (cur) { await db.invoice.update({ where: { id: cur.id }, data }); return "updated"; }
  await db.invoice.create({ data: { priorityInvoiceId: r.invoiceId, ...data } });
  return "created";
}

/**
 * AC4.7 / A-06: an internal quote moves SYNC_PENDING → SYNCED only after a read from Priority shows the
 * linked document exists with the same customer and the same amount before VAT.
 */
async function verifyLink(db: PrismaClient, adapter: PriorityReadAdapter, quoteId: string, now: Date) {
  const q = await db.quote.findUniqueOrThrow({
    where: { id: quoteId },
    include: { customer: true, opportunity: { include: { lead: { include: { customer: true } } } } },
  });
  const docId = q.externalDocumentId!;
  const p = await adapter.getQuote(docId);
  if (!p) fail(`מסמך ${docId} לא נמצא ב-Priority`);
  const customer = q.customer ?? q.opportunity?.lead.customer ?? null;
  if (!customer?.priorityCustomerId) fail("ללקוח של ההצעה אין מספר לקוח Priority");
  if (customer!.priorityCustomerId !== p!.custId) fail(`לקוח לא תואם: ${p!.custId} ב-Priority`);
  const v = await db.quoteVersion.findUniqueOrThrow({ where: { id: q.currentVersionId! } });
  const net = (v.snapshot as { net?: number }).net;
  if (net !== p!.net) fail(`סכום לא תואם: ${p!.net} ב-Priority, ${net} בהצעה`);
  const vat = (v.snapshot as { vat?: number }).vat;
  if (typeof p!.vat !== "number" || vat !== p!.vat) fail(`מע״מ לא תואם: ${p!.vat ?? "חסר"} ב-Priority, ${vat} בהצעה`);
  const taken = await db.quote.findUnique({ where: { priorityQuoteId: docId }, include: { orders: { select: { id: true } } } });
  // The document may have been imported on its own before the claim. That standalone read-only copy is
  // superseded by the internal quote (A-06: one official quote per document). Anything else is a conflict.
  const standalone = !!taken && taken.id !== q.id && taken.origin === "priority" && !taken.opportunityId && taken.orders.length === 0;
  if (taken && taken.id !== q.id && !standalone) fail(`המסמך ${docId} כבר מקושר להצעה אחרת`);
  if (!canMoveQuote(q.status, "SYNCED")) fail("מעבר סטטוס לא חוקי");
  await db.$transaction(async (tx) => {
    if (standalone) await tx.quote.update({ where: { id: taken!.id }, data: { priorityQuoteId: null, syncState: `superseded:${q.id}` } });
    await tx.quote.update({ where: { id: q.id }, data: { status: "SYNCED", syncState: "verified", linkVerifiedAt: now, priorityQuoteId: docId, externalVersion: p!.version, customerId: customer!.id } });
    await tx.auditEvent.create({ data: { actorId: null, entity: "quotes", entityId: q.id, action: "link_verified", beforeAfter: { before: { status: q.status }, after: { status: "SYNCED", priorityQuoteId: docId } } } });
  });
  return "updated" as const;
}

const prioritySnapshot = (p: PQuote) => ({ source: "priority", status: p.status, net: p.net, issuedAt: p.issuedAt, lines: p.lines });

/** AC4.6: Priority quotes are imported read-only; each change in Priority is a new locked version. */
async function importQuote(db: PrismaClient, p: PQuote, h: string, now: Date) {
  // A document an internal quote is waiting to verify is left to verifyLink, so no duplicate is created.
  const claimed = await db.quote.findFirst({ where: { externalDocumentId: p.quoteId, priorityQuoteId: null, origin: "internal", status: "SYNC_PENDING" } });
  if (claimed) return "unchanged";
  const existing = await db.quote.findUnique({ where: { priorityQuoteId: p.quoteId }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
  if (existing && existing.externalVersion === p.version) return "unchanged";
  const customer = await db.customer.findUnique({ where: { priorityCustomerId: p.custId } });
  if (!customer) fail(`לקוח ${p.custId} לא קיים במראה`);
  const snap = prioritySnapshot(p);
  const json = JSON.parse(JSON.stringify(snap)) as Prisma.InputJsonValue;
  await db.$transaction(async (tx) => {
    let quoteId = existing?.id;
    if (!quoteId) {
      const q = await tx.quote.create({
        data: {
          origin: "priority", priorityQuoteId: p.quoteId, customerId: customer!.id, status: "SYNCED", syncState: "imported",
          externalDocumentId: p.quoteId, externalVersion: p.version, idempotencyKey: `priority:${p.quoteId}`, linkVerifiedAt: now,
        },
      });
      quoteId = q.id;
    }
    const next = (existing?.versions[0]?.version ?? 0) + 1;
    const v = await tx.quoteVersion.create({
      data: { quoteId, version: next, source: "priority", snapshot: json, snapshotHash: h, costConfidence: "low", lockedAt: now },
    });
    await tx.quote.update({ where: { id: quoteId }, data: { currentVersionId: v.id, externalVersion: p.version } });
  });
  return existing ? "updated" : "created";
}

/** An order that references a synced quote links them; the quote becomes ORDER_LINKED. */
async function linkOrdersToQuotes(db: PrismaClient, now: Date) {
  const orders = await db.order.findMany({ where: { quoteId: null, priorityQuoteRef: { not: null } } });
  for (const o of orders) {
    const q = await db.quote.findUnique({ where: { priorityQuoteId: o.priorityQuoteRef! } });
    if (!q) continue;
    await db.$transaction(async (tx) => {
      await tx.order.update({ where: { id: o.id }, data: { quoteId: q.id, lastSyncedAt: now } });
      if (canMoveQuote(q.status, "ORDER_LINKED")) await tx.quote.update({ where: { id: q.id }, data: { status: "ORDER_LINKED" } });
    });
  }
}
