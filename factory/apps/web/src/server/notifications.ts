import "server-only";
import type { Actor } from "@yc/domain";
import { db } from "./db";
import { badRequest } from "./errors";

/** In-app inbox: the actor's own notifications only (in_app and escalation channels; outbox is never shown). */
export async function myNotifications(actor: Actor, take = 50) {
  return db.notification.findMany({ where: { userId: actor.id, channel: { in: ["in_app", "escalation"] } }, orderBy: { dueAt: "desc" }, take });
}
export async function unreadCount(actor: Actor) {
  return db.notification.count({ where: { userId: actor.id, channel: { in: ["in_app", "escalation"] }, acknowledgedAt: null } });
}
export async function acknowledge(actor: Actor, id: string | "all", now = new Date()) {
  const where = { userId: actor.id, acknowledgedAt: null, ...(id === "all" ? {} : { id }) };
  const r = await db.notification.updateMany({ where, data: { acknowledgedAt: now } });
  if (id !== "all" && r.count === 0) throw badRequest("NOT_FOUND");
}
