import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { ROLES, normalizeEmail, type Role } from "@yc/domain";
import { audit } from "./audit";
import { authorize } from "./actor";
import { db } from "./db";
import { badRequest, conflict } from "./errors";
import { grantFor } from "@yc/domain";
import { isLeakedPassword } from "./passwords";
import { getSetting } from "./settings";
import type { Actor } from "@yc/domain";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** A-02: invitation with a one-time token (only the hash is stored). Returns the raw token once. */
export async function createInvitation(actor: Actor, emailRaw: string, role: string, now = new Date()) {
  authorize(actor, "users", "invite");
  const email = normalizeEmail(emailRaw);
  if (!email) throw badRequest("INVALID_EMAIL");
  if (!ROLES.includes(role as Role)) throw badRequest("INVALID_ROLE");
  if (await db.user.findUnique({ where: { email } })) throw conflict("USER_EXISTS");
  const token = randomBytes(32).toString("base64url");
  const ttl = await getSetting("auth.invitation_ttl_hours");
  return db.$transaction(async (tx) => {
    const inv = await tx.userInvitation.create({
      data: { email, role, tokenHash: sha256(token), invitedById: actor.id, expiresAt: new Date(now.getTime() + ttl * 3_600_000) },
    });
    await audit(tx, { actorId: actor.id, entity: "user_invitations", entityId: inv.id, action: "invite", after: { email, role } });
    return { invitationId: inv.id, token };
  });
}

/** Accepts an invitation and sets the password. MFA roles must then enrol TOTP before any request succeeds. */
export async function acceptInvitation(token: string, name: string, password: string, now = new Date()) {
  if (password.length < 12 || password.length > 128 || isLeakedPassword(password)) throw badRequest("WEAK_PASSWORD");
  const hash = await hashPassword(password);
  return db.$transaction(async (tx) => {
    const inv = await tx.userInvitation.findUnique({ where: { tokenHash: sha256(token) } });
    if (!inv || inv.usedAt || inv.revokedAt || inv.expiresAt <= now) throw badRequest("INVITATION_INVALID"); // TC-AUTH-03
    const claimed = await tx.userInvitation.updateMany({ where: { id: inv.id, usedAt: null }, data: { usedAt: now } });
    if (claimed.count !== 1) throw badRequest("INVITATION_INVALID");
    const user = await tx.user.create({ data: { email: inv.email, name: name.trim() || inv.email, role: inv.role, emailVerified: true } });
    await tx.account.create({ data: { userId: user.id, accountId: user.id, providerId: "credential", password: hash } });
    await audit(tx, { actorId: user.id, entity: "users", entityId: user.id, action: "invitation_accepted", after: { role: inv.role } });
    return { userId: user.id };
  });
}

/** A-02 offboarding: one transaction revokes sessions, invitations and 2FA codes, and frees open leads. */
export async function deactivateUser(actor: Actor, userId: string, now = new Date()) {
  authorize(actor, "users", "deactivate");
  if (actor.id === userId) throw badRequest("CANNOT_DEACTIVATE_SELF");
  return db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user) throw badRequest("NOT_FOUND");
    await tx.user.update({ where: { id: userId }, data: { active: false, deactivatedAt: now } });
    await tx.session.deleteMany({ where: { userId } });
    await tx.twoFactor.deleteMany({ where: { userId } });
    await tx.userInvitation.updateMany({ where: { invitedById: userId, usedAt: null, revokedAt: null }, data: { revokedAt: now } });
    const open = { status: { notIn: ["QUALIFIED", "DISQUALIFIED", "MERGED"] } };
    const freed = await tx.lead.updateMany({
      where: { ...open, OR: [{ originalOwnerId: userId }, { actingOwnerId: userId }] },
      data: { originalOwnerId: null, actingOwnerId: null, status: "TRIAGE" },
    });
    await audit(tx, { actorId: actor.id, entity: "users", entityId: userId, action: "deactivate", after: { freedLeads: freed.count } });
    return { freedLeads: freed.count };
  });
}

/**
 * LOCAL-03 (A-02, S11): change an existing user's role. Optimistic on the role the screen showed, so two
 * concurrent changes cannot both apply. Every session of the user ends at once; a role that needs MFA then
 * gets no new session until TOTP is enrolled (see auth.ts). Open leads go back to triage when the new role
 * cannot work leads. The step-up code is checked by the caller (server action) before this runs.
 */
export async function changeUserRole(actor: Actor, userId: string, role: string, expectedRole: string) {
  authorize(actor, "users", "update");
  if (actor.id === userId) throw badRequest("CANNOT_CHANGE_OWN_ROLE");
  if (!(ROLES as readonly string[]).includes(role)) throw badRequest("INVALID_ROLE");
  return db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user) throw badRequest("NOT_FOUND");
    if (!user.active) throw badRequest("USER_INACTIVE");
    if (user.role === role) throw badRequest("ROLE_UNCHANGED");
    const changed = await tx.user.updateMany({ where: { id: userId, role: expectedRole, active: true }, data: { role } });
    if (changed.count !== 1) throw conflict("STALE_ROLE");
    const ended = await tx.session.deleteMany({ where: { userId } });
    let freedLeads = 0;
    if (!grantFor(role, "leads", "update")) {
      const freed = await tx.lead.updateMany({
        where: { status: { notIn: ["QUALIFIED", "DISQUALIFIED", "MERGED"] }, OR: [{ originalOwnerId: userId }, { actingOwnerId: userId }] },
        data: { originalOwnerId: null, actingOwnerId: null, status: "TRIAGE" },
      });
      freedLeads = freed.count;
    }
    await audit(tx, { actorId: actor.id, entity: "users", entityId: userId, action: "role_change",
      before: { role: user.role }, after: { role, sessionsEnded: ended.count, freedLeads } });
    return { freedLeads, sessionsEnded: ended.count };
  });
}
