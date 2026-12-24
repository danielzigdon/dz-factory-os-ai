"use client";
import { useActionState } from "react";
import { ERROR_LABEL } from "@/lib/labels";
import { btnPrimary, input } from "@/components/ui";
import { applyImportAction, previewImportAction, type ImportResult } from "./actions";

const init: ImportResult = {};
const Err = ({ r }: { r: ImportResult }) => (r.error ? <p role="alert" className="text-sm text-danger">{ERROR_LABEL[r.error] ?? "הפעולה נכשלה."}</p> : null);

export function UploadForm() {
  const [r, act, pending] = useActionState(previewImportAction, init);
  return <form action={act} className="space-y-3">
    <label className="block text-sm">מה מייבאים
      <select name="kind" required defaultValue="" className={`${input} mt-1`}>
        <option value="" disabled>בחירה…</option>
        <option value="customers">לקוחות</option>
        <option value="suppliers">ספקים</option>
        <option value="spare_parts">חלקי חילוף</option>
      </select>
    </label>
    <label className="block text-sm">קובץ Excel (.xlsx, עד 2.5MB)
      <input name="file" type="file" required accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className={`${input} mt-1 py-2`} />
    </label>
    <button className={btnPrimary} disabled={pending}>{pending ? "קורא את הקובץ…" : "תצוגה מקדימה"}</button>
    <p className="text-xs text-text-secondary">בשלב הזה שום דבר לא נשמר. תראו קודם מה ייכנס, ורק אז תאשרו.</p>
    <Err r={r} />
  </form>;
}

export function ApplyForm({ id, count }: { id: string; count: number }) {
  const [r, act, pending] = useActionState(applyImportAction, init);
  return <form action={act} className="space-y-2">
    <input type="hidden" name="id" value={id} />
    <button className={btnPrimary} disabled={pending || count === 0}>{pending ? "שומר…" : `אישור ושמירה של ${count} שורות`}</button>
    <Err r={r} />
  </form>;
}
