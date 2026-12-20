// A-09 SLA clock: only business hours count (business_calendar, Asia/Jerusalem). Q-02 values are defaults.
export interface BusinessDay { weekday: number; start: string; end: string } // 0 = Sunday, "HH:mm" local
export interface BusinessCalendar { days: BusinessDay[]; holidays: string[]; timeZone?: string } // holidays "YYYY-MM-DD"

export const DEFAULT_CALENDAR: BusinessCalendar = {
  days: [0, 1, 2, 3, 4].map((weekday) => ({ weekday, start: "08:00", end: "17:00" })),
  holidays: [],
  timeZone: "Asia/Jerusalem",
};

function parts(t: Date, tz: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", weekday: "short" });
  const p = Object.fromEntries(f.formatToParts(t).map((x) => [x.type, x.value]));
  return { y: +p.year!, m: +p.month!, d: +p.day!, h: +p.hour!, min: +p.minute!, s: +p.second!, wd: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday!) };
}
function offsetMs(t: Date, tz: string) {
  const p = parts(t, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(t.getTime() / 1000) * 1000;
}
/** The instant of a local wall-clock time in `tz`. Accepts "YYYY-MM-DDTHH:mm". */
export function zonedTime(local: string, tz = "Asia/Jerusalem"): Date {
  const [date, time = "00:00"] = local.split("T");
  const [y, m, d] = date!.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  const guess = Date.UTC(y!, m! - 1, d!, h!, min!);
  let t = guess - offsetMs(new Date(guess), tz);
  t = guess - offsetMs(new Date(t), tz); // re-check across a DST change
  return new Date(t);
}
const ymd = (p: { y: number; m: number; d: number }) => `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;

/** Adds `minutes` of business time to `start`. Time outside the calendar does not count. */
export function addBusinessMinutes(start: Date, minutes: number, cal: BusinessCalendar): Date {
  if (!cal.days.length) throw new Error("NO_BUSINESS_HOURS");
  const tz = cal.timeZone ?? "Asia/Jerusalem";
  let remaining = minutes * 60_000;
  let t = start.getTime();
  for (let i = 0; i < 400; i++) {
    const p = parts(new Date(t), tz);
    const day = ymd(p);
    const rule = cal.days.find((x) => x.weekday === p.wd);
    if (rule && !cal.holidays.includes(day)) {
      const open = zonedTime(`${day}T${rule.start}`, tz).getTime();
      const close = zonedTime(`${day}T${rule.end}`, tz).getTime();
      if (t < open) t = open;
      if (t < close) {
        if (remaining <= close - t) return new Date(t + remaining);
        remaining -= close - t;
      }
    }
    const next = new Date(Date.UTC(p.y, p.m - 1, p.d + 1));
    t = zonedTime(`${ymd({ y: next.getUTCFullYear(), m: next.getUTCMonth() + 1, d: next.getUTCDate() })}T00:00`, tz).getTime();
  }
  throw new Error("NO_BUSINESS_HOURS");
}

export function slaDue(createdAt: Date, cal: BusinessCalendar, l1Minutes: number, l2Minutes: number) {
  return { l1: addBusinessMinutes(createdAt, l1Minutes, cal), l2: addBusinessMinutes(createdAt, l2Minutes, cal) };
}
