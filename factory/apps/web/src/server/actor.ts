import "server-only";
import { mfaEnforced } from "./db-url";
import { allowed, requiresMfa, type Action, type Actor, type RecordScope, type Resource } from "@yc/domain";
import { auth } from "./auth";
import { db } from "./db";
import { forbidden, unauthorized } from "./errors";
import { getSetting } from "./settings";

export interface SessionActor extends Actor {
  email: string;
  name: string;
  sessionId: string;
}

/** Resolves the caller from request headers. Every server entry point calls this first. */
export async function getActor(headers: Headers, now = new Date()): Promise<SessionActor> {
  const s = await auth.api.getSession({ headers });
  if (!s) throw unauthorized();
  // Re-read the user on every request: deactivation must apply to the very next call (TC-AUTH-08).
  const user = await db.user.findUnique({ where: { id: s.user.id } });
  if (!user || !user.active) {
    await db.session.deleteMany({ where: { userId: s.user.id } });
    throw unauthorized("INACTIVE");
  }
  const maxHours = await getSetting("auth.session_max_hours");
  if (now.getTime() - new Date(s.session.createdAt).getTime() > maxHours * 3_600_000) {
    await db.session.delete({ where: { id: s.session.id } }).catch(() => undefined);
    throw unauthorized("SESSION_MAX_AGE");
  }
  if (mfaEnforced(requiresMfa(user.role), process.env) && !user.twoFactorEnabled) throw unauthorized("MFA_SETUP_REQUIRED"); // TC-AUTH-13
  return { id: user.id, role: user.role, teamId: user.teamId, active: user.active, email: user.email, name: user.name, sessionId: s.session.id };
}

export function authorize(actor: Actor, resource: Resource, action: Action, record?: RecordScope): void {
  if (!allowed(actor, resource, action, record)) throw forbidden();
}
