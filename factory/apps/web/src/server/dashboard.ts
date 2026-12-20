import "server-only";
import { zonedTime, type Actor } from "@yc/domain";
import { db } from "./db";
import { authorize } from "./actor";
import { leadScopeWhere } from "./leads";

const OPEN = ["NEW", "TRIAGE", "ASSIGNED", "CONTACTED"];

/** S01, CRM widgets only (A-08). All counts respect the actor's lead scope. */
export async function getDashboard(actor: Actor, now = new Date()) {
  authorize(actor, "leads", "read");
  const scope = leadScopeWhere(actor);
  const dayStart = zonedTime(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(now) + "T00:00");
  const since30 = new Date(now.getTime() - 30 * 86_400_000);
  const base = { AND: [scope, { status: { not: "MERGED" } }] };
  const [newToday, open, unassigned, review, slaOverdue, bySource, myTasks, overdueTasks] = await Promise.all([
    db.lead.count({ where: { AND: [base, { createdAt: { gte: dayStart } }] } }),
    db.lead.count({ where: { AND: [base, { status: { in: OPEN } }] } }),
    db.lead.count({ where: { AND: [base, { status: { in: OPEN }, originalOwnerId: null, actingOwnerId: null }] } }),
    db.lead.count({ where: { AND: [base, { status: { in: OPEN }, OR: [{ needsLinkReview: true }, { duplicates: { some: { resolution: "pending" } } }] }] } }),
    db.lead.count({ where: { AND: [base, { status: { in: OPEN }, handledAt: null, slaTimers: { some: {} } }] } }),
    db.lead.groupBy({ by: ["source"], where: { AND: [base, { createdAt: { gte: since30 } }] }, _count: { _all: true } }),
    db.activityTask.count({ where: { assignedToId: actor.id, completedAt: null } }),
    db.activityTask.count({ where: { assignedToId: actor.id, completedAt: null, dueAt: { lt: now } } }),
  ]);
  return {
    newToday, open, unassigned, review, slaOverdue, myTasks, overdueTasks,
    bySource: bySource.map((r) => ({ source: r.source, count: r._count._all })).sort((a, b) => b.count - a.count),
  };
}
