import { beforeEach, describe, expect, it } from "vitest";
import { db } from "./db";
import { getActor } from "./actor";
import { completeEnrolment, startEnrolment } from "./mfa-enrol";
import { PASSWORD, makeUser, resetDb, signIn } from "@/test/helpers";

beforeEach(resetDb);
const secretOf = (uri: string) => new URL(uri).searchParams.get("secret")!;
// Codes are computed from the otpauth URI, exactly as an authenticator app would.
async function codeFor(uri: string) {
  const { totp } = await import("../../e2e/totp");
  return totp(secretOf(uri));
}

describe("A-02 MFA enrolment before any session (TC-AUTH-02)", () => {
  it("password sign-in of an unenrolled manager creates no session", async () => {
    const m = await makeUser("manager");
    const r = await signIn(m.email);
    expect(r.status).toBe(403);
    expect(await db.session.count({ where: { userId: m.id } })).toBe(0);
    await expect(getActor(r.headers)).rejects.toMatchObject({ status: 401 });
  });

  it("start needs the right password and counts failures toward the lock", async () => {
    const m = await makeUser("manager");
    await expect(startEnrolment(m.email, "Wrong-Password-123")).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    expect(await db.loginAttempt.count({ where: { emailNormalized: m.email, success: false } })).toBe(1);
  });

  it("a non-MFA role or an enrolled user cannot start", async () => {
    const s = await makeUser("sales");
    await expect(startEnrolment(s.email, PASSWORD)).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    const m = await makeUser("manager", { twoFactorEnabled: true });
    await expect(startEnrolment(m.email, PASSWORD)).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
  });

  it("wrong code keeps the user unenrolled; right code enables TOTP, then sign-in asks for TOTP", async () => {
    const m = await makeUser("manager");
    const s = await startEnrolment(m.email, PASSWORD);
    expect(s.backupCodes).toHaveLength(10);
    await expect(completeEnrolment(s.ticket, "000000")).rejects.toMatchObject({ code: "INVALID_CODE" });
    expect((await db.user.findUniqueOrThrow({ where: { id: m.id } })).twoFactorEnabled).toBe(false);
    await completeEnrolment(s.ticket, await codeFor(s.totpURI));
    expect((await db.user.findUniqueOrThrow({ where: { id: m.id } })).twoFactorEnabled).toBe(true);
    await expect(completeEnrolment(s.ticket, await codeFor(s.totpURI))).rejects.toMatchObject({ code: "INVALID_TICKET" });
    const r = await signIn(m.email);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ twoFactorRedirect: true });
    expect(await db.session.count({ where: { userId: m.id } })).toBe(0);
  });

  it("the TOTP secret is stored encrypted and marked verified", async () => {
    const m = await makeUser("manager");
    const s = await startEnrolment(m.email, PASSWORD);
    await completeEnrolment(s.ticket, await codeFor(s.totpURI));
    const row = await db.twoFactor.findFirstOrThrow({ where: { userId: m.id } });
    expect(row.verified).toBe(true);
    expect(row.secret).not.toContain(secretOf(s.totpURI)); // encrypted at rest
  });

  it("an expired ticket is rejected", async () => {
    const m = await makeUser("manager");
    const s = await startEnrolment(m.email, PASSWORD, new Date(Date.now() - 11 * 60_000));
    await expect(completeEnrolment(s.ticket, await codeFor(s.totpURI))).rejects.toMatchObject({ code: "INVALID_TICKET" });
  });
});
