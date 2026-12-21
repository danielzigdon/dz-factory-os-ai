import "server-only";
import { createHash, randomUUID } from "node:crypto";
import {
  calcQuote, canMoveOpportunity, canMoveQuote, canRevise, grantFor, LOST_REASONS, redactSensitive, SYNTHETIC_PRICE_TABLE,
  type Actor, type LineInput, type QuoteOptions,
} from "@yc/domain";
import type { Prisma } from "@yc/db";
import { audit } from "./audit";
import { authorize } from "./actor";
import { db } from "./db";
import { badRequest, conflict, forbidden } from "./errors";
import { notifyManagers } from "./lockout";

type Tx = Prisma.TransactionClient;

// Serialize edits and decisions on the same quote. The caller's view must still be current.
async function lockQuote(tx: Tx, expected: { id: string; status: string; currentVersionId: string | null }) {
  await tx.$queryRaw`SELECT id FROM quotes WHERE id = ${expected.id}::uuid FOR UPDATE`;
  const current = await tx.quote.findUnique({ where: { id: expected.id } });
  if (!current || current.status !== expected.status || current.currentVersionId !== expected.currentVersionId) {
    throw conflict("STALE_VERSION");
  }
}

/** LOCAL-11: what the caller's screen showed. A decision made from an older view is refused, never applied to newer data. */
export type QuoteView = { versionId?: string | null; status?: string };
function assertView(q: { status: string; currentVersionId: string | null }, view?: QuoteView) {
  if (!view) return;
  if (view.versionId !== undefined && view.versionId !== q.currentVersionId) throw conflict("STALE_VERSION");
  if (view.status !== undefined && view.status !== q.status) throw conflict("STALE_VERSION");
}
const isExpired = (q: { validUntil: Date | null }, now: Date) => !!q.validUntil && q.validUntil.getTime() < now.getTime();


async function loadOpportunity(actor: Actor, id: string, action: "read" | "create" | "update") {
  const opp = await db.opportunity.findUnique({ where: { id }, include: { lead: { include: { originalOwner: true, actingOwner: true } } } });
  if (!opp) throw badRequest("NOT_FOUND");
  authorize(actor, "quotes", action, {
    ownerId: opp.ownerId, actingOwnerId: opp.lead.actingOwnerId, teamId: opp.lead.actingOwner?.teamId ?? opp.lead.originalOwner?.teamId ?? null,
  });
  return opp;
}
async function loadQuote(actor: Actor, id: string, action: "read" | "create" | "update") {
  const q = await db.quote.findUnique({ where: { id } });
  if (!q) throw badRequest("NOT_FOUND");
  // Priority-imported quotes (A-06) have no opportunity and are read-only in the web app.
  if (!q.opportunityId) throw conflict("READ_ONLY_PRIORITY_QUOTE");
  const opp = await loadOpportunity(actor, q.opportunityId, action);
  return { q, opp };
}

function parseLines(lines: LineInput[], opts: QuoteOptions = {}) {
  try {
    return calcQuote(lines, SYNTHETIC_PRICE_TABLE, opts);
  } catch (e) {
    throw badRequest((e as Error).message);
  }
}

async function writeVersion(tx: Tx, quoteId: string, version: number, lines: LineInput[], actorId: string, opts: QuoteOptions = {}) {
  const calc = parseLines(lines, opts);
  const options = { urgent: !!opts.urgent, delivery: !!opts.delivery };
  const snapshot = { lines: calc.lines, options, tableVersion: calc.tableVersion, subtotal: calc.subtotal, minimumApplied: calc.minimumApplied,
    urgencyFee: calc.urgencyFee, deliveryFee: calc.deliveryFee, net: calc.net, vat: calc.vat, total: calc.total, estimatedCost: calc.estimatedCost, marginPct: calc.marginPct, needsApproval: calc.needsApproval, priceTable: "synthetic" };
  const json = JSON.stringify(snapshot);
  const v = await tx.quoteVersion.create({
    data: {
      quoteId, version, source: "internal", snapshot: JSON.parse(json), snapshotHash: createHash("sha256").update(json).digest("hex"),
      costConfidence: calc.costConfidence, createdById: actorId,
      lines: {
        create: calc.lines.map((l) => ({
          itemRef: l.itemRef, qty: l.qty, partsCount: l.qty, sqm: l.sqm, ral: l.ral ?? null, complexity: l.complexity, listPrice: l.listPrice,
          extras: l.extras ?? 0, discount: l.discountPct ?? 0, net: l.net, vatRate: SYNTHETIC_PRICE_TABLE.vatRate, estimatedCost: l.estimatedCost, costConfidence: l.costConfidence,
        })),
      },
    },
  });
  await tx.quote.update({ where: { id: quoteId }, data: { currentVersionId: v.id } });
  return { v, calc };
}

/** Live calculation for the editor; nothing is stored. Cost and margin are redacted by role like every read. */
export function previewQuote(actor: Actor, lines: LineInput[], opts: QuoteOptions = {}) {
  if (!grantFor(actor.role, "quotes", "create") && !grantFor(actor.role, "quotes", "update")) throw forbidden();
  return redactSensitive(parseLines(lines, opts), actor.role);
}

/** S05: a new internal quote (version 1, DRAFT) on an opportunity. */
export async function createQuote(actor: Actor, opportunityId: string, lines: LineInput[], validUntil: Date | null, opts: QuoteOptions = {}) {
  const opp = await loadOpportunity(actor, opportunityId, "create");
  if (opp.stage === "WON" || opp.stage === "LOST") throw conflict("OPPORTUNITY_CLOSED");
  return db.$transaction(async (tx) => {
    const q = await tx.quote.create({ data: { opportunityId, origin: "internal", status: "DRAFT", currency: "ILS", validUntil, idempotencyKey: randomUUID() } });
    await writeVersion(tx, q.id, 1, lines, actor.id, opts);
    await audit(tx, { actorId: actor.id, entity: "quotes", entityId: q.id, action: "create", after: { version: 1 } });
    return q;
  });
}

/**
 * A-03: saving changes. An unlocked DRAFT version is replaced in place; any other state (R-22: all but ORDER_LINKED)
 * gets a new version and the quote goes back to DRAFT. A locked version is never touched (DB trigger too).
 */
export async function saveQuote(actor: Actor, quoteId: string, lines: LineInput[], opts: QuoteOptions = {}, view?: QuoteView, validUntil?: Date | null) {
  const { q } = await loadQuote(actor, quoteId, "update");
  assertView(q, view);
  if (q.origin !== "internal") throw conflict("READ_ONLY_PRIORITY_QUOTE");
  if (!canRevise(q.status)) throw conflict("INVALID_TRANSITION");
  const cur = await db.quoteVersion.findUniqueOrThrow({ where: { id: q.currentVersionId! } });
  return db.$transaction(async (tx) => {
    await lockQuote(tx, q);
    // A revision may carry a new validity date; this is how an expired offer goes out again (LOCAL-11).
    if (validUntil !== undefined) await tx.quote.update({ where: { id: q.id }, data: { validUntil } });
    if (q.status === "DRAFT" && !cur.lockedAt) {
      await tx.quoteLine.deleteMany({ where: { quoteVersionId: cur.id } });
      await tx.quoteVersion.delete({ where: { id: cur.id } });
      await writeVersion(tx, q.id, cur.version, lines, actor.id, opts);
      await audit(tx, { actorId: actor.id, entity: "quotes", entityId: q.id, action: "edit_draft", after: { version: cur.version } });
      return { version: cur.version, newVersion: false };
    }
    const next = cur.version + 1;
    await writeVersion(tx, q.id, next, lines, actor.id, opts);
    await tx.quote.update({ where: { id: q.id }, data: { status: "DRAFT" } });
    await audit(tx, { actorId: actor.id, entity: "quotes", entityId: q.id, action: "new_version", before: { version: cur.version, status: q.status }, after: { version: next, status: "DRAFT" } });
    return { version: next, newVersion: true };
  });
}

async function lockAndApprove(tx: Tx, quoteId: string, versionId: string, now: Date) {
  await tx.quoteVersion.update({ where: { id: versionId }, data: { lockedAt: now } });
  await tx.quote.update({ where: { id: quoteId }, data: { status: "APPROVED_INTERNAL" } });
}

/** DRAFT → REVIEW. Within the synthetic thresholds (Q-04 default) the version is approved and locked at once. */
export async function submitQuote(actor: Actor, quoteId: string, now = new Date(), view?: QuoteView) {
  const { q } = await loadQuote(actor, quoteId, "update");
  assertView(q, view);
  if (!canMoveQuote(q.status, "REVIEW")) throw conflict("INVALID_TRANSITION");
  const v = await db.quoteVersion.findUniqueOrThrow({ where: { id: q.currentVersionId! } });
  const needs = ((v.snapshot as { needsApproval?: string[] }).needsApproval ?? []);
  return db.$transaction(async (tx) => {
    await lockQuote(tx, q);
    await tx.quote.update({ where: { id: q.id }, data: { status: "REVIEW" } });
    if (needs.length === 0) {
      await tx.approval.create({ data: { quoteVersionId: v.id, requestedById: actor.id, reason: "within_thresholds", decision: "auto", decidedAt: now } });
      await lockAndApprove(tx, q.id, v.id, now);
      await audit(tx, { actorId: actor.id, entity: "quotes", entityId: q.id, action: "auto_approve", after: { version: v.version } });
      return { status: "APPROVED_INTERNAL" as const };
    }
    await tx.approval.create({ data: { quoteVersionId: v.id, requestedById: actor.id, reason: needs.join(",") } });
    await audit(tx, { actorId: actor.id, entity: "quotes", entityId: q.id, action: "submit", after: { version: v.version, needs } });
    return { status: "REVIEW" as const, needs };
  }).then(async (r) => {
    if (r.status === "REVIEW") await notifyManagers(`approval:${v.id}`, "הצעת מחיר ממתינה לאישור");
    return r;
  });
}

/** Manager decision on a pending approval (quotes:approve + approvals:decide; never the requester's role scope). */
export async function decideApproval(actor: Actor, approvalId: string, approve: boolean, note: string | null, now = new Date()) {
  authorize(actor, "approvals", "decide");
  authorize(actor, "quotes", "approve");
  const a = await db.approval.findUnique({ where: { id: approvalId }, include: { version: { include: { quote: true } } } });
  if (!a || a.decision !== "pending") throw conflict("NOT_PENDING");
  const q = a.version.quote;
  if (q.status !== "REVIEW" || q.currentVersionId !== a.quoteVersionId) throw conflict("STALE_VERSION");
  await db.$transaction(async (tx) => {
    await lockQuote(tx, q);
    const pending = await tx.approval.findUnique({ where: { id: a.id } });
    if (pending?.decision !== "pending") throw conflict("NOT_PENDING");
    await tx.approval.update({ where: { id: a.id }, data: { decision: approve ? "approved" : "rejected", approvedById: actor.id, note, decidedAt: now } });
    if (approve) await lockAndApprove(tx, q.id, a.quoteVersionId, now);
    else await tx.quote.update({ where: { id: q.id }, data: { status: "DRAFT" } });
    await audit(tx, { actorId: actor.id, entity: "approvals", entityId: a.id, action: approve ? "approve" : "reject", after: { quoteId: q.id, note } });
  });
}

/** APPROVED_INTERNAL → SENT (recorded only; nothing is e-mailed from the synthetic environment). */
export async function markSent(actor: Actor, quoteId: string, now = new Date(), view?: QuoteView) {
  const { q } = await loadQuote(actor, quoteId, "update");
  assertView(q, view);
  if (!canMoveQuote(q.status, "SENT")) throw conflict("INVALID_TRANSITION");
  // An offer past its validity date cannot go out; the user revises it (new version) or creates a new quote.
  if (isExpired(q, now)) throw conflict("QUOTE_EXPIRED");
  await db.$transaction(async (tx) => {
    await lockQuote(tx, q);
    await tx.quote.update({ where: { id: q.id }, data: { status: "SENT" } });
    await audit(tx, { actorId: actor.id, entity: "quotes", entityId: q.id, action: "sent" });
  });
}

/**
 * Customer answer. Accepted → ACCEPTED_CUSTOMER → SYNC_PENDING with one sync job keyed by idempotency_key (AC3.6),
 * and the opportunity is WON. There is no web path to SYNCED: only the integration service may set link_verified_at.
 */
export async function customerDecision(actor: Actor, quoteId: string, accepted: boolean, now = new Date(), view?: QuoteView) {
  const { q, opp } = await loadQuote(actor, quoteId, "update");
  assertView(q, view);
  if (!canMoveQuote(q.status, accepted ? "ACCEPTED_CUSTOMER" : "REJECTED")) throw conflict("INVALID_TRANSITION");
  // Acceptance after the validity date is refused even before the nightly expiry job has run.
  if (accepted && isExpired(q, now)) throw conflict("QUOTE_EXPIRED");
  await db.$transaction(async (tx) => {
    await lockQuote(tx, q);
    if (!accepted) {
      await tx.quote.update({ where: { id: q.id }, data: { status: "REJECTED" } });
      await audit(tx, { actorId: actor.id, entity: "quotes", entityId: q.id, action: "customer_rejected" });
      return;
    }
    await tx.quote.update({ where: { id: q.id }, data: { status: "SYNC_PENDING", syncState: "queued" } });
    const v = await tx.quoteVersion.findUniqueOrThrow({ where: { id: q.currentVersionId! } });
    await tx.syncJob.upsert({ where: { idempotencyKey: `${q.idempotencyKey}:v${v.version}` }, update: {}, create: { kind: "quote_push", entityId: q.id, idempotencyKey: `${q.idempotencyKey}:v${v.version}` } });
    if (canMoveOpportunity(opp.stage, "WON")) {
      await tx.opportunity.update({ where: { id: opp.id }, data: { stage: "WON", closedAt: now, expectedValue: (v.snapshot as { net: number }).net } });
    }
    await audit(tx, { actorId: actor.id, entity: "quotes", entityId: q.id, action: "customer_accepted", after: { status: "SYNC_PENDING", version: v.version } });
  });
}

/**
 * A-06: record which Priority document an accepted quote became. This is only a claim: the quote stays
 * SYNC_PENDING until the integration service reads the document and finds the same customer and amount.
 */
export async function setExternalDocument(actor: Actor, quoteId: string, docIdRaw: string) {
  const docId = docIdRaw.trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,30}$/.test(docId)) throw badRequest("INVALID_DOCUMENT_ID");
  const { q } = await loadQuote(actor, quoteId, "update");
  if (q.status !== "SYNC_PENDING") throw conflict("INVALID_TRANSITION");
  // A standalone read-only import of the same document may exist; verification supersedes it (A-06).
  const taken = await db.quote.findFirst({
    where: {
      OR: [{ priorityQuoteId: docId }, { externalDocumentId: docId }], NOT: [{ id: q.id }, { origin: "priority", opportunityId: null, orders: { none: {} } }],
      syncState: { not: { startsWith: "superseded:" } },
    },
  });
  if (taken) throw conflict("DOCUMENT_ALREADY_LINKED");
  await db.$transaction(async (tx) => {
    await lockQuote(tx, q);
    await tx.quote.update({ where: { id: q.id }, data: { externalDocumentId: docId, syncState: "link_claimed" } });
    await audit(tx, { actorId: actor.id, entity: "quotes", entityId: q.id, action: "link_claimed", before: { externalDocumentId: q.externalDocumentId }, after: { externalDocumentId: docId } });
  });
}

/** A-05 / AC3.4: stage changes; LOST needs a reason code (DB CHECK too). */
export async function setOpportunityStage(actor: Actor, oppId: string, stage: "NEGOTIATION" | "WON" | "LOST", reason?: string | null, note?: string | null, now = new Date()) {
  const opp = await loadOpportunity(actor, oppId, "update");
  if (!canMoveOpportunity(opp.stage, stage)) throw conflict("INVALID_TRANSITION");
  if (stage === "LOST" && !LOST_REASONS.includes(reason as (typeof LOST_REASONS)[number])) throw badRequest("LOST_REASON_REQUIRED");
  await db.$transaction(async (tx) => {
    await tx.opportunity.update({
      where: { id: oppId },
      data: { stage, ...(stage === "LOST" ? { lostReasonCode: reason, lostReasonNote: note ?? null } : {}), ...(stage !== "NEGOTIATION" ? { closedAt: now } : {}) },
    });
    await audit(tx, { actorId: actor.id, entity: "opportunities", entityId: oppId, action: "stage", before: { stage: opp.stage }, after: { stage, reason } });
  });
}

/** Recurring job (R-22): SENT quotes past valid_until become EXPIRED. */
export async function expireQuotes(now = new Date()) {
  const r = await db.quote.updateMany({ where: { status: "SENT", validUntil: { lt: now } }, data: { status: "EXPIRED" } });
  return { expired: r.count };
}

const OPP_INCLUDE = {
  lead: { select: { id: true, companyName: true, contactName: true, source: true } },
  quotes: { orderBy: { createdAt: "desc" as const }, include: { versions: { orderBy: { version: "desc" as const }, include: { lines: true, approvals: true } } } },
};

export async function getOpportunity(actor: Actor, oppId: string) {
  await loadOpportunity(actor, oppId, "read");
  const opp = await db.opportunity.findUniqueOrThrow({ where: { id: oppId }, include: OPP_INCLUDE });
  return redactSensitive(opp, actor.role);
}

export function oppScope(actor: Actor, scope: "own" | "team" | "all"): Prisma.OpportunityWhereInput {
  if (scope === "all") return {};
  if (scope === "own") return { ownerId: actor.id };
  const team = actor.teamId ?? "__none__";
  return { OR: [{ ownerId: actor.id }, { lead: { originalOwner: { teamId: team } } }, { lead: { actingOwner: { teamId: team } } }] };
}

export async function listOpportunities(actor: Actor) {
  const scope = grantFor(actor.role, "quotes", "read");
  if (!scope) throw forbidden();
  const where = oppScope(actor, scope);
  const rows = await db.opportunity.findMany({
    where, orderBy: { updatedAt: "desc" }, take: 200,
    include: { lead: { select: { companyName: true, contactName: true } }, quotes: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, status: true } } },
  });
  return redactSensitive(rows, actor.role);
}

export async function pendingApprovals(actor: Actor) {
  if (!grantFor(actor.role, "approvals", "decide")) return [];
  return db.approval.findMany({
    where: { decision: "pending" }, orderBy: { timestamp: "asc" },
    include: { version: { include: { quote: { include: { opportunity: { include: { lead: { select: { companyName: true, contactName: true } } } } } } } } },
  });
}

/** AC3.4: win rate by lead source over closed opportunities. */
export async function winRateBySource(actor: Actor) {
  const scope = grantFor(actor.role, "quotes", "read");
  if (!scope) return [];
  // Same record scope as the opportunity list (review AC2.6: a team-scoped deputy sees only the team's rates).
  const where: Prisma.OpportunityWhereInput = { stage: { in: ["WON", "LOST"] }, ...oppScope(actor, scope) };
  const rows = await db.opportunity.groupBy({ by: ["source", "stage"], where, _count: { _all: true } });
  const by = new Map<string, { won: number; lost: number }>();
  for (const r of rows) {
    const x = by.get(r.source) ?? { won: 0, lost: 0 };
    if (r.stage === "WON") x.won += r._count._all; else x.lost += r._count._all;
    by.set(r.source, x);
  }
  return [...by.entries()].map(([source, x]) => ({ source, ...x, rate: Math.round((x.won / (x.won + x.lost)) * 100) }));
}
