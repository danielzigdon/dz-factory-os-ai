import "server-only";
import { createHmac } from "node:crypto";
import { createOTP } from "@better-auth/utils/otp";
import { symmetricDecrypt } from "better-auth/crypto";
import { audit } from "./audit";
import { auth } from "./auth";
import type { SessionActor } from "./actor";
import { db } from "./db";
import { forbidden, tooMany, unauthorized } from "./errors";
import { hitRateLimit } from "./ratelimit";

type SensitiveAction = "user.invite" | "user.deactivate" | "user.role" | "approval.decide" | "cost.decide";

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
  if (!await hitRateLimit("reauth:" + actor.id, 5, 5 * 60_000, now)) throw tooMany("TOO_MANY_ATTEMPTS");
  const factor = await db.twoFactor.findFirst({ where: { userId: actor.id, verified: true } });
  if (!factor) throw forbidden("REAUTH_REQUIRED");
  const ctx = await auth.$context;
  const secret = await symmetricDecrypt({ key: ctx.secretConfig, data: factor.secret });
  const valid = /^\d{6}$/.test(code) && await createOTP(secret, { digits: 6 }).verify(code);
  const key = process.env.BETTER_AUTH_SECRET;
  if (!key) throw forbidden("REAUTH_REQUIRED");
  const fingerprint = valid ? createHmac("sha256", key).update(actor.id + ":" + code).digest("hex") : "";
  const unused = valid && await hitRateLimit("reauth-used:" + fingerprint, 1, 90_000, now);
  await db.$transaction(async (tx) => {
    await audit(tx, { actorId: actor.id, entity: "auth", entityId: actor.id,
      action: unused ? "reauth_verified" : "reauth_failed", after: { action } });
  });
  if (!unused) throw forbidden("REAUTH_REQUIRED");
}
