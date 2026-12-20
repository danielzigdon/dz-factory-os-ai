import "server-only";
import type { Actor } from "@yc/domain";
import { audit } from "./audit";
import { authorize } from "./actor";
import { db } from "./db";
import { badRequest, conflict } from "./errors";

/** A task on a lead. Counts as "handled" (A-09) when the person actually responsible creates it on an assigned lead. */
export async function createTask(actor: Actor, leadId: string, title: string, dueAt: Date | null, now = new Date()) {
  const lead = await db.lead.findUnique({ where: { id: leadId }, include: { originalOwner: true, actingOwner: true } });
  if (!lead) throw badRequest("NOT_FOUND");
  authorize(actor, "tasks", "create", { ownerId: lead.originalOwnerId, actingOwnerId: lead.actingOwnerId, teamId: lead.actingOwner?.teamId ?? lead.originalOwner?.teamId ?? null });
  if (!title.trim()) throw badRequest("EMPTY");
  const responsible = lead.actingOwnerId ?? lead.originalOwnerId;
  return db.$transaction(async (tx) => {
    const t = await tx.activityTask.create({ data: { leadId, title: title.trim(), dueAt, assignedToId: responsible ?? actor.id } });
    if (responsible === actor.id && !lead.handledAt) await tx.lead.update({ where: { id: leadId }, data: { handledAt: now } });
    await audit(tx, { actorId: actor.id, entity: "tasks", entityId: t.id, action: "create", after: { leadId } });
    return t;
  });
}

export async function completeTask(actor: Actor, taskId: string, outcome: string | null, now = new Date()) {
  const t = await db.activityTask.findUnique({ where: { id: taskId }, include: { lead: { include: { originalOwner: true, actingOwner: true } } } });
  if (!t) throw badRequest("NOT_FOUND");
  authorize(actor, "tasks", "update", { ownerId: t.assignedToId, actingOwnerId: t.lead?.actingOwnerId, teamId: t.lead?.actingOwner?.teamId ?? t.lead?.originalOwner?.teamId ?? null });
  if (t.completedAt) throw conflict("ALREADY_DONE");
  await db.$transaction(async (tx) => {
    await tx.activityTask.update({ where: { id: taskId }, data: { completedAt: now, completedById: actor.id, outcome } });
    await audit(tx, { actorId: actor.id, entity: "tasks", entityId: taskId, action: "complete" });
  });
}

/** S04 task list for the actor (own scope: assigned to me). */
export async function myTasks(actor: Actor, includeDone = false) {
  authorize(actor, "tasks", "read");
  return db.activityTask.findMany({
    where: { assignedToId: actor.id, ...(includeDone ? {} : { completedAt: null }) },
    orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    include: { lead: { select: { id: true, companyName: true, contactName: true } } },
    take: 200,
  });
}
