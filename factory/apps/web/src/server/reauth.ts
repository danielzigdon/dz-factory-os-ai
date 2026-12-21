import "server-only";
import { createHmac } from "node:crypto";
import { createOTP } from "@better-auth/utils/otp";
import { symmetricDecrypt } from "better-auth/crypto";
import { audit } from "./audit";
import { auth } from "./auth";
import type { SessionActor } from "./actor";
import { db } from "./db";
import { forbidden, tooMany, unauthorized } from "./errors";
import { Prisma } from "@yc/db";

type SensitiveAction = "user.invite" | "user.deactivate" | "user.role" | "settings.update" | "approval.decide" | "cost.decide";

/**
 * A-02: a session alone cannot authorize a sensitive action. Verify the current
 * user's enrolled TOTP again. Consume the code atomically across instances.
 * Never store the code or include it in the audit event.
 */
export async function requireReauthentication(actor: SessionActor, code: string, action: SensitiveAction) {
  const now = new Date();
  const session = await db.session.findFirst({
    where: { id: actor.sessionId, userId: actor.id, expiresAt: { gt: now } },
    select: { id: true, user: { select: { active: true, twoFactorEnabled: true, role: true } } },
  });
  if (!session?.user.active || session.user.role !== actor.role) throw unauthorized();
  if (!session.user.twoFactorEnabled) throw forbidden("REAUTH_REQUIRED");
  // Only failed codes count (5 per 5 minutes), so an admin can confirm several actions in a row. Count, verify
  // and record run under one per-user lock, so parallel guesses cannot all pass the count first.
  const limitKey = "reauth:" + actor.id;
  const factor = await db.twoFactor.findFirst({ where: { userId: actor.id, verified: true } });
  if (!factor) throw forbidden("REAUTH_REQUIRED");
  const key = process.env.BETTER_AUTH_SECRET;
  if (!key) throw forbidden("REAUTH_REQUIRED");
  const ctx = await auth.$context;
  const secret = await symmetricDecrypt({ key: ctx.secretConfig, data: factor.secret });
  const run = () => db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${limitKey}, 0))`;
    const failures = await tx.rateLimitHit.count({ where: { key: limitKey, at: { gte: new Date(now.getTime() - 5 * 60_000) } } });
    if (failures >= 5) throw tooMany("TOO_MANY_ATTEMPTS");
    const valid = /^\d{6}$/.test(code) && await createOTP(secret, { digits: 6 }).verify(code);
    const fingerprint = valid ? createHmac("sha256", key).update(actor.id + ":" + code).digest("hex") : "";
    // Replay check inside the same transaction: the per-user lock already serializes this user's confirmations,
    // and a nested transaction would hold a second pooled connection per waiter (P2028 under parallel load).
    const usedKey = "reauth-used:" + fingerprint;
    const ok = valid && (await tx.rateLimitHit.count({ where: { key: usedKey, at: { gte: new Date(now.getTime() - 90_000) } } })) === 0;
    if (ok) await tx.rateLimitHit.create({ data: { key: usedKey, at: now } });
    if (!ok) await tx.rateLimitHit.create({ data: { key: limitKey, at: now } });
    await audit(tx, { actorId: actor.id, entity: "auth", entityId: actor.id,
      action: ok ? "reauth_verified" : "reauth_failed", after: { action } });
    return ok;
  }, { maxWait: 10_000, timeout: 10_000 });
  let unused: boolean;
  try {
    unused = await run();
  } catch (e) {
    // Contention (no connection or lock in time) is a refusal to retry later, never a server error.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2028") throw tooMany("REAUTH_BUSY");
    throw e;
  }
  if (!unused) throw forbidden("REAUTH_REQUIRED");
}
