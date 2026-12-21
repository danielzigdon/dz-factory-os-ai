// LOCAL-04 (A-02, A-09, D-03): local administration of default values and the business calendar.
// Ranges are technical guard rails only. The business values themselves stay "ממתין להחלטה" until Daniel decides.
import type { BusinessDay } from "./sla";

type Rule = { type: "int"; min: number; max: number; label: string; unit: string } | { type: "bool"; label: string };
const int = (min: number, max: number, label: string, unit: string): Rule => ({ type: "int", min, max, label, unit });

export const SETTING_RULES = {
  "auth.invitation_ttl_hours": int(1, 168, "תוקף הזמנה", "שעות"),
  "auth.reset_ttl_minutes": int(5, 60, "תוקף קישור איפוס", "דקות"),
  "auth.lock_max_failures": int(3, 10, "ניסיונות כניסה שגויים עד נעילה", "ניסיונות"),
  "auth.lock_window_minutes": int(5, 60, "חלון ספירת ניסיונות שגויים", "דקות"),
  "auth.lock_minutes": int(5, 120, "משך נעילה", "דקות"),
  "auth.session_idle_hours": int(1, 12, "ניתוק אחרי חוסר פעילות", "שעות"),
  "auth.session_max_hours": int(1, 24, "משך חיבור מרבי", "שעות"),
  "sla.l1_minutes": int(5, 480, "SLA רמה 1: תזכורת", "דקות עבודה"),
  "sla.l2_minutes": int(10, 960, "SLA רמה 2: הסלמה", "דקות עבודה"),
  "sla.auto_transfer": { type: "bool", label: "העברה אוטומטית בחריגת SLA" },
  "intake.rate_limit_per_minute": int(1, 600, "פניות נכנסות לדקה לכל מקור", "פניות"),
  "integration.sync_interval_minutes": int(5, 1440, "מרווח סנכרון", "דקות"),
  "integration.retry_limit": int(0, 10, "ניסיונות חוזרים לסנכרון", "ניסיונות"),
  "ai.enabled": { type: "bool", label: "עוזרת תפעולית פעילה" },
  "ai.requests_per_minute": int(1, 120, "בקשות לעוזרת לדקה", "בקשות"),
  "ai.daily_requests_per_user": int(1, 2000, "בקשות לעוזרת ליום לכל משתמש", "בקשות"),
  "ai.timeout_ms": int(500, 30000, "זמן המתנה מרבי לתשובת העוזרת", "מילישניות"),
  "ai.stale_source_hours": int(1, 168, "מקור נחשב ישן אחרי", "שעות"),
} as const satisfies Record<string, Rule>;
export type AdminSettingKey = keyof typeof SETTING_RULES;
export function settingMax(key: AdminSettingKey): number {
  const rule: Rule = SETTING_RULES[key];
  if (rule.type !== "int") throw new Error("NOT_NUMERIC_SETTING");
  return rule.max;
}
export const isSettingKey = (key: string): key is AdminSettingKey => Object.hasOwn(SETTING_RULES, key);

export function validateSetting(key: string, raw: string): number | boolean {
  // Own keys only: "constructor", "__proto__" and other inherited names are unknown settings.
  if (!isSettingKey(key)) throw new Error("UNKNOWN_SETTING");
  const rule: Rule = SETTING_RULES[key];
  const v = raw.trim();
  if (rule.type === "bool") {
    if (v === "true") return true;
    if (v === "false") return false;
    throw new Error("INVALID_SETTING");
  }
  if (!/^\d+$/.test(v)) throw new Error("INVALID_SETTING");
  const n = Number(v);
  if (n < rule.min || n > rule.max) throw new Error("INVALID_SETTING");
  return n;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export function validateBusinessDays(days: BusinessDay[]): BusinessDay[] {
  if (!days.length) throw new Error("INVALID_CALENDAR");
  const seen = new Set<number>();
  for (const d of days) {
    if (!Number.isInteger(d.weekday) || d.weekday < 0 || d.weekday > 6 || seen.has(d.weekday)) throw new Error("INVALID_CALENDAR");
    if (!HHMM.test(d.start) || !HHMM.test(d.end) || d.start >= d.end) throw new Error("INVALID_CALENDAR");
    seen.add(d.weekday);
  }
  return [...days].sort((a, b) => a.weekday - b.weekday);
}

export function validateHoliday(date: string, name: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const n = name.trim();
  if (!m || !n || n.length > 60) throw new Error("INVALID_HOLIDAY");
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  if (d.getUTCFullYear() !== +m[1]! || d.getUTCMonth() !== +m[2]! - 1 || d.getUTCDate() !== +m[3]!) throw new Error("INVALID_HOLIDAY");
  return { date, name: n };
}
