import "server-only";
import { db } from "./db";
import { audit } from "./audit";
import { getSetting } from "./settings";

/** A-02: 5 failures within 15 minutes lock the e-mail for 15 minutes. */
export async function isLocked(email: string, now = new Date()): Promise<boolean> {
  const max = await getSetting("auth.lock_max_failures");
  const windowMin = await getSetting("auth.lock_window_minutes");
  const lockMin = await getSetting("auth.lock_minutes");
  const since = new Date(now.getTime() - (windowMin + lockMin) * 60_000);
  const attempts = await db.loginAttempt.findMany({
    where: { emailNormalized: email, at: { gte: since } },
    orderBy: { at: "asc" },
  });
  // Walk attempts; a lock starts at the max-th failure inside a window and lasts lockMin.
  let fails: Date[] = [];
  let lockedUntil: Date | null = null;
  for (const a of attempts) {
    if (lockedUntil && a.at < lockedUntil) continue;
    if (a.success) { fails = []; continue; }
    fails = fails.filter((t) => a.at.getTime() - t.getTime() <= windowMin * 60_000);
    fails.push(a.at);
    if (fails.length >= max) { lockedUntil = new Date(a.at.getTime() + lockMin * 60_000); fails = []; }
  }
  return !!lockedUntil && now < lockedUntil;
}

/** Records an attempt; returns true when this failure caused a new lock. */
export async function recordLoginAttempt(email: string, ip: string | null, success: boolean): Promise<boolean> {
  const wasLocked = await isLocked(email);
  await db.loginAttempt.create({ data: { emailNormalized: email, ip, success } });
  return !success && !wasLocked && (await isLocked(email));
}

export async function notifyManagers(eventId: string, body: string) {
  const managers = await db.user.findMany({ where: { role: "manager", active: true }, select: { id: true } });
  if (!managers.length) return;
  await db.notification.createMany({
    data: managers.map((m) => ({ userId: m.id, eventId, channel: "in_app", body })),
    skipDuplicates: true,
  });
}

/**
 * One path for every password failure (sign-in and MFA enrolment): records the attempt and,
 * when it causes a new lock, writes the account_locked audit and notifies managers (TC-AUTH-07).
 */
export async function recordFailedLogin(email: string, ip: string | null): Promise<boolean> {
  const lockedNow = await recordLoginAttempt(email, ip, false);
  if (lockedNow) {
    await audit(db, { actorId: null, entity: "auth", entityId: email, action: "account_locked" });
    await notifyManagers(`lock:${email}:${Date.now()}`, `נעילת חשבון לאחר ניסיונות כניסה שגויים: ${email}`);
  }
  return lockedNow;
}
