import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Actor } from "@yc/domain";
import type { Prisma } from "@yc/db";
import { authorize } from "./actor";
import { audit } from "./audit";
import { db } from "./db";
import { badRequest, conflict, forbidden } from "./errors";

type Tx = Prisma.TransactionClient;
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const uuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const grams = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 1_000_000_000;
const text = (s: string) => { const t = s.trim(); if (t.length < 3 || t.length > 300) throw badRequest("REASON_REQUIRED"); return t; };
const demo = (x: { source: string; company: string }) => { if (x.source !== "mock" || x.company !== "DEMO-A") throw forbidden(); };
async function lock(tx: Tx, key: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
}
async function lotLock(tx: Tx, id: string) {
  if (!uuid(id)) throw badRequest("NOT_FOUND");
  await tx.$queryRaw`SELECT id FROM powder_lots WHERE id = ${id}::uuid FOR UPDATE`;
  const lot = await tx.powderLot.findUnique({ where: { id } });
  if (!lot) throw badRequest("NOT_FOUND");
  demo(lot);
  return lot;
}
export async function listStock(actor: Actor) {
  authorize(actor, "stock", "read");
  return Promise.all([
    db.powderLot.findMany({ where: { source: "mock", company: "DEMO-A" }, include: { movements: { orderBy: { createdAt: "desc" }, take: 20 } }, orderBy: { lot: "asc" } }),
    db.powderReceipt.findMany({ where: { source: "mock", company: "DEMO-A" }, orderBy: { documentNo: "asc" } }),
    db.powderAdjustment.findMany({ where: { lotId: { in: (await db.powderLot.findMany({ where: { source: "mock", company: "DEMO-A" }, select: { id: true } })).map((l) => l.id) } }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
}

/** Duplicate source documents are compared by identity and content, never by SKU and quantity. */
export async function observeReceipt(actor: Actor, data: {
  documentNo: string; lineNo: number; sku: string; lot: string; site: string; location: string;
  expectedRal: string; expectedFinish: string; expectedGrams: number; mailAt: Date | null; deliveryAt: Date | null;
}) {
  authorize(actor, "stock", "update");
  if (!/^DN-DEMO-[A-Z0-9-]{1,30}$/.test(data.documentNo) || !Number.isSafeInteger(data.lineNo) || data.lineNo < 1 || !grams(data.expectedGrams)) throw badRequest("INVALID_INPUT");
  const payloadHash = hash(data);
  return db.$transaction(async (tx) => {
    await lock(tx, "receipt:" + data.documentNo + ":" + data.lineNo);
    const key = { source: "mock", company: "DEMO-A", documentNo: data.documentNo, lineNo: data.lineNo };
    const old = await tx.powderReceipt.findUnique({ where: { source_company_documentNo_lineNo: key } });
    if (old) {
      if (old.payloadHash === payloadHash) return old;
      await audit(tx, { actorId: actor.id, entity: "powder_receipts", entityId: old.id, action: "source_conflict", after: { incomingHash: payloadHash } });
      return tx.powderReceipt.update({ where: { id: old.id }, data: { status: "CONFLICT" } });
    }
    return tx.powderReceipt.create({ data: { ...key, ...data, payloadHash } });
  });
}

export interface ReceiptEvidence {
  receiptId: string; actualRal: string; actualFinish: string; grossGrams: number; tareGrams: number | null;
  physicalAt: Date; evidenceRef: string;
}
/** Net weight is only accepted with verified tare and independent physical evidence. */
export async function confirmReceipt(actor: Actor, input: ReceiptEvidence, now = new Date()) {
  authorize(actor, "stock", "update");
  if (!uuid(input.receiptId) || !grams(input.grossGrams) || input.physicalAt > now || !Number.isFinite(input.physicalAt.getTime())) throw badRequest("INVALID_INPUT");
  const evidenceRef = text(input.evidenceRef);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM powder_receipts WHERE id = ${input.receiptId}::uuid FOR UPDATE`;
    const r = await tx.powderReceipt.findUnique({ where: { id: input.receiptId } });
    if (!r) throw badRequest("NOT_FOUND");
    demo(r);
    if (!["PENDING", "REVIEW"].includes(r.status)) throw conflict("RECEIPT_ALREADY_RECORDED");
    const validTare = input.tareGrams !== null && Number.isSafeInteger(input.tareGrams) && input.tareGrams >= 0 && input.tareGrams < input.grossGrams;
    const matching = input.actualRal.trim().toUpperCase() === r.expectedRal.toUpperCase() && input.actualFinish.trim() === r.expectedFinish;
    const observation = { actualRal: input.actualRal.trim().slice(0, 60), actualFinish: input.actualFinish.trim().slice(0, 60),
      grossGrams: input.grossGrams, tareGrams: input.tareGrams, physicalAt: input.physicalAt.toISOString(), evidenceRef };
    if (!validTare || !matching) {
      await tx.powderReceipt.update({ where: { id: r.id }, data: { status: "REVIEW", physicalAt: input.physicalAt, observation, evidenceRef } });
      await audit(tx, { actorId: actor.id, entity: "powder_receipts", entityId: r.id, action: "review_required", after: observation });
      return { status: "REVIEW" };
    }
    const net = input.grossGrams - input.tareGrams!;
    const verifiedObservation = { ...observation, netGrams: net, varianceGrams: net - r.expectedGrams };
    const lotKey = { source: r.source, company: r.company, site: r.site, sku: r.sku, lot: r.lot, location: r.location };
    await lock(tx, "lot:" + JSON.stringify(lotKey));
    const lot = await tx.powderLot.upsert({ where: { source_company_site_sku_lot_location: lotKey }, create: { ...lotKey, ral: r.expectedRal, finish: r.expectedFinish },
      update: {} });
    if (lot.ral !== r.expectedRal || lot.finish !== r.expectedFinish) throw conflict("LOT_MISMATCH");
    if (lot.availableGrams + lot.reservedGrams + lot.heldGrams + net > 1_000_000_000) throw conflict("QUANTITY_EXCEEDED");
    await tx.powderLot.update({ where: { id: lot.id }, data: { availableGrams: { increment: net } } });
    await tx.powderMovement.create({ data: { requestId: "receipt:" + r.id, payloadHash: hash(observation), lotId: lot.id, actorId: actor.id, action: "receive", grams: net, reason: evidenceRef, receiptId: r.id } });
    await tx.powderReceipt.update({ where: { id: r.id }, data: { status: "RECORDED", physicalAt: input.physicalAt, recordedAt: now, evidenceRef, observation: verifiedObservation, reviewedById: actor.id } });
    await audit(tx, { actorId: actor.id, entity: "powder_receipts", entityId: r.id, action: "record", after: { lotId: lot.id, net, observation: verifiedObservation } });
    return { status: "RECORDED", lotId: lot.id };
  });
}

/** A later source-balance observation is distinct from physical return and local recording. */
export async function confirmBalanceObservation(actor: Actor, receiptId: string, observedAt: Date, evidence: string) {
  authorize(actor, "stock", "update");
  if (!uuid(receiptId) || !Number.isFinite(observedAt.getTime()) || observedAt > new Date()) throw badRequest("INVALID_INPUT");
  const ref = text(evidence);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM powder_receipts WHERE id = ${receiptId}::uuid FOR UPDATE`;
    const r = await tx.powderReceipt.findUnique({ where: { id: receiptId } });
    if (!r) throw badRequest("NOT_FOUND");
    demo(r);
    if (!r.recordedAt || observedAt < r.recordedAt || r.balanceAt) throw conflict("INVALID_TRANSITION");
    await tx.powderReceipt.update({ where: { id: r.id }, data: { balanceAt: observedAt } });
    await audit(tx, { actorId: actor.id, entity: "powder_receipts", entityId: r.id, action: "balance_observed", after: { observedAt, evidence: ref } });
  });
}

export type PowderAction = "reserve" | "unreserve" | "issue" | "consume" | "return" | "hold" | "release" | "scrap";
export interface PowderCommand { requestId: string; lotId: string; action: PowderAction; grams: number; unitId?: string; reason: string }
export async function movePowder(actor: Actor, c: PowderCommand) {
  if (c.action === "release" || c.action === "scrap") authorize(actor, "quality", "approve");
  else authorize(actor, "stock", "update");
  if (!uuid(c.requestId) || !grams(c.grams) || !["reserve", "unreserve", "issue", "consume", "return", "hold", "release", "scrap"].includes(c.action)) throw badRequest("INVALID_INPUT");
  const reason = text(c.reason);
  const payloadHash = hash({ actor: actor.id, ...c, reason });
  return db.$transaction(async (tx) => {
    await lock(tx, "movement:" + c.requestId);
    const existing = await tx.powderMovement.findUnique({ where: { requestId: c.requestId } });
    if (existing) {
      if (existing.actorId !== actor.id || existing.payloadHash !== payloadHash) throw conflict("REQUEST_CONFLICT");
      return existing;
    }
    const lot = await lotLock(tx, c.lotId);
    let a = lot.availableGrams, r = lot.reservedGrams, h = lot.heldGrams;
    let allocation: Awaited<ReturnType<typeof tx.powderAllocation.findUnique>> = null;
    if (["reserve", "unreserve", "issue", "consume", "return"].includes(c.action)) {
      if (!c.unitId || !uuid(c.unitId)) throw badRequest("UNIT_REQUIRED");
      await tx.$queryRaw`SELECT id FROM floor_units WHERE id = ${c.unitId}::uuid FOR SHARE`;
      const unit = await tx.floorUnit.findUnique({ where: { id: c.unitId }, include: { document: true } });
      if (!unit || unit.document.source !== "mock" || unit.document.company !== lot.company || ["SPLIT", "MERGED", "SHIPPED"].includes(unit.state)) throw conflict("INVALID_UNIT");
      allocation = await tx.powderAllocation.findUnique({ where: { lotId_unitId: { lotId: lot.id, unitId: c.unitId } } });
      if (!allocation && c.action !== "reserve") throw conflict("QUANTITY_EXCEEDED");
    }
    // LOCAL-16: material leaves an original package only after the opening was recorded.
    if (c.action === "issue" && !lot.openedAt) throw conflict("PACKAGE_NOT_OPENED");
    let reserved = allocation?.reservedGrams ?? 0, issued = allocation?.issuedGrams ?? 0;
    switch (c.action) {
      case "reserve": a -= c.grams; r += c.grams; reserved += c.grams; break;
      case "unreserve": r -= c.grams; reserved -= c.grams; a += c.grams; break;
      case "issue": r -= c.grams; reserved -= c.grams; issued += c.grams; break;
      case "consume": issued -= c.grams; break;
      case "return": issued -= c.grams; h += c.grams; break;
      case "hold": a -= c.grams; h += c.grams; break;
      case "release": h -= c.grams; a += c.grams; break;
      case "scrap": h -= c.grams; break;
    }
    if (Math.min(a, r, h, reserved, issued) < 0 || Math.max(a, r, h, reserved, issued) > 1_000_000_000) throw conflict("QUANTITY_EXCEEDED");
    await tx.powderLot.update({ where: { id: lot.id }, data: { availableGrams: a, reservedGrams: r, heldGrams: h } });
    if (c.unitId && ["reserve", "unreserve", "issue", "consume", "return"].includes(c.action)) {
      await tx.powderAllocation.upsert({ where: { lotId_unitId: { lotId: lot.id, unitId: c.unitId } },
        create: { lotId: lot.id, unitId: c.unitId, reservedGrams: reserved, issuedGrams: issued },
        update: { reservedGrams: reserved, issuedGrams: issued } });
    }
    const m = await tx.powderMovement.create({ data: { requestId: c.requestId, payloadHash, lotId: lot.id, actorId: actor.id, action: c.action, grams: c.grams, reason, unitId: c.unitId ?? null } });
    await audit(tx, { actorId: actor.id, entity: "powder_lots", entityId: lot.id, action: c.action, before: { a: lot.availableGrams, r: lot.reservedGrams, h: lot.heldGrams }, after: { a, r, h, unitId: c.unitId ?? null } });
    return m;
  });
}

export async function requestAdjustment(actor: Actor, lotId: string, countedGrams: number, why: string) {
  authorize(actor, "stock", "update");
  const reason = text(why);
  if (!Number.isSafeInteger(countedGrams) || countedGrams < 0 || countedGrams > 1_000_000_000) throw badRequest("INVALID_INPUT");
  return db.$transaction(async (tx) => {
    const lot = await lotLock(tx, lotId);
    const expectedGrams = lot.availableGrams + lot.reservedGrams + lot.heldGrams;
    const req = await tx.powderAdjustment.create({ data: { lotId, requestedBy: actor.id, expectedGrams, countedGrams, reason } });
    await audit(tx, { actorId: actor.id, entity: "powder_adjustments", entityId: req.id, action: "request" });
    return req;
  });
}
export async function decideAdjustment(actor: Actor, id: string, approve: boolean, why: string) {
  authorize(actor, "quality", "approve");
  if (!uuid(id)) throw badRequest("NOT_FOUND");
  const reason = text(why);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM powder_adjustments WHERE id = ${id}::uuid FOR UPDATE`;
    const req = await tx.powderAdjustment.findUnique({ where: { id } });
    if (!req || req.status !== "PENDING") throw conflict("NOT_PENDING");
    if (req.requestedBy === actor.id) throw forbidden();
    // LOCAL-07: the lot's company is checked for both outcomes; a reject is a decision too.
    const lot = await lotLock(tx, req.lotId);
    if (approve) {
      const total = lot.availableGrams + lot.reservedGrams + lot.heldGrams;
      if (total !== req.expectedGrams) throw conflict("STALE_VERSION");
      const delta = req.countedGrams - total;
      if (lot.availableGrams + delta < 0) throw conflict("QUANTITY_EXCEEDED");
      await tx.powderLot.update({ where: { id: lot.id }, data: { availableGrams: { increment: delta } } });
      if (delta) await tx.powderMovement.create({ data: { requestId: "adjust:" + id, payloadHash: hash({ id, delta }), lotId: lot.id, actorId: actor.id, action: delta > 0 ? "adjust_add" : "adjust_remove", grams: Math.abs(delta), reason } });
    }
    await tx.powderAdjustment.update({ where: { id }, data: { status: approve ? "APPROVED" : "REJECTED", approvedBy: actor.id } });
    await audit(tx, { actorId: actor.id, entity: "powder_adjustments", entityId: id, action: approve ? "approve" : "reject", after: { reason } });
  });
}

/** LOCAL-16: record that the original package of a lot was opened. Idempotent per request; a second opening is refused. */
export async function openPackage(actor: Actor, input: { requestId: string; lotId: string; reason: string }) {
  authorize(actor, "stock", "update");
  if (!uuid(input.requestId)) throw badRequest("INVALID_INPUT");
  const reason = text(input.reason);
  const payloadHash = hash({ actor: actor.id, ...input, reason, action: "open" });
  return db.$transaction(async (tx) => {
    await lock(tx, "movement:" + input.requestId);
    const existing = await tx.powderMovement.findUnique({ where: { requestId: input.requestId } });
    if (existing) {
      if (existing.actorId !== actor.id || existing.payloadHash !== payloadHash) throw conflict("REQUEST_CONFLICT");
      return existing;
    }
    const lot = await lotLock(tx, input.lotId);
    if (lot.openedAt) throw conflict("PACKAGE_ALREADY_OPENED");
    if (lot.availableGrams + lot.reservedGrams + lot.heldGrams === 0) throw conflict("QUANTITY_EXCEEDED");
    await tx.powderLot.update({ where: { id: lot.id }, data: { openedAt: new Date(), openedBy: actor.id } });
    const m = await tx.powderMovement.create({ data: { requestId: input.requestId, payloadHash, lotId: lot.id, actorId: actor.id, action: "open", grams: lot.availableGrams + lot.reservedGrams + lot.heldGrams, reason } }); // what the package held when opened
    await audit(tx, { actorId: actor.id, entity: "powder_lots", entityId: lot.id, action: "open", after: { reason } });
    return m;
  });
}

/**
 * LOCAL-16: move available powder of one lot to another location. A sealed package moves whole; part of a package
 * moves only after opening. Both sides are locked in a fixed order and recorded as one transfer.
 */
export async function transferPowder(actor: Actor, input: { requestId: string; lotId: string; grams: number; toLocation: string; reason: string }) {
  authorize(actor, "stock", "update");
  const toLocation = input.toLocation.trim().toUpperCase();
  if (!uuid(input.requestId) || !grams(input.grams) || !/^[A-Z0-9-]{2,30}$/.test(toLocation)) throw badRequest("INVALID_INPUT");
  const reason = text(input.reason);
  const payloadHash = hash({ actor: actor.id, ...input, toLocation, reason, action: "transfer" });
  return db.$transaction(async (tx) => {
    await lock(tx, "movement:" + input.requestId);
    const existing = await tx.powderMovement.findUnique({ where: { requestId: input.requestId } });
    if (existing) {
      if (existing.actorId !== actor.id || existing.payloadHash !== payloadHash) throw conflict("REQUEST_CONFLICT");
      return { transferId: existing.transferId };
    }
    const src0 = await tx.powderLot.findUnique({ where: { id: uuid(input.lotId) ? input.lotId : "00000000-0000-0000-0000-000000000000" } });
    if (!src0) throw badRequest("NOT_FOUND");
    demo(src0);
    if (src0.location === toLocation) throw badRequest("SAME_LOCATION");
    const key = { source: src0.source, company: src0.company, site: src0.site, sku: src0.sku, lot: src0.lot, location: toLocation };
    await lock(tx, "lot:" + JSON.stringify(key));
    const dest0 = await tx.powderLot.upsert({ where: { source_company_site_sku_lot_location: key }, update: {},
      create: { ...key, ral: src0.ral, finish: src0.finish } });
    // Fixed lock order across both lots, so two opposite transfers cannot deadlock.
    const [first, second] = [src0.id, dest0.id].sort();
    await lotLock(tx, first!); await lotLock(tx, second!);
    const src = await tx.powderLot.findUniqueOrThrow({ where: { id: src0.id } });
    const dest = await tx.powderLot.findUniqueOrThrow({ where: { id: dest0.id } });
    if (dest.ral !== src.ral || dest.finish !== src.finish) throw conflict("LOT_MISMATCH");
    if (input.grams > src.availableGrams) throw conflict("QUANTITY_EXCEEDED");
    const whole = input.grams === src.availableGrams && src.reservedGrams === 0 && src.heldGrams === 0;
    if (!src.openedAt && !whole) throw conflict("PACKAGE_NOT_OPENED");
    const transferId = randomUUID();
    await tx.powderLot.update({ where: { id: src.id }, data: { availableGrams: { decrement: input.grams } } });
    await tx.powderLot.update({ where: { id: dest.id }, data: { availableGrams: { increment: input.grams },
      ...(src.openedAt && !dest.openedAt ? { openedAt: src.openedAt, openedBy: src.openedBy } : {}) } });
    await tx.powderMovement.create({ data: { requestId: input.requestId, payloadHash, lotId: src.id, actorId: actor.id, action: "transfer_out", grams: input.grams, reason, transferId } });
    await tx.powderMovement.create({ data: { requestId: input.requestId + ":in", payloadHash, lotId: dest.id, actorId: actor.id, action: "transfer_in", grams: input.grams, reason, transferId } });
    await audit(tx, { actorId: actor.id, entity: "powder_lots", entityId: src.id, action: "transfer", after: { to: dest.id, toLocation, grams: input.grams, transferId } });
    return { transferId };
  });
}

/**
 * LOCAL-16: trace of one supplier lot across locations. Source documents, physical receipt and local balance stay
 * separate figures; `unexplained` must be 0, anything else is a gap to investigate (count correction with approval).
 */
export async function lotTrace(actor: Actor, lotId: string) {
  authorize(actor, "stock", "read");
  if (!uuid(lotId)) throw badRequest("NOT_FOUND");
  const one = await db.powderLot.findUnique({ where: { id: lotId } });
  if (!one) throw badRequest("NOT_FOUND");
  demo(one);
  const lots = await db.powderLot.findMany({ where: { source: one.source, company: one.company, site: one.site, sku: one.sku, lot: one.lot }, orderBy: { location: "asc" } });
  const ids = lots.map((l) => l.id);
  const [receipts, movements, allocations] = await Promise.all([
    db.powderReceipt.findMany({ where: { source: one.source, company: one.company, site: one.site, sku: one.sku, lot: one.lot } }),
    db.powderMovement.findMany({ where: { lotId: { in: ids } }, orderBy: { createdAt: "asc" } }),
    db.powderAllocation.findMany({ where: { lotId: { in: ids } } }),
  ]);
  const sum = (action: string) => movements.filter((m) => m.action === action).reduce((n, m) => n + m.grams, 0);
  const recorded = receipts.filter((r) => r.status === "RECORDED");
  const documentedGrams = recorded.reduce((n, r) => n + r.expectedGrams, 0);
  const receivedGrams = sum("receive");
  const issuedOutstanding = allocations.reduce((n, a) => n + a.issuedGrams, 0);
  const onHand = lots.reduce((n, l) => n + l.availableGrams + l.reservedGrams + l.heldGrams, 0);
  const expected = receivedGrams - sum("consume") - sum("scrap") + sum("adjust_add") - sum("adjust_remove");
  const loc = new Map(lots.map((l) => [l.id, l.location]));
  const running = new Map<string, number>();
  const DELTA: Record<string, number> = { receive: 1, transfer_in: 1, transfer_out: -1, consume: 0, scrap: -1, adjust_add: 1, adjust_remove: -1 };
  return {
    lot: { sku: one.sku, lot: one.lot, ral: one.ral, finish: one.finish },
    locations: lots.map((l) => ({ id: l.id, location: l.location, opened: !!l.openedAt, available: l.availableGrams, reserved: l.reservedGrams, held: l.heldGrams })),
    documentedGrams, receivedGrams, varianceGrams: receivedGrams - documentedGrams,
    pendingDocuments: receipts.filter((r) => r.status !== "RECORDED").map((r) => ({ documentNo: r.documentNo, status: r.status, expectedGrams: r.expectedGrams })),
    onHand, issuedOutstanding, consumed: sum("consume"), scrapped: sum("scrap"),
    unexplained: expected - onHand - issuedOutstanding,
    timeline: movements.map((m) => {
      const location = loc.get(m.lotId)!;
      // Local shelf balance per location: reserve/issue/hold move grams between buckets, not off the shelf, except issue.
      const d = m.action === "issue" ? -1 : m.action === "return" ? 1 : DELTA[m.action] ?? 0;
      running.set(location, (running.get(location) ?? 0) + d * m.grams);
      return { at: m.createdAt, location, action: m.action, grams: m.grams, reason: m.reason, transferId: m.transferId, shelf: running.get(location)! };
    }),
  };
}
