import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { db } from "@/server/db";
import { calendarVersion, listSettings } from "@/server/settings-admin";
import { loadCalendar } from "@/server/sla";
import { fmtDate } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";
import { AddHolidayForm, DaysForm, RemoveHolidayForm, SettingForm } from "./forms";

/** LOCAL-04 (A-02, A-09, D-03): system values and the business calendar. Unapproved business values stay marked. */
export default async function SettingsPage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "settings", "read")) notFound();
  const canWrite = !!grantFor(actor.role, "settings", "write");
  const [settings, cal, version, holidays, storedDays] = await Promise.all([
    listSettings(actor), loadCalendar(), calendarVersion(), db.holiday.findMany({ orderBy: { date: "asc" } }), db.businessHour.count(),
  ]);
  const fmt = (v: number | boolean, unit?: string) => typeof v === "boolean" ? (v ? "פעיל" : "כבוי") : `${v} ${unit ?? ""}`;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">הגדרות מערכת</h1>
      <p className="text-sm text-text-secondary">ערך המסומן ״ברירת מחדל · ממתין להחלטה״ טרם נקבע על ידי ההנהלה. כל שינוי דורש קוד אימות נוסף ונרשם ביומן.</p>
      <Card className="space-y-3">
        <h2 className="font-semibold">ערכי מערכת</h2>
        <ul className="space-y-3">
          {settings.map((s) => (
            <li key={s.key} className="space-y-2 border-b border-border pb-3 text-sm last:border-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{s.rule.label}</span>
                <span>{fmt(s.value, s.rule.type === "int" ? s.rule.unit : undefined)}</span>
                {s.isDefault ? <Pill tone="warn">ברירת מחדל · ממתין להחלטה</Pill> : <Pill tone="info">עודכן {s.updatedAt ? fmtDate(s.updatedAt) : ""} · גרסה {s.version}</Pill>}
              </div>
              {canWrite && (
                <details>
                  <summary className="cursor-pointer underline">עריכת {s.rule.label}</summary>
                  <div className="mt-2">
                    <SettingForm k={s.key} label={s.rule.label} type={s.rule.type} value={s.value} version={s.version}
                      unit={s.rule.type === "int" ? s.rule.unit : undefined} min={s.rule.type === "int" ? s.rule.min : undefined} max={s.rule.type === "int" ? s.rule.max : undefined} />
                  </div>
                </details>
              )}
            </li>
          ))}
        </ul>
      </Card>
      <Card className="space-y-3">
        <h2 className="font-semibold">לוח פעילות</h2>
        {!storedDays && <Pill tone="warn">ברירת מחדל · ממתין להחלטה (Q-02): ראשון–חמישי 08:00–17:00</Pill>}
        <p className="text-sm">גרסת לוח {version}. זמני SLA נספרים רק בשעות אלה.</p>
        {canWrite ? <DaysForm days={cal.days} version={version} /> : (
          <ul className="text-sm">{cal.days.map((d) => <li key={d.weekday}>יום {["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"][d.weekday]}: <span dir="ltr">{d.start}–{d.end}</span></li>)}</ul>
        )}
      </Card>
      <Card className="space-y-3">
        <h2 className="font-semibold">חגים וימים ללא פעילות</h2>
        {holidays.length === 0 ? <p className="text-sm">לא הוגדרו ימים ללא פעילות.</p> : (
          <ul className="space-y-2 text-sm">{holidays.map((h) => (
            <li key={h.date} className="flex flex-wrap items-center gap-2"><span dir="ltr">{h.date}</span> {h.name}
              {canWrite && <RemoveHolidayForm date={h.date} name={h.name} version={version} />}</li>
          ))}</ul>
        )}
        {canWrite && <AddHolidayForm version={version} />}
      </Card>
    </div>
  );
}
