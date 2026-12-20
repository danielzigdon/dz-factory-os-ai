import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createOTP } from "@better-auth/utils/otp";
import { generateRandomString, symmetricDecrypt, symmetricEncrypt, verifyPassword } from "better-auth/crypto";
import { normalizeEmail, requiresMfa } from "@yc/domain";
import { audit } from "./audit";
import { auth } from "./auth";
import { db } from "./db";
import { badRequest, tooMany } from "./errors";
import { isLocked, recordLoginAttempt } from "./lockout";
import { hitRateLimit } from "./ratelimit";

const TICKET_MINUTES = 10;
const ISSUER = "Yuval Control";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const ident = (ticket: string) => `mfa-enrol:${sha(ticket)}`;

/**
 * A-02 / TC-AUTH-02: an MFA role never gets a session before TOTP is set up and verified.
 * Step 1 checks the password (counting failures toward the lock) and returns a short-lived ticket,
 * the otpauth URI and backup codes. Nothing here creates a session. Storage matches Better Auth's
 * twoFactor plugin, so later sign-ins use its own TOTP step.
 */
export async function startEnrolment(emailRaw: string, password: string, now = new Date()) {
  const email = normalizeEmail(emailRaw);
  if (!email) throw badRequest("INVALID_CREDENTIALS");
  if (await isLocked(email, now)) throw tooMany("ACCOUNT_LOCKED");
  const user = await db.user.findUnique({ where: { email } });
  const account = user && (await db.account.findFirst({ where: { userId: user.id, providerId: "credential" } }));
  const ok = !!account?.password && (await verifyPassword({ hash: account.password, password }));
  if (!ok) {
    await recordLoginAttempt(email, null, false);
    throw badRequest("INVALID_CREDENTIALS");
  }
  // Same answer as a wrong password: do not reveal role or enrolment state.
  if (!user || !user.active || !requiresMfa(user.role) || user.twoFactorEnabled) throw badRequest("INVALID_CREDENTIALS");

  const ctx = await auth.$context;
  const key = ctx.secretConfig;
  const secret = generateRandomString(32);
  const backupCodes = Array.from({ length: 10 }, () => {
    const c = generateRandomString(10, "a-z", "0-9", "A-Z");
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  });
  const data = {
    secret: await symmetricEncrypt({ key, data: secret }),
    backupCodes: await symmetricEncrypt({ key, data: JSON.stringify(backupCodes) }),
    verified: false,
    failedVerificationCount: 0,
    lockedUntil: null,
  };
  const ticket = randomBytes(32).toString("base64url");
  await db.$transaction(async (tx) => {
    await tx.twoFactor.deleteMany({ where: { userId: user.id } });
    await tx.twoFactor.create({ data: { ...data, userId: user.id } });
    await tx.verification.deleteMany({ where: { value: user.id, identifier: { startsWith: "mfa-enrol:" } } });
    await tx.verification.create({ data: { identifier: ident(ticket), value: user.id, expiresAt: new Date(now.getTime() + TICKET_MINUTES * 60_000) } });
    await audit(tx, { actorId: user.id, entity: "auth", entityId: user.id, action: "mfa_enrol_start" });
  });
  const totpURI = createOTP(secret, { digits: 6 }).url(ISSUER, user.email);
  return { ticket, totpURI, backupCodes };
}

/** Step 2: a correct TOTP code marks the factor verified and enables 2FA. Still no session. */
export async function completeEnrolment(ticket: string, code: string, now = new Date()) {
  const v = await db.verification.findFirst({ where: { identifier: ident(ticket) } });
  if (!v || v.expiresAt <= now) throw badRequest("INVALID_TICKET");
  if (!(await hitRateLimit(`mfa-enrol:${v.value}`, 5, 10 * 60_000, now))) throw tooMany("TOO_MANY_ATTEMPTS");
  const tf = await db.twoFactor.findFirst({ where: { userId: v.value } });
  if (!tf) throw badRequest("INVALID_TICKET");
  const ctx = await auth.$context;
  const secret = await symmetricDecrypt({ key: ctx.secretConfig, data: tf.secret });
  if (!/^\d{6}$/.test(code) || !(await createOTP(secret, { digits: 6 }).verify(code))) throw badRequest("INVALID_CODE");
  await db.$transaction(async (tx) => {
    await tx.twoFactor.update({ where: { id: tf.id }, data: { verified: true } });
    await tx.user.update({ where: { id: v.value }, data: { twoFactorEnabled: true } });
    await tx.verification.delete({ where: { id: v.id } });
    await audit(tx, { actorId: v.value, entity: "auth", entityId: v.value, action: "mfa_enabled" });
  });
}
