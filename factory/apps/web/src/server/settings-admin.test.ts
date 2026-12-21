import { beforeEach, describe, expect, it } from "vitest";
import { SETTING_RULES, slaDue, zonedTime } from "@yc/domain";
import { db } from "./db";
import { DEFAULT_SETTINGS, getSetting } from "./settings";
import { addHoliday, calendarVersion, listSettings, removeHoliday, saveBusinessDays, updateSetting } from "./settings-admin";
import { loadCalendar } from "./sla";
import { makeUser, resetDb } from "@/test/helpers";

beforeEach(resetDb);
const manager = async () => { const m = await makeUser("manager", { twoFactorEnabled: true }); return { id: m.id, role: "manager", active: true }; };

describe("LOCAL-04 settings and business calendar", () => {
  it("every stored default has a validation rule, and unset values are reported as defaults", async () => {
    expect(Object.keys(SETTING_RULES).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
    const rows = await listSettings(await manager());
    expect(rows.every((r) => r.isDefault && r.version === 0)).toBe(true);
  });

  it("updates with the shown version, audits, and refuses a stale or invalid value", async () => {
    const a = await manager();
    await updateSetting(a, "sla.l1_minutes", "45", 0);
    expect(await getSetting("sla.l1_minutes")).toBe(45);
    await expect(updateSetting(a, "sla.l1_minutes", "50", 0)).rejects.toThrow("STALE_SETTING");
    await updateSetting(a, "sla.l1_minutes", "50", 1);
    await expect(updateSetting(a, "sla.l1_minutes", "0", 2)).rejects.toThrow("INVALID_SETTING");
    await expect(updateSetting(a, "sla.l2_minutes", "40", 0)).rejects.toThrow("SLA_ORDER"); // L2 must exceed L1 (50)
    const row = (await listSettings(a)).find((r) => r.key === "sla.l1_minutes")!;
    expect(row).toMatchObject({ value: 50, isDefault: false, version: 2 });
    const audits = await db.auditEvent.findMany({ where: { entity: "settings", entityId: "sla.l1_minutes" } });
    expect(audits).toHaveLength(2);
    expect(audits.map((x) => x.beforeAfter)).toContainEqual({ before: { value: 45 }, after: { value: 50 } });
  });

  it("concurrent edits of the same version: exactly one wins", async () => {
    const a = await manager();
    const r = await Promise.allSettled([updateSetting(a, "ai.requests_per_minute", "10", 0), updateSetting(a, "ai.requests_per_minute", "11", 0)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("only roles with settings:write can change anything", async () => {
    const s = await makeUser("sales");
    const sales = { id: s.id, role: "sales", active: true };
    await expect(updateSetting(sales, "sla.l1_minutes", "45", 0)).rejects.toThrow();
    await expect(saveBusinessDays(sales, [{ weekday: 0, start: "08:00", end: "17:00" }], 0)).rejects.toThrow();
    await expect(listSettings(sales)).rejects.toThrow();
    expect(await db.setting.count()).toBe(0);
  });

  it("calendar changes are versioned, audited, and move the synthetic SLA due time", async () => {
    const a = await manager();
    const created = zonedTime("2027-01-03T16:50"); // Sunday 16:50 local
    const before = slaDue(created, await loadCalendar(), 30, 60).l1; // default Sun–Thu 08:00–17:00 → Monday 08:20
    expect(before.toISOString()).toBe(zonedTime("2027-01-04T08:20").toISOString());
    await saveBusinessDays(a, [0, 1, 2, 3, 4].map((weekday) => ({ weekday, start: "08:00", end: "18:00" })), 0);
    expect(await calendarVersion()).toBe(1);
    expect(slaDue(created, await loadCalendar(), 30, 60).l1.toISOString()).toBe(zonedTime("2027-01-03T17:20").toISOString());
    await addHoliday(a, "2027-01-04", "חג (דמו)", 1);
    await expect(addHoliday(a, "2027-01-05", "חג (דמו)", 1)).rejects.toThrow("STALE_CALENDAR");
    const late = zonedTime("2027-01-03T17:50");
    expect(slaDue(late, await loadCalendar(), 30, 60).l1.toISOString()).toBe(zonedTime("2027-01-05T08:20").toISOString()); // Monday is a holiday
    await removeHoliday(a, "2027-01-04", 2);
    expect(await calendarVersion()).toBe(3);
    expect(await db.auditEvent.count({ where: { entity: "business_calendar" } })).toBe(3);
  });
});
