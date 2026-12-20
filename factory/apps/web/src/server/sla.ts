import "server-only";
import { createHash } from "node:crypto";
import { DEFAULT_CALENDAR, slaDue, type BusinessCalendar } from "@yc/domain";
import { Prisma } from "@yc/db";
import { audit } from "./audit";
import { db } from "./db";
import { getSetting } from "./settings";

const OPEN = ["NEW", "TRIAGE", "ASSIGNED", "CONTACTED"];
export const eventIdFor = (leadId: string, level: string, cycle = 1) => createHash("sha256").update(`${leadId}:${level}:${cycle}`).digest("hex");

/** business_calendar rows, or the Q-02 default (Sun–Thu 08:00–17:00) when none are stored. */
export async function loadCalendar(): Promise<BusinessCalendar> {
  const [days, holidays] = await Promise.all([db.businessHour.findMany(), db.holiday.findMany()]);
  if (!days.length) return { ...DEFAULT_CALENDAR, holidays: holidays.map((h) => h.date) };
  return { days: days.map((d) => ({ weekday: d.weekday, start: d.start, end: d.end })), holidays: holidays.map((h) => h.date), timeZone: "Asia/Jerusalem" };
}

async function pickDeputy(tx: Prisma.TransactionClient, ownerId: string | null, now: Date) {
  if (ownerId) {
    const d = await tx.delegation.findFirst({ where: { managerId: ownerId, endedAt: null, startAt: { lte: now } }, orderBy: { startAt: "desc" } });
    if (d) return d.deputyId;
  }
  const u = await tx.user.findFirst({ where: { role: "deputy", active: true }, orderBy: { name: "asc" } });
  return u?.id ?? null;
}

class Skip extends Error {}
type Lead = { id: string; originalOwnerId: string | null; actingOwnerId: string | null; companyName: string | null; contactName: string };

/** One SLA level for one lead. The UNIQUE(lead_id, level, cycle) row makes it fire at most once, even with parallel workers (TC-DEL-07). */
async function fire(lead: Lead, level: "L1" | "L2", dueAt: Date, now: Date, autoTransfer: boolean): Promise<boolean> {
  const eventId = eventIdFor(lead.id, level);
  const name = lead.companyName || lead.contactName;
  try {
    await db.$transaction(async (tx) => {
      // TC-DEL-10 (review): lock the lead and re-check it, so handling that lands after the tick read it
      // either commits first (no alert) or waits for this transaction. A stale alert is never sent.
      const cur = await tx.$queryRaw<{ handled_at: Date | null; status: string; merged_into_id: string | null }[]>`
        SELECT handled_at, status, merged_into_id FROM leads WHERE id = ${lead.id}::uuid FOR UPDATE`;
      const row = cur[0];
      if (!row || row.handled_at || row.merged_into_id || !OPEN.includes(row.status)) throw new Skip();
      await tx.slaTimer.create({ data: { leadId: lead.id, level, cycle: 1, dueAt, firedAt: now } });
      const managers = await tx.user.findMany({ where: { role: "manager", active: true }, select: { id: true } });
      const deputyId = await pickDeputy(tx, lead.originalOwnerId, now);
      let to = new Set([...managers.map((m) => m.id), ...(deputyId ? [deputyId] : [])]);
      let channel = "in_app";
      let body = level === "L1" ? `פנייה ממתינה לטיפול 30 דקות: ${name}` : `פנייה ממתינה לטיפול 60 דקות: ${name}`;
      if (level === "L2") {
        if (autoTransfer && deputyId && lead.actingOwnerId !== deputyId) {
          await tx.lead.update({ where: { id: lead.id }, data: { actingOwnerId: deputyId } });
          await tx.ownershipTransfer.create({ data: { leadId: lead.id, originalOwnerId: lead.originalOwnerId, actingOwnerId: deputyId, transferredAt: now, reason: "sla_auto", eventId } });
          body = `הפנייה הועברה זמנית לממלא המקום: ${name}`;
          await audit(tx, { actorId: null, entity: "leads", entityId: lead.id, action: "sla_auto_transfer", after: { actingOwnerId: deputyId } });
        } else {
          channel = "escalation"; // TC-DEL-05: no transfer, one escalation on the alternate channel (outbox only here)
          to = new Set(managers.map((m) => m.id)); // escalation goes up to the manager, not back to the deputy
          body = `הסלמה: פנייה ללא טיפול 60 דקות: ${name}`;
        }
      }
      await tx.notification.createMany({ data: [...to].map((userId) => ({ userId, eventId, channel, body, dueAt: now })), skipDuplicates: true });
    });
    return true;
  } catch (e) {
    if (e instanceof Skip) return false; // handled meanwhile
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return false; // already fired
    throw e;
  }
}

/** A-09: checks every open, unhandled lead and fires L1/L2 once each. Safe to run on several workers. */
export async function runSlaTick(now = new Date()) {
  const [l1, l2, auto, cal] = await Promise.all([getSetting("sla.l1_minutes"), getSetting("sla.l2_minutes"), getSetting("sla.auto_transfer"), loadCalendar()]);
  const leads = await db.lead.findMany({
    where: { status: { in: OPEN }, handledAt: null, mergedIntoId: null, slaTimers: { none: { level: "L2", cycle: 1 } } },
    select: { id: true, createdAt: true, originalOwnerId: true, actingOwnerId: true, companyName: true, contactName: true },
  });
  let fired = 0;
  for (const lead of leads) {
    const due = slaDue(lead.createdAt, cal, l1, l2);
    if (now >= due.l1 && (await fire(lead, "L1", due.l1, now, auto))) fired++;
    if (now >= due.l2 && (await fire(lead, "L2", due.l2, now, auto))) fired++;
  }
  return { checked: leads.length, fired };
}
