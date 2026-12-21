import { beforeEach, describe, expect, it } from "vitest";
import { auth } from "./auth";
import { db } from "./db";
import { getActor, authorize } from "./actor";
import { acceptInvitation, createInvitation, deactivateUser } from "./users";
import { isLocked } from "./lockout";
import { openOutbox } from "./outbox";
import { PASSWORD, makeUser, resetDb, signIn } from "@/test/helpers";

beforeEach(resetDb);

describe("Sprint 1 auth (A-02)", () => {
  it("TC-AUTH-01: public sign-up is rejected and creates no user", async () => {
    const res = await auth.api.signUpEmail({ body: { email: "x@demo.test", password: PASSWORD, name: "x" }, asResponse: true });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(await db.user.count()).toBe(0);
  });

  it("TC-AUTH-03: expired, used and unknown invitations are rejected", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const actor = { id: mgr.id, role: "manager", teamId: "t1", active: true };
    const past = new Date(Date.now() - 100 * 3_600_000);
    const expired = await createInvitation(actor, "late@demo.test", "sales", past);
    await expect(acceptInvitation(expired.token, "Late", PASSWORD)).rejects.toThrow("INVITATION_INVALID");
    const ok = await createInvitation(actor, "new@demo.test", "sales");
    await acceptInvitation(ok.token, "New (דמו)", PASSWORD);
    await expect(acceptInvitation(ok.token, "Again", PASSWORD)).rejects.toThrow("INVITATION_INVALID");
    await expect(acceptInvitation("not-a-token", "X", PASSWORD)).rejects.toThrow("INVITATION_INVALID");
    expect(await db.user.count({ where: { email: "new@demo.test" } })).toBe(1);
    const stored = await db.userInvitation.findFirst({ where: { email: "new@demo.test" } });
    expect(stored?.tokenHash).not.toBe(ok.token);
  });

  it("invitation requires users:invite and rejects weak passwords", async () => {
    const sales = await makeUser("sales");
    await expect(createInvitation({ id: sales.id, role: "sales", active: true }, "a@demo.test", "sales")).rejects.toThrow("FORBIDDEN");
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const inv = await createInvitation({ id: mgr.id, role: "manager", active: true }, "b@demo.test", "sales");
    await expect(acceptInvitation(inv.token, "B", "short")).rejects.toThrow("WEAK_PASSWORD");
    await expect(acceptInvitation(inv.token, "B", "password1234")).rejects.toThrow("WEAK_PASSWORD");
  });

  it("TC-AUTH-02/13: a manager without TOTP gets no session", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: false });
    const { headers, status } = await signIn(mgr.email);
    expect(status).toBe(403);
    expect(await db.session.count({ where: { userId: mgr.id } })).toBe(0);
    await expect(getActor(headers)).rejects.toMatchObject({ status: 401 });
  });

  it("a sales user without MFA gets a session", async () => {
    const s = await makeUser("sales");
    const { headers } = await signIn(s.email);
    const actor = await getActor(headers);
    expect(actor.role).toBe("sales");
  });

  it("TC-AUTH-07: sixth attempt is blocked even with the right password; audit + manager alert", async () => {
    await makeUser("manager", { twoFactorEnabled: true, email: "boss@demo.test" });
    const u = await makeUser("sales", { email: "victim@demo.test" });
    for (let i = 0; i < 5; i++) expect((await signIn(u.email, "Wrong-Password-123")).status).toBe(401);
    expect(await isLocked("victim@demo.test")).toBe(true);
    const sixth = await signIn(u.email, PASSWORD);
    expect(sixth.status).toBe(429);
    expect(await db.auditEvent.count({ where: { action: "account_locked" } })).toBe(1);
    expect(await db.notification.count({ where: { eventId: { startsWith: "lock:victim@demo.test" } } })).toBe(1);
  });

  it("lock expires after 15 minutes", async () => {
    const t0 = Date.now() - 31 * 60_000;
    for (let i = 0; i < 5; i++) await db.loginAttempt.create({ data: { emailNormalized: "x@demo.test", success: false, at: new Date(t0 + i * 1000) } });
    expect(await isLocked("x@demo.test", new Date(t0 + 10 * 60_000))).toBe(true);
    expect(await isLocked("x@demo.test")).toBe(false);
  });

  it("TC-AUTH-08: deactivation → next request 401, sessions 0, open leads unassigned", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const s = await makeUser("sales");
    const lead = await db.lead.create({ data: { source: "manual", sourceEventId: "e1", contactName: "דמו", originalOwnerId: s.id, status: "ASSIGNED" } });
    const { headers } = await signIn(s.email);
    await getActor(headers);
    const r = await deactivateUser({ id: mgr.id, role: "manager", active: true }, s.id);
    expect(r.freedLeads).toBe(1);
    await expect(getActor(headers)).rejects.toThrow();
    expect(await db.session.count({ where: { userId: s.id } })).toBe(0);
    const l = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(l.originalOwnerId).toBeNull();
    expect(await db.auditEvent.count({ where: { action: "deactivate" } })).toBe(1);
    expect((await signIn(s.email)).status).not.toBe(200);
  });

  it("TC-AUTH-09: session past the absolute maximum is rejected", async () => {
    const s = await makeUser("sales");
    const { headers } = await signIn(s.email);
    await expect(getActor(headers, new Date(Date.now() + 13 * 3_600_000))).rejects.toThrow("SESSION_MAX_AGE");
  });

  it("TC-AUTH-10: unauthenticated request → 401", async () => {
    await expect(getActor(new Headers())).rejects.toMatchObject({ status: 401 });
  });

  it("TC-AUTH-12: deputy is denied sensitive actions with 403", () => {
    const deputy = { id: "d", role: "deputy", teamId: "t1", active: true };
    for (const [r, a] of [["quotes", "approve"], ["approvals", "decide"], ["supplier_prices", "write"], ["margin", "read"], ["users", "invite"]] as const) {
      expect(() => authorize(deputy, r, a)).toThrow(expect.objectContaining({ status: 403 }));
    }
  });

  it("TC-AUTH-04: reset request answers the same for existing and unknown e-mail", async () => {
    await makeUser("sales", { email: "known@demo.test" });
    const a = await auth.api.requestPasswordReset({ body: { email: "known@demo.test", redirectTo: "/reset" }, asResponse: true });
    const b = await auth.api.requestPasswordReset({ body: { email: "ghost@demo.test", redirectTo: "/reset" }, asResponse: true });
    expect(a.status).toBe(b.status);
    expect(await a.json()).toEqual(await b.json());
  });

  it("TC-AUTH-05/06: reset token is single-use and revokes existing sessions", async () => {
    const u = await makeUser("sales", { email: "reset@demo.test" });
    const s1 = await signIn(u.email);
    const s2 = await signIn(u.email);
    await auth.api.requestPasswordReset({ body: { email: u.email, redirectTo: "/reset" } });
    const note = await db.notification.findFirstOrThrow({ where: { userId: u.id, channel: "outbox" } });
    const token = new URLSearchParams(new URL(await openOutbox(note.body)).hash.slice(1)).get("token")!;
    await auth.api.resetPassword({ body: { token, newPassword: "Another-Synthetic-Pass-9" } });
    await expect(getActor(s1.headers)).rejects.toThrow();
    await expect(getActor(s2.headers)).rejects.toThrow();
    await expect(auth.api.resetPassword({ body: { token, newPassword: "Third-Synthetic-Pass-9" } })).rejects.toThrow();
    expect((await signIn(u.email, "Another-Synthetic-Pass-9")).status).toBe(200);
  });

  it("LOCAL-02: the reset token is stored only as a hash and the outbox never holds the link in clear", async () => {
    const u = await makeUser("sales", { email: "hash@demo.test" });
    await auth.api.requestPasswordReset({ body: { email: u.email, redirectTo: "/reset-password" } });
    const note = await db.notification.findFirstOrThrow({ where: { userId: u.id, channel: "outbox" } });
    const link = new URL(await openOutbox(note.body));
    const token = new URLSearchParams(link.hash.slice(1)).get("token")!;
    expect(link.pathname).toBe("/reset-password");
    expect(link.search).toBe("");
    expect(token.length).toBeGreaterThan(16);
    expect(note.body).not.toContain(token);
    expect(note.eventId).not.toContain(u.email);
    const rows = await db.verification.findMany();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(JSON.stringify(r)).not.toContain(token);
    await auth.api.resetPassword({ body: { token, newPassword: "Hashed-Token-Pass-9" } }); // the hashed row still resolves
    expect((await signIn(u.email, "Hashed-Token-Pass-9")).status).toBe(200);
  });

  it("LOCAL-02: at most 3 reset messages per address per hour, with the same answer every time", async () => {
    const u = await makeUser("sales", { email: "limit@demo.test" });
    const answers = [];
    for (let i = 0; i < 5; i++) {
      const r = await auth.api.requestPasswordReset({ body: { email: u.email, redirectTo: "/reset-password" }, asResponse: true });
      answers.push([r.status, await r.json()]);
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(await db.notification.count({ where: { userId: u.id, channel: "outbox" } })).toBe(3);
  });
});
