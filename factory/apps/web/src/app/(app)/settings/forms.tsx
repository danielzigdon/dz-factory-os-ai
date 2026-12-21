"use client";
import { useActionState } from "react";
import { ReauthField } from "@/components/reauth-field";
import { ERROR_LABEL } from "@/lib/labels";
import { btnGhost, btnPrimary, input } from "@/components/ui";
import { addHolidayAction, removeHolidayAction, saveDaysAction, updateSettingAction, type SettingsResult } from "./actions";

const init: SettingsResult = {};
function Result({ r, ok }: { r: SettingsResult; ok: string }) {
  if (r.error) return <p role="alert" className="text-sm text-danger">{ERROR_LABEL[r.error] ?? "השינוי לא נשמר."}</p>;
  if (r.ok) return <p role="status" className="text-sm text-success">{ok}</p>;
  return null;
}

export function SettingForm({ k, label, type, value, unit, min, max, version }: {
  k: string; label: string; type: "int" | "bool"; value: number | boolean; unit?: string; min?: number; max?: number; version: number;
}) {
  const [r, act, pending] = useActionState(updateSettingAction, init);
  return (
    <form action={act} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="key" value={k} />
      <input type="hidden" name="version" value={version} />
      {type === "bool" ? (
        <label className="text-sm">ערך חדש: {label}
          <select name="value" defaultValue={String(value)} className={input}><option value="true">פעיל</option><option value="false">כבוי</option></select>
        </label>
      ) : (
        <label className="text-sm">ערך חדש: {label} ({unit}, {min}–{max})
          <input name="value" type="number" required min={min} max={max} step={1} defaultValue={String(value)} dir="ltr" className={`${input} w-32`} />
        </label>
      )}
      <ReauthField />
      <button className={btnPrimary} disabled={pending}>שמירה</button>
      <Result r={r} ok="נשמר." />
    </form>
  );
}

const WEEKDAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
export function DaysForm({ days, version }: { days: { weekday: number; start: string; end: string }[]; version: number }) {
  const [r, act, pending] = useActionState(saveDaysAction, init);
  const byDay = new Map(days.map((d) => [d.weekday, d]));
  return (
    <form action={act} className="space-y-2">
      <input type="hidden" name="version" value={version} />
      <fieldset className="space-y-2">
        <legend className="text-sm">ימים ושעות פעילות (שעון ישראל)</legend>
        {WEEKDAYS.map((name, weekday) => {
          const d = byDay.get(weekday);
          return (
            <div key={weekday} className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex min-w-24 items-center gap-2"><input type="checkbox" name={`on-${weekday}`} defaultChecked={!!d} className="size-5" />יום {name}</label>
              <label>משעה<input name={`start-${weekday}`} type="time" defaultValue={d?.start ?? "08:00"} dir="ltr" className={`${input} w-32`} /></label>
              <label>עד<input name={`end-${weekday}`} type="time" defaultValue={d?.end ?? "17:00"} dir="ltr" className={`${input} w-32`} /></label>
            </div>
          );
        })}
      </fieldset>
      <ReauthField />
      <button className={btnPrimary} disabled={pending}>שמירת שעות פעילות</button>
      <Result r={r} ok="שעות הפעילות נשמרו. חישובי SLA חדשים ישתמשו בהן." />
    </form>
  );
}

export function AddHolidayForm({ version }: { version: number }) {
  const [r, act, pending] = useActionState(addHolidayAction, init);
  return (
    <form action={act} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="version" value={version} />
      <label className="text-sm">תאריך<input name="date" type="date" required dir="ltr" className={input} /></label>
      <label className="text-sm">שם החג או היום<input name="name" required maxLength={60} className={input} /></label>
      <ReauthField />
      <button className={btnPrimary} disabled={pending}>הוספת יום ללא פעילות</button>
      <Result r={r} ok="נוסף." />
    </form>
  );
}

export function RemoveHolidayForm({ date, name, version }: { date: string; name: string; version: number }) {
  const [r, act, pending] = useActionState(removeHolidayAction, init);
  return (
    <details>
      <summary className={`${btnGhost} cursor-pointer`} aria-label={`הסרת ${name}`}>הסרה</summary>
      <form action={act} className="mt-2 flex flex-wrap items-end gap-2">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="version" value={version} />
        <ReauthField />
        <button className={btnPrimary} disabled={pending}>אישור הסרה</button>
        <Result r={r} ok="הוסר." />
      </form>
    </details>
  );
}
