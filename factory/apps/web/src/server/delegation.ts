import "server-only";
import { Prisma } from "@yc/db";
import type { Actor } from "@yc/domain";
import { audit } from "./audit";
import { authorize } from "./actor";
import { db } from "./db";
import { badRequest, conflict } from "./errors";

const OPEN = ["NEW", "TRIAGE", "ASSIGNED", "CONTACTED"];

/** A-09 manual absence: the manager's open leads get acting_owner_id = deputy. Grants no permissions (TC-DEL-02). */
export async function startAbsence(actor: Actor, deputyId: string, endAt: Date | null, now = new Date()) {
  authorize(actor, "delegations", "create", { ownerId: actor.id });
  const deputy = await db.user.findUnique({ where: { id: deputyId } });
  if (!deputy || !deputy.active || deputy.role !== "deputy") throw badRequest("INVALID_DEPUTY");
  if (endAt && endAt <= now) throw badRequest("END_IN_PAST");
  if (await db.delegation.findFirst({ where: { managerId: actor.id, endedAt: null } })) throw conflict("ABSENCE_ACTIVE");
  // A partial unique index allows one active absence per manager, so a concurrent second start fails here.
  return db.$transaction(async (tx) => {
    const d = await tx.delegation.create({ data: { managerId: actor.id, deputyId, manualEnabled: true, startAt: now, endAt } });
    const leads = await tx.lead.findMany({ where: { originalOwnerId: actor.id, actingOwnerId: null, status: { in: OPEN } }, select: { id: true } });
    await tx.lead.updateMany({ where: { id: { in: leads.map((l) => l.id) } }, data: { actingOwnerId: deputyId } });
    await tx.ownershipTransfer.createMany({
      data: leads.map((l) => ({ leadId: l.id, originalOwnerId: actor.id, actingOwnerId: deputyId, transferredAt: now, reason: "manual_absence", delegationId: d.id, eventId: `absence:${d.id}:${l.id}` })),
    });
    await audit(tx, { actorId: actor.id, entity: "delegations", entityId: d.id, action: "start", after: { deputyId, endAt, leads: leads.length } });
    return { delegationId: d.id, transferred: leads.length };
  }).catch((e: unknown) => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw conflict("ABSENCE_ACTIVE");
    throw e;
  });
}

/**
 * A-09 return (Q-18 default): leads go back to the owner, the deputy's open tasks on them move to the owner,
 * completed tasks stay with completed_by = deputy. Nothing is deleted. Idempotent (TC-DEL-12).
 */
export async function endAbsence(delegationId: string, now = new Date(), actorId: string | null = null) {
  return db.$transaction(async (tx) => {
    const claimed = await tx.delegation.updateMany({ where: { id: delegationId, endedAt: null }, data: { endedAt: now } });
    if (claimed.count === 0) return { returned: 0 };
    const d = await tx.delegation.findUniqueOrThrow({ where: { id: delegationId } });
    const transfers = await tx.ownershipTransfer.findMany({ where: { delegationId, returnedAt: null } });
    const leadIds = transfers.map((t) => t.leadId);
    await tx.lead.updateMany({ where: { id: { in: leadIds }, actingOwnerId: d.deputyId }, data: { actingOwnerId: null } });
    await tx.ownershipTransfer.updateMany({ where: { delegationId, returnedAt: null }, data: { returnedAt: now } });
    const moved = await tx.activityTask.updateMany({ where: { leadId: { in: leadIds }, assignedToId: d.deputyId, completedAt: null }, data: { assignedToId: d.managerId } });
    await audit(tx, { actorId, entity: "delegations", entityId: d.id, action: "end", after: { leads: leadIds.length, tasksMoved: moved.count } });
    return { returned: leadIds.length, tasksMoved: moved.count };
  });
}

export async function endMyAbsence(actor: Actor, now = new Date()) {
  authorize(actor, "delegations", "update", { ownerId: actor.id });
  const d = await db.delegation.findFirst({ where: { managerId: actor.id, endedAt: null } });
  if (!d) throw conflict("NO_ACTIVE_ABSENCE");
  return endAbsence(d.id, now, actor.id);
}

/** Recurring job: ends absences whose end_at has passed. */
export async function runAbsenceTick(now = new Date()) {
  const due = await db.delegation.findMany({ where: { endedAt: null, endAt: { lte: now } }, select: { id: true } });
  let returned = 0;
  for (const d of due) returned += (await endAbsence(d.id, now)).returned;
  return { ended: due.length, returned };
}
