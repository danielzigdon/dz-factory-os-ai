import { beforeEach, describe, expect, it } from "vitest";
import { db } from "./db";
import { completeEnrolment, startEnrolment } from "./mfa-enrol";
import { requireReauthentication } from "./reauth";
import { PASSWORD, makeUser, resetDb } from "@/test/helpers";
import { totp } from "../../e2e/totp";

beforeEach(resetDb);

async function enrolledActor() {
  const user = await makeUser("manager");
  const enrollment = await startEnrolment(user.email, PASSWORD);
  const secret = new URL(enrollment.totpURI).searchParams.get("secret")!;
  await completeEnrolment(enrollment.ticket, totp(secret));
  const session = await db.session.create({
    data: { userId: user.id, token: "synthetic-session-" + user.id, expiresAt: new Date(Date.now() + 3_600_000) },
  });
  return { actor: { id: user.id, sessionId: session.id, role: user.role, teamId: user.teamId, active: true, email: user.email, name: user.name }, secret };
}

describe("A-02 sensitive-action reauthentication", () => {
  it("requires a fresh code for the current session and records no code in audit", async () => {
    const { actor, secret } = await enrolledActor();
    const code = totp(secret);
    const wrong = code === "000000" ? "111111" : "000000";
    await expect(requireReauthentication(actor, wrong, "user.invite")).rejects.toMatchObject({ code: "REAUTH_REQUIRED" });
    await requireReauthentication(actor, code, "user.invite");
    const events = await db.auditEvent.findMany({ where: { action: { in: ["reauth_verified", "reauth_failed"] } } });
    expect(events).toHaveLength(2);
    expect(JSON.stringify(events)).not.toContain(code);
    expect(JSON.stringify(events)).not.toContain(secret);
  });

  it("consumes a code once even under concurrent requests", async () => {
    const { actor, secret } = await enrolledActor();
    const code = totp(secret);
    const results = await Promise.allSettled([
      requireReauthentication(actor, code, "user.invite"),
      requireReauthentication(actor, code, "approval.decide"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  });

  it("rejects revoked sessions, changed roles and inactive users", async () => {
    const { actor, secret } = await enrolledActor();
    const code = totp(secret);
    await expect(requireReauthentication({ ...actor, role: "sales" }, code, "user.invite")).rejects.toMatchObject({ status: 401 });
    await db.user.update({ where: { id: actor.id }, data: { active: false } });
    await expect(requireReauthentication(actor, code, "user.invite")).rejects.toMatchObject({ status: 401 });
    await db.session.delete({ where: { id: actor.sessionId } });
    await expect(requireReauthentication(actor, code, "user.invite")).rejects.toMatchObject({ status: 401 });
  });

  it("limits repeated attempts and refuses an unenrolled factor", async () => {
    const { actor } = await enrolledActor();
    for (let i = 0; i < 5; i++) await expect(requireReauthentication(actor, "invalid", "user.deactivate")).rejects.toMatchObject({ code: "REAUTH_REQUIRED" });
    await expect(requireReauthentication(actor, "invalid", "user.deactivate")).rejects.toMatchObject({ status: 429 });
    await db.rateLimitHit.deleteMany({ where: { key: "reauth:" + actor.id } });
    await db.twoFactor.updateMany({ where: { userId: actor.id }, data: { verified: false } });
    await expect(requireReauthentication(actor, "123456", "user.deactivate")).rejects.toMatchObject({ code: "REAUTH_REQUIRED" });
  });

  it("only failed codes count toward the limit, so an admin can do several actions in a row", async () => {
    const { actor, secret } = await enrolledActor();
    for (let i = 0; i < 4; i++) await expect(requireReauthentication(actor, "000000", "user.invite")).rejects.toMatchObject({ code: "REAUTH_REQUIRED" });
    await requireReauthentication(actor, totp(secret), "user.invite"); // success: not a failure
    await expect(requireReauthentication(actor, "000000", "user.invite")).rejects.toMatchObject({ code: "REAUTH_REQUIRED" }); // 5th failure
    await expect(requireReauthentication(actor, "000000", "user.invite")).rejects.toMatchObject({ status: 429 });
  });
});
