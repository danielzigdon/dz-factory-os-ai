import "server-only";
import { Prisma } from "@yc/db";
import { SETTING_RULES, validateBusinessDays, validateHoliday, validateSetting, type Actor, type AdminSettingKey, type BusinessDay } from "@yc/domain";
import { audit } from "./audit";
import { authorize } from "./actor";
import { db } from "./db";
import { badRequest, conflict } from "./errors";
import { DEFAULT_SETTINGS } from "./settings";

type Tx = Prisma.TransactionClient;
const CAL_KEY = "calendar.version";

function domainError(e: unknown): never {
  const m = e instanceof Error ? e.message : "";
  if (["UNKNOWN_SETTING", "INVALID_SETTING", "INVALID_CALENDAR", "INVALID_HOLIDAY"].includes(m)) throw badRequest(m);
  throw e;
}

/** LOCAL-04: every administrable value, whether it is still the marked default, and its version (0 = never stored). */
export async function listSettings(actor: Actor) {
  authorize(actor, "settings", "read");
  const rows = new Map((await db.setting.findMany()).map((r) => [r.key, r]));
  return (Object.keys(SETTING_RULES) as AdminSettingKey[]).map((key) => {
    const row = rows.get(key);
    return { key, rule: SETTING_RULES[key], value: (row?.value ?? DEFAULT_SETTINGS[key]) as number | boolean,
      isDefault: !row, version: row?.version ?? 0, updatedAt: row?.updatedAt ?? null };
  });
}

/** Writes one value with the version the screen showed. Stale → 409; out of range → 400. */
export async function updateSetting(actor: Actor, key: string, raw: string, expectedVersion: number) {
  authorize(actor, "settings", "write");
  let value: number | boolean;
  try { value = validateSetting(key, raw); } catch (e) { domainError(e); }
  try {
    return await db.$transaction(async (tx) => {
      // One writer at a time across all settings, so a rule that spans two keys (L2 > L1) sees the committed pair.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('settings.write', 0))`;
      if (key === "sla.l1_minutes" || key === "sla.l2_minutes") {
        const other = key === "sla.l1_minutes" ? "sla.l2_minutes" : "sla.l1_minutes";
        const o = (await tx.setting.findUnique({ where: { key: other } }))?.value ?? DEFAULT_SETTINGS[other];
        const [l1, l2] = key === "sla.l1_minutes" ? [value as number, o as number] : [o as number, value as number];
        if (l2 <= l1) throw badRequest("SLA_ORDER");
      }
      const before = await tx.setting.findUnique({ where: { key } });
      if (expectedVersion === 0) {
        if (before) throw conflict("STALE_SETTING");
        await tx.setting.create({ data: { key, value, version: 1, updatedBy: actor.id } });
      } else {
        const r = await tx.setting.updateMany({ where: { key, version: expectedVersion }, data: { value, version: { increment: 1 }, updatedBy: actor.id } });
        if (r.count !== 1) throw conflict("STALE_SETTING");
      }
      await audit(tx, { actorId: actor.id, entity: "settings", entityId: key, action: "update",
        before: { value: before?.value ?? DEFAULT_SETTINGS[key as AdminSettingKey] }, after: { value } });
      return { key, value, version: expectedVersion + 1 };
    });
  } catch (e) {
    // Two creates of a never-stored key race on the primary key.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw conflict("STALE_SETTING");
    throw e;
  }
}

export async function calendarVersion(tx: Tx | typeof db = db) {
  return ((await tx.setting.findUnique({ where: { key: CAL_KEY } }))?.value as number | undefined) ?? 0;
}

/** Runs one calendar change under a row lock on the calendar version, then bumps it and audits. */
async function calendarChange(actor: Actor, expectedVersion: number, action: string, after: unknown, fn: (tx: Tx) => Promise<unknown>) {
  authorize(actor, "settings", "write");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${CAL_KEY}, 0))`;
    if ((await calendarVersion(tx)) !== expectedVersion) throw conflict("STALE_CALENDAR");
    await fn(tx);
    const version = expectedVersion + 1;
    await tx.setting.upsert({ where: { key: CAL_KEY }, create: { key: CAL_KEY, value: version, version, updatedBy: actor.id },
      update: { value: version, version, updatedBy: actor.id } });
    await audit(tx, { actorId: actor.id, entity: "business_calendar", entityId: String(version), action, after });
    return { version };
  });
}

export async function saveBusinessDays(actor: Actor, days: BusinessDay[], expectedVersion: number) {
  authorize(actor, "settings", "write");
  let valid: BusinessDay[];
  try { valid = validateBusinessDays(days); } catch (e) { domainError(e); }
  return calendarChange(actor, expectedVersion, "hours", { days: valid }, async (tx) => {
    await tx.businessHour.deleteMany({});
    await tx.businessHour.createMany({ data: valid });
  });
}

export async function addHoliday(actor: Actor, date: string, name: string, expectedVersion: number) {
  authorize(actor, "settings", "write");
  let h: { date: string; name: string };
  try { h = validateHoliday(date, name); } catch (e) { domainError(e); }
  return calendarChange(actor, expectedVersion, "holiday_add", h, async (tx) => {
    if (await tx.holiday.findUnique({ where: { date: h.date } })) throw conflict("HOLIDAY_EXISTS");
    await tx.holiday.create({ data: h });
  });
}

export async function removeHoliday(actor: Actor, date: string, expectedVersion: number) {
  return calendarChange(actor, expectedVersion, "holiday_remove", { date }, async (tx) => {
    const r = await tx.holiday.deleteMany({ where: { date } });
    if (!r.count) throw badRequest("NOT_FOUND");
  });
}
