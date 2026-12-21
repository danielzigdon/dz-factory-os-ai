import "server-only";
import { canTransition, grantFor, redactSensitive, type Actor } from "@yc/domain";
import type { Prisma } from "@yc/db";
import { audit } from "./audit";
import { authorize } from "./actor";
import { db } from "./db";
import { badRequest, conflict, forbidden } from "./errors";
import { notifyManagers } from "./lockout";

const OPEN = ["NEW", "TRIAGE", "ASSIGNED", "CONTACTED"];

/** Row-level filter that matches the actor's lead scope (own / team / all). */
export function leadScopeWhere(actor: Actor): Prisma.LeadWhereInput {
  const scope = grantFor(actor.role, "leads", "read");
  if (!scope || !actor.active) throw forbidden();
  if (scope === "all") return {};
  const mine: Prisma.LeadWhereInput[] = [{ originalOwnerId: actor.id }, { actingOwnerId: actor.id }];
  if (scope === "team" && actor.teamId) {
    mine.push({ originalOwner: { teamId: actor.teamId } }, { actingOwner: { teamId: actor.teamId } });
  }
  return { OR: mine };
}

export type LeadFilter = "open" | "unassigned" | "mine" | "review" | "all";

export async function listLeads(actor: Actor, filter: LeadFilter = "open", q?: string) {
  const where: Prisma.LeadWhereInput = { AND: [leadScopeWhere(actor), { status: { not: "MERGED" } }] };
  const and = where.AND as Prisma.LeadWhereInput[];
  if (filter === "open") and.push({ status: { in: OPEN } });
  if (filter === "unassigned") and.push({ status: { in: OPEN }, originalOwnerId: null, actingOwnerId: null });
  if (filter === "mine") and.push({ OR: [{ originalOwnerId: actor.id }, { actingOwnerId: actor.id }] });
  if (filter === "review") and.push({ status: { in: OPEN }, OR: [{ needsLinkReview: true }, { duplicates: { some: { resolution: "pending" } } }] });
  if (q?.trim()) {
    const t = q.trim();
    and.push({ OR: [{ contactName: { contains: t, mode: "insensitive" } }, { companyName: { contains: t, mode: "insensitive" } }, { phoneNormalized: { contains: t.replace(/\D/g, "") || t } }, { emailNormalized: { contains: t.toLowerCase() } }] });
  }
  const rows = await db.lead.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { originalOwner: { select: { id: true, name: true } }, actingOwner: { select: { id: true, name: true } }, _count: { select: { duplicates: { where: { resolution: "pending" } } } } },
  });
  return redactSensitive(rows, actor.role);
}

async function loadLeadFor(actor: Actor, leadId: string, resource: "read" | "update" | "assign" | "merge" | "link") {
  const lead = await db.lead.findUnique({ where: { id: leadId }, include: { originalOwner: true, actingOwner: true } });
  if (!lead) throw badRequest("NOT_FOUND");
  authorize(actor, "leads", resource, {
    ownerId: lead.originalOwnerId,
    actingOwnerId: lead.actingOwnerId,
    teamId: lead.actingOwner?.teamId ?? lead.originalOwner?.teamId ?? null,
  });
  return lead;
}

/** Checks the actor's right on one lead (own / team / all) and returns it. Used by lead attachments. */
export const authorizeLead = loadLeadFor;

export async function getLead(actor: Actor, leadId: string) {
  await loadLeadFor(actor, leadId, "read");
  const lead = await db.lead.findUniqueOrThrow({
    where: { id: leadId },
    include: {
      originalOwner: { select: { id: true, name: true } },
      actingOwner: { select: { id: true, name: true } },
      customer: true,
      duplicates: { where: { resolution: "pending" } },
      tasks: { orderBy: { createdAt: "desc" } },
      interactions: { orderBy: { at: "desc" } },
      opportunity: { select: { id: true, stage: true } },
    },
  });
  // LOCAL-09: ownership history (absence and SLA transfers) and who holds or closed each task, by name.
  const transfers = await db.ownershipTransfer.findMany({ where: { leadId }, orderBy: { transferredAt: "desc" }, take: 50 });
  const ids = [...new Set([...transfers.flatMap((t) => [t.originalOwnerId, t.actingOwnerId]),
    ...lead.tasks.flatMap((t) => [t.assignedToId, t.completedById])].filter((x): x is string => !!x))];
  const names = new Map((await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const name = (id: string | null) => (id ? names.get(id) ?? null : null);
  return redactSensitive({
    ...lead,
    tasks: lead.tasks.map((t) => ({ ...t, assignedToName: name(t.assignedToId), completedByName: name(t.completedById) })),
    ownershipHistory: transfers.map((t) => ({ id: t.id, reason: t.reason, transferredAt: t.transferredAt, returnedAt: t.returnedAt,
      from: name(t.originalOwnerId), to: name(t.actingOwnerId) })),
  }, actor.role);
}

/** AC1.7: assignment sets the original owner and status ASSIGNED, with one audit row. */
export async function assignLead(actor: Actor, leadId: string, ownerId: string) {
  const lead = await loadLeadFor(actor, leadId, "assign");
  if (!canTransition(lead.status, "ASSIGNED")) throw conflict("INVALID_TRANSITION");
  const owner = await db.user.findUnique({ where: { id: ownerId } });
  if (!owner || !owner.active || !grantFor(owner.role, "leads", "update")) throw badRequest("INVALID_OWNER");
  if (grantFor(actor.role, "leads", "assign") === "team" && owner.teamId !== actor.teamId) throw forbidden();
  return db.$transaction(async (tx) => {
    const updated = await tx.lead.update({ where: { id: leadId }, data: { originalOwnerId: ownerId, actingOwnerId: null, status: "ASSIGNED" } });
    await audit(tx, { actorId: actor.id, entity: "leads", entityId: leadId, action: "assign", before: { ownerId: lead.originalOwnerId, status: lead.status }, after: { ownerId, status: "ASSIGNED" } });
    return updated;
  });
}

/** A-01: link a lead to a customer after a person confirms it. */
export async function linkCustomer(actor: Actor, leadId: string, customerId: string) {
  const lead = await loadLeadFor(actor, leadId, "link");
  const customer = await db.customer.findUnique({ where: { id: customerId } });
  if (!customer || customer.mergedIntoId) throw badRequest("INVALID_CUSTOMER");
  return db.$transaction(async (tx) => {
    await tx.lead.update({ where: { id: leadId }, data: { customerId, needsLinkReview: false, customerMatch: "exact" } });
    await tx.leadDuplicate.updateMany({ where: { leadId, candidateCustomerId: customerId, resolution: "pending" }, data: { resolution: "linked", resolvedBy: actor.id, resolvedAt: new Date() } });
    await audit(tx, { actorId: actor.id, entity: "leads", entityId: leadId, action: "link_customer", before: { customerId: lead.customerId }, after: { customerId } });
  });
}

export async function dismissDuplicate(actor: Actor, duplicateId: string) {
  const d = await db.leadDuplicate.findUnique({ where: { id: duplicateId } });
  if (!d) throw badRequest("NOT_FOUND");
  await loadLeadFor(actor, d.leadId, "update");
  await db.$transaction(async (tx) => {
    await tx.leadDuplicate.update({ where: { id: duplicateId }, data: { resolution: "dismissed", resolvedBy: actor.id, resolvedAt: new Date() } });
    await audit(tx, { actorId: actor.id, entity: "lead_duplicates", entityId: duplicateId, action: "dismiss" });
  });
}

/** TC-DUP-07: record the manual customer search that QUALIFIED requires when no customer is linked. */
export async function logCustomerSearch(actor: Actor, leadId: string, query: string) {
  await loadLeadFor(actor, leadId, "update");
  await db.$transaction(async (tx) => {
    await tx.lead.update({ where: { id: leadId }, data: { customerSearchAt: new Date() } });
    await audit(tx, { actorId: actor.id, entity: "leads", entityId: leadId, action: "customer_search", after: { query } });
  });
  return db.customer.findMany({
    where: { mergedIntoId: null, OR: [{ legalName: { contains: query, mode: "insensitive" } }, { businessId: query.replace(/\D/g, "") || undefined }] },
    take: 20,
  });
}

export async function changeStatus(actor: Actor, leadId: string, to: "CONTACTED" | "DISQUALIFIED") {
  const lead = await loadLeadFor(actor, leadId, "update");
  if (!canTransition(lead.status, to)) throw conflict("INVALID_TRANSITION");
  await db.$transaction(async (tx) => {
    await tx.lead.update({ where: { id: leadId }, data: { status: to, ...(to === "CONTACTED" ? { lastContactAt: new Date() } : {}) } });
    await audit(tx, { actorId: actor.id, entity: "leads", entityId: leadId, action: "status", before: { status: lead.status }, after: { status: to } });
  });
}

/** TC-DUP-07: QUALIFIED needs a linked customer, or a logged manual search; then an internal customer is created. */
export async function qualifyLead(actor: Actor, leadId: string) {
  const lead = await loadLeadFor(actor, leadId, "update");
  if (!canTransition(lead.status, "QUALIFIED")) throw conflict("INVALID_TRANSITION");
  if (!lead.customerId && !lead.customerSearchAt) throw conflict("CUSTOMER_SEARCH_REQUIRED");
  return db.$transaction(async (tx) => {
    let customerId = lead.customerId;
    if (!customerId) {
      const c = await tx.customer.create({
        data: { legalName: lead.companyName || lead.contactName, businessId: lead.businessId, businessIdRaw: lead.businessIdRaw, phoneNormalized: lead.phoneNormalized, emailNormalized: lead.emailNormalized },
      });
      customerId = c.id;
      await audit(tx, { actorId: actor.id, entity: "customers", entityId: c.id, action: "create_internal", after: { fromLead: leadId } });
    }
    await tx.lead.update({ where: { id: leadId }, data: { status: "QUALIFIED", customerId } });
    // A-05: QUALIFIED creates the opportunity (lead_id UNIQUE). Owner = the lead's permanent owner (A-09, TC-DEL-11).
    await tx.opportunity.create({ data: { leadId, customerId, source: lead.source, ownerId: lead.originalOwnerId ?? actor.id, stage: "QUOTED" } });
    await audit(tx, { actorId: actor.id, entity: "leads", entityId: leadId, action: "status", before: { status: lead.status }, after: { status: "QUALIFIED", customerId } });
    return { customerId };
  });
}

/** A-01 merge: `sourceId` folds into `targetId` in one transaction; the source is kept as MERGED. */
export async function mergeLeads(actor: Actor, sourceId: string, targetId: string) {
  if (sourceId === targetId) throw badRequest("SAME_LEAD");
  authorize(actor, "leads", "merge");
  const [a, b] = await Promise.all([
    db.lead.findUnique({ where: { id: sourceId }, include: { customer: true } }),
    db.lead.findUnique({ where: { id: targetId }, include: { customer: true } }),
  ]);
  if (!a || !b) throw badRequest("NOT_FOUND");
  if (a.status === "MERGED" || b.status === "MERGED") throw conflict("ALREADY_MERGED");
  const [oa, ob] = await Promise.all([db.opportunity.findUnique({ where: { leadId: sourceId } }), db.opportunity.findUnique({ where: { leadId: targetId } })]);
  if (oa && ob) throw conflict("BOTH_HAVE_OPPORTUNITIES");
  // TC-DUP-09: never merge across two different Priority customers.
  const pa = a.customer?.priorityCustomerId;
  const pb = b.customer?.priorityCustomerId;
  if (pa && pb && pa !== pb) {
    await notifyManagers(`merge-block:${sourceId}:${targetId}`, "ניסיון מיזוג נחסם: שני לקוחות Priority שונים");
    await audit(db, { actorId: actor.id, entity: "leads", entityId: sourceId, action: "merge_blocked", after: { targetId } });
    throw conflict("DIFFERENT_PRIORITY_CUSTOMERS");
  }
  return db.$transaction(async (tx) => {
    const moved = {
      tasks: (await tx.activityTask.updateMany({ where: { leadId: sourceId }, data: { leadId: targetId } })).count,
      interactions: (await tx.interaction.updateMany({ where: { leadId: sourceId }, data: { leadId: targetId } })).count,
      attachments: (await tx.attachment.updateMany({ where: { entity: "lead", entityId: sourceId }, data: { entityId: targetId } })).count,
      opportunity: oa ? (await tx.opportunity.update({ where: { id: oa.id }, data: { leadId: targetId } }), 1) : 0, // its quotes follow (TC-DUP-08)
    };
    await tx.lead.update({ where: { id: sourceId }, data: { status: "MERGED", mergedIntoId: targetId } });
    if (!b.customerId && a.customerId) await tx.lead.update({ where: { id: targetId }, data: { customerId: a.customerId } });
    await tx.leadDuplicate.updateMany({
      where: { OR: [{ leadId: sourceId, candidateLeadId: targetId }, { leadId: targetId, candidateLeadId: sourceId }], resolution: "pending" },
      data: { resolution: "merged", resolvedBy: actor.id, resolvedAt: new Date() },
    });
    await audit(tx, { actorId: actor.id, entity: "leads", entityId: targetId, action: "merge", after: { sourceId, targetId, moved } });
    return moved;
  });
}

export async function addInteraction(actor: Actor, leadId: string, summary: string, channel = "phone") {
  const lead = await loadLeadFor(actor, leadId, "update");
  authorize(actor, "interactions", "create", { ownerId: lead.originalOwnerId, actingOwnerId: lead.actingOwnerId });
  if (!summary.trim()) throw badRequest("EMPTY");
  const now = new Date();
  // A-09: "handled" = assigned + a task or a logged call by the person actually responsible.
  const isResponsible = lead.actingOwnerId ? lead.actingOwnerId === actor.id : lead.originalOwnerId === actor.id;
  await db.$transaction(async (tx) => {
    await tx.interaction.create({ data: { leadId, customerId: lead.customerId, channel, direction: "out", summary: summary.trim(), actorId: actor.id, at: now } });
    await tx.lead.update({ where: { id: leadId }, data: { lastContactAt: now, ...(isResponsible && !lead.handledAt ? { handledAt: now } : {}) } });
    await audit(tx, { actorId: actor.id, entity: "interactions", entityId: leadId, action: "create", after: { channel } });
  });
}

export async function assignableUsers(actor: Actor) {
  const scope = grantFor(actor.role, "leads", "assign");
  if (!scope) return [];
  const users = await db.user.findMany({ where: { active: true, ...(scope === "team" ? { teamId: actor.teamId ?? "__none__" } : {}) }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } });
  return users.filter((u) => grantFor(u.role, "leads", "update"));
}
