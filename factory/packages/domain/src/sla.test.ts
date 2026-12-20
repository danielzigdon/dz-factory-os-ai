import { describe, expect, it } from "vitest";
import { addBusinessMinutes, DEFAULT_CALENDAR, slaDue, zonedTime } from "./sla";

const il = (s: string) => zonedTime(s, "Asia/Jerusalem"); // "YYYY-MM-DDTHH:mm" local Israel time

describe("A-09 business-hours SLA clock (Q-02 default calendar: Sun–Thu 08:00–17:00)", () => {
  it("TC-DEL-03/04: Tuesday 10:00 → L1 10:30, L2 11:00", () => {
    const at = il("2026-12-22T10:00");
    expect(slaDue(at, DEFAULT_CALENDAR, 30, 60)).toEqual({ l1: il("2026-12-22T10:30"), l2: il("2026-12-22T11:00") });
  });
  it("TC-DEL-08: Thursday 16:50 → L1 Sunday 08:20", () => {
    expect(addBusinessMinutes(il("2026-12-24T16:50"), 30, DEFAULT_CALENDAR)).toEqual(il("2026-12-27T08:20"));
  });
  it("a lead outside hours starts counting at the next opening", () => {
    expect(addBusinessMinutes(il("2026-12-25T11:00"), 30, DEFAULT_CALENDAR)).toEqual(il("2026-12-27T08:30")); // Friday
    expect(addBusinessMinutes(il("2026-12-22T06:00"), 30, DEFAULT_CALENDAR)).toEqual(il("2026-12-22T08:30"));
    expect(addBusinessMinutes(il("2026-12-22T19:00"), 30, DEFAULT_CALENDAR)).toEqual(il("2026-12-23T08:30"));
  });
  it("counts across the end of daylight saving time (Sun 25 Oct 2026)", () => {
    const due = addBusinessMinutes(il("2026-10-22T16:50"), 30, DEFAULT_CALENDAR);
    expect(due.toISOString()).toBe("2026-10-25T06:20:00.000Z"); // 08:20 at UTC+2
    expect(il("2026-10-22T16:50").toISOString()).toBe("2026-10-22T13:50:00.000Z"); // UTC+3 before
  });
  it("counts across the start of daylight saving time (Fri 27 Mar 2026)", () => {
    expect(addBusinessMinutes(il("2026-03-26T16:50"), 30, DEFAULT_CALENDAR).toISOString()).toBe("2026-03-29T05:20:00.000Z");
  });
  it("skips holidays", () => {
    const cal = { ...DEFAULT_CALENDAR, holidays: ["2026-12-27"] };
    expect(addBusinessMinutes(il("2026-12-24T16:50"), 30, cal)).toEqual(il("2026-12-28T08:20"));
  });
  it("spans several days for long durations", () => {
    expect(addBusinessMinutes(il("2026-12-22T16:00"), 600, DEFAULT_CALENDAR)).toEqual(il("2026-12-23T17:00"));
    expect(addBusinessMinutes(il("2026-12-22T16:00"), 601, DEFAULT_CALENDAR)).toEqual(il("2026-12-24T08:01"));
  });
  it("fails closed on an empty calendar", () => {
    expect(() => addBusinessMinutes(il("2026-12-22T10:00"), 30, { days: [], holidays: [] })).toThrow("NO_BUSINESS_HOURS");
  });
});
