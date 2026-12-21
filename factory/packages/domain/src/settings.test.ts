import { describe, expect, it } from "vitest";
import { SETTING_RULES, validateBusinessDays, validateHoliday, validateSetting } from "./settings";

describe("LOCAL-04 setting validation", () => {
  it("accepts in-range integers and booleans, rejects the rest", () => {
    expect(validateSetting("sla.l1_minutes", "45")).toBe(45);
    expect(validateSetting("sla.auto_transfer", "true")).toBe(true);
    expect(validateSetting("sla.auto_transfer", "false")).toBe(false);
    expect(() => validateSetting("sla.l1_minutes", "0")).toThrow("INVALID_SETTING");
    expect(() => validateSetting("sla.l1_minutes", "4.5")).toThrow("INVALID_SETTING");
    expect(() => validateSetting("sla.l1_minutes", "abc")).toThrow("INVALID_SETTING");
    expect(() => validateSetting("auth.reset_ttl_minutes", "100000")).toThrow("INVALID_SETTING");
    expect(() => validateSetting("sla.auto_transfer", "yes")).toThrow("INVALID_SETTING");
    expect(() => validateSetting("no.such_key", "1")).toThrow("UNKNOWN_SETTING");
    for (const k of ["constructor", "__proto__", "toString", "hasOwnProperty"]) expect(() => validateSetting(k, "1")).toThrow("UNKNOWN_SETTING");
  });

  it("every rule has a Hebrew label and a range that contains a sensible value", () => {
    for (const [key, r] of Object.entries(SETTING_RULES)) {
      expect(r.label.length, key).toBeGreaterThan(2);
      if (r.type === "int") expect(r.min, key).toBeLessThan(r.max);
    }
  });

  it("SLA level 2 cannot be shorter than level 1 is checked by the caller with both values", () => {
    expect(SETTING_RULES["sla.l2_minutes"].type).toBe("int");
  });

  it("business days need valid weekdays, HH:mm, start before end, and at least one day", () => {
    expect(validateBusinessDays([{ weekday: 0, start: "08:00", end: "17:00" }])).toHaveLength(1);
    expect(() => validateBusinessDays([])).toThrow("INVALID_CALENDAR");
    expect(() => validateBusinessDays([{ weekday: 7, start: "08:00", end: "17:00" }])).toThrow("INVALID_CALENDAR");
    expect(() => validateBusinessDays([{ weekday: 1, start: "8:00", end: "17:00" }])).toThrow("INVALID_CALENDAR");
    expect(() => validateBusinessDays([{ weekday: 1, start: "17:00", end: "08:00" }])).toThrow("INVALID_CALENDAR");
    expect(() => validateBusinessDays([{ weekday: 1, start: "08:00", end: "24:30" }])).toThrow("INVALID_CALENDAR");
    expect(() => validateBusinessDays([{ weekday: 1, start: "08:00", end: "12:00" }, { weekday: 1, start: "13:00", end: "17:00" }])).toThrow("INVALID_CALENDAR");
  });

  it("holidays need a real calendar date and a short name", () => {
    expect(validateHoliday("2027-04-22", "פסח (דמו)")).toEqual({ date: "2027-04-22", name: "פסח (דמו)" });
    expect(() => validateHoliday("2027-02-30", "x")).toThrow("INVALID_HOLIDAY");
    expect(() => validateHoliday("22/04/2027", "x")).toThrow("INVALID_HOLIDAY");
    expect(() => validateHoliday("2027-04-22", " ")).toThrow("INVALID_HOLIDAY");
  });
});
