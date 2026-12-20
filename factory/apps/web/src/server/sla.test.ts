import { beforeEach, describe, expect, it } from "vitest";
import { zonedTime } from "@yc/domain";
import { db } from "./db";
import { authorize } from "./actor";
import { runSlaTick } from "./sla";
import { endAbsence, runAbsenceTick, startAbsence } from "./delegation";
import { completeTask, createTask } from "./tasks";
import { addInteraction, assignLead } from "./leads";
import { makeUser, resetDb } from "@/test/helpers";

beforeEach(resetDb);
const il = (s: string) => zonedTime(s, "Asia/Jerusalem");
let n = 0;
const lead = (data: Record<string, unknown> = {}) => db.lead.create({ data: { source: "website", sourceEventId: `s${++n}`, contactName: "דמו", ...data } });
const act = (u: { id: string; role: string; teamId: string | null }) => ({ id: u.id, role: u.role, teamId: u.teamId, active: true });
const setAuto = (v: boolean) => db.setting.upsert({ where: { key: "sla.auto_transfer" }, update: { value: v }, create: { key: "sla.auto_transfer", value: v } });
async function people() {
  const manager = await makeUser("manager", { twoFactorEnabled: true, teamId: "sales" });
  const deputy = await makeUser("deputy", { teamId: "sales" });
  return { manager, deputy };
}

describe("A-09 absence (TC-DEL-01/02/11/12)", () => {
  it("TC-DEL-01: manual absence moves 4 open leads to the deputy with 4 transfers", async () => {
    const { manager, deputy } = await people();
    for (let i = 0; i < 4; i++) await lead({ originalOwnerId: manager.id, status: "ASSIGNED" });
    await lead({ originalOwnerId: manager.id, status: "QUALIFIED" }); // closed: not moved
    const r = await startAbsence(act(manager), deputy.id, null);
    expect(r.transferred).toBe(4);
    expect(await db.lead.count({ where: { actingOwnerId: deputy.id, originalOwnerId: manager.id } })).toBe(4);
    expect(await db.ownershipTransfer.count({ where: { reason: "manual_absence" } })).toBe(4);
  });

  it("TC-DEL-02: the transfer grants the deputy no extra permissions", async () => {
    const { manager, deputy } = await people();
    await startAbsence(act(manager), deputy.id, null);
    for (const [res, a] of [["quotes", "approve"], ["margin", "read"], ["cost", "read"], ["users", "invite"]] as const) {
      expect(() => authorize(act(deputy), res, a)).toThrow(expect.objectContaining({ status: 403 }));
    }
    await expect(startAbsence(act(deputy), deputy.id, null)).rejects.toMatchObject({ status: 403 });
  });

  it("only one active absence; deputy must be an active deputy", async () => {
    const { manager, deputy } = await people();
    const s = await makeUser("sales");
    await expect(startAbsence(act(manager), s.id, null)).rejects.toMatchObject({ code: "INVALID_DEPUTY" });
    await startAbsence(act(manager), deputy.id, null);
    await expect(startAbsence(act(manager), deputy.id, null)).rejects.toMatchObject({ code: "ABSENCE_ACTIVE" });
  });

  it("TC-DEL-11: ending returns leads, moves open deputy tasks, keeps completed ones; nothing deleted", async () => {
    const { manager, deputy } = await people();
    const l = await lead({ originalOwnerId: manager.id, status: "ASSIGNED" });
    const { delegationId } = await startAbsence(act(manager), deputy.id, null);
    const done = await createTask(act(deputy), l.id, "שיחה חוזרת", null);
    await completeTask(act(deputy), done.id, "בוצע");
    const open = await createTask(act(deputy), l.id, "שליחת דוגמה", null);
    const before = { tasks: await db.activityTask.count(), transfers: await db.ownershipTransfer.count() };
    await endAbsence(delegationId);
    const back = await db.lead.findUniqueOrThrow({ where: { id: l.id } });
    expect(back).toMatchObject({ actingOwnerId: null, originalOwnerId: manager.id });
    expect(await db.ownershipTransfer.findFirstOrThrow({ where: { leadId: l.id } })).toMatchObject({ returnedAt: expect.any(Date) });
    expect(await db.activityTask.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({ assignedToId: manager.id, completedAt: null });
    expect(await db.activityTask.findUniqueOrThrow({ where: { id: done.id } })).toMatchObject({ completedById: deputy.id, assignedToId: deputy.id });
    expect({ tasks: await db.activityTask.count(), transfers: await db.ownershipTransfer.count() }).toEqual(before);
  });

  it("TC-DEL-12: an absence whose end_at passed is returned exactly once by the recurring job", async () => {
    const { manager, deputy } = await people();
    await lead({ originalOwnerId: manager.id, status: "ASSIGNED" });
    const now = new Date("2026-12-22T08:00:00Z");
    await startAbsence(act(manager), deputy.id, new Date(now.getTime() + 3_600_000), now);
    const later = new Date(now.getTime() + 7_200_000);
    const [a, b] = await Promise.all([runAbsenceTick(later), runAbsenceTick(later)]);
    expect(a.returned + b.returned).toBe(1);
    expect((await runAbsenceTick(later)).ended).toBe(0);
    expect(await db.auditEvent.count({ where: { entity: "delegations", action: "end" } })).toBe(1);
  });
});

describe("A-09 SLA (TC-DEL-03..10)", () => {
  it("TC-DEL-03: L1 fires once at 10:30 to the manager and the deputy", async () => {
    const { manager, deputy } = await people();
    await lead({ createdAt: il("2026-12-22T10:00") });
    expect((await runSlaTick(il("2026-12-22T10:29"))).fired).toBe(0);
    expect((await runSlaTick(il("2026-12-22T10:30"))).fired).toBe(1);
    const notes = await db.notification.findMany({ where: { channel: "in_app" } });
    expect(notes.map((x) => x.userId).sort()).toEqual([manager.id, deputy.id].sort());
    expect((await runSlaTick(il("2026-12-22T10:45"))).fired).toBe(0);
  });

  it("TC-DEL-04: with auto transfer, L2 at 11:00 makes one sla_auto transfer and one L2 alert", async () => {
    const { manager, deputy } = await people();
    await setAuto(true);
    const l = await lead({ createdAt: il("2026-12-22T10:00"), originalOwnerId: manager.id, status: "ASSIGNED" });
    await runSlaTick(il("2026-12-22T11:00"));
    expect(await db.ownershipTransfer.count({ where: { leadId: l.id, reason: "sla_auto" } })).toBe(1);
    expect((await db.lead.findUniqueOrThrow({ where: { id: l.id } })).actingOwnerId).toBe(deputy.id);
    expect(await db.slaTimer.count({ where: { leadId: l.id } })).toBe(2);
    expect(await db.notification.count({ where: { userId: manager.id } })).toBe(2); // L1 + L2
  });

  it("TC-DEL-05: without auto transfer, L2 escalates on the alternate channel and does not transfer", async () => {
    const { manager } = await people();
    await setAuto(false);
    const l = await lead({ createdAt: il("2026-12-22T10:00"), originalOwnerId: manager.id, status: "ASSIGNED" });
    await runSlaTick(il("2026-12-22T11:00"));
    expect(await db.ownershipTransfer.count()).toBe(0);
    expect((await db.lead.findUniqueOrThrow({ where: { id: l.id } })).actingOwnerId).toBeNull();
    expect(await db.notification.count({ where: { userId: manager.id, channel: "escalation" } })).toBe(1);
  });

  it("TC-DEL-06: 24 hours later no further alerts for the same event", async () => {
    await people();
    await setAuto(true);
    await lead({ createdAt: il("2026-12-22T10:00") });
    await runSlaTick(il("2026-12-22T11:00"));
    const count = await db.notification.count();
    expect((await runSlaTick(il("2026-12-23T11:00"))).fired).toBe(0);
    expect(await db.notification.count()).toBe(count);
  });

  it("TC-DEL-07: two workers running the same tick produce one notification row per person", async () => {
    const { manager } = await people();
    await lead({ createdAt: il("2026-12-22T10:00") });
    const r = await Promise.all([runSlaTick(il("2026-12-22T10:30")), runSlaTick(il("2026-12-22T10:30"))]);
    expect(r[0].fired + r[1].fired).toBe(1);
    expect(await db.notification.count({ where: { userId: manager.id } })).toBe(1);
  });

  it("TC-DEL-08: a lead on Thursday 16:50 reaches L1 on Sunday 08:20", async () => {
    await people();
    await lead({ createdAt: il("2026-12-24T16:50") });
    expect((await runSlaTick(il("2026-12-26T12:00"))).fired).toBe(0);
    expect((await runSlaTick(il("2026-12-27T08:19"))).fired).toBe(0);
    expect((await runSlaTick(il("2026-12-27T08:20"))).fired).toBe(1);
  });

  it("TC-DEL-09: only opening the card does not stop the clock", async () => {
    const { manager } = await people();
    await lead({ createdAt: il("2026-12-22T10:00"), originalOwnerId: manager.id, status: "ASSIGNED" });
    expect((await runSlaTick(il("2026-12-22T10:30"))).fired).toBe(1);
  });

  it("TC-DEL-10: assignment plus a logged call by the owner stops L1 and L2", async () => {
    const { manager } = await people();
    const s = await makeUser("sales", { teamId: "sales" });
    const l = await lead({ createdAt: il("2026-12-22T10:00") });
    await assignLead(act(manager), l.id, s.id);
    await addInteraction(act(s), l.id, "שיחה ראשונה (דמו)");
    expect((await runSlaTick(il("2026-12-22T11:30"))).fired).toBe(0);
  });

  it("a task created by the responsible person also counts as handled", async () => {
    const { manager } = await people();
    const s = await makeUser("sales", { teamId: "sales" });
    const l = await lead({ createdAt: il("2026-12-22T10:00") });
    await assignLead(act(manager), l.id, s.id);
    await createTask(act(s), l.id, "להתקשר מחר", null);
    expect((await runSlaTick(il("2026-12-22T11:30"))).fired).toBe(0);
  });
});
