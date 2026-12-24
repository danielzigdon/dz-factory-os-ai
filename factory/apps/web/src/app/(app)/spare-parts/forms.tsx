"use client";
import { useActionState } from "react";
import { ERROR_LABEL } from "@/lib/labels";
import { btnGhost, input } from "@/components/ui";
import { setQuantityAction, type QtyResult } from "./actions";

export function QuantityForm({ id, sku, quantity }: { id: string; sku: string; quantity: number }) {
  const [r, act, pending] = useActionState(setQuantityAction, {} as QtyResult);
  return <details>
    <summary className="cursor-pointer text-sm underline">עדכון כמות</summary>
    <form action={act} className="mt-2 flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="expected" value={quantity} />
      <label className="block text-sm">כמות חדשה ל-<span dir="ltr">{sku}</span>
        <input name="quantity" type="number" min="0" max="1000000" required defaultValue={quantity} className={`${input} w-28`} />
      </label>
      <label className="block text-sm">סיבה<input name="reason" required minLength={2} maxLength={200} placeholder="ספירה, שימוש, קליטה" className={`${input} w-48`} /></label>
      <button className={btnGhost} disabled={pending}>שמירה</button>
      {r.ok && <p role="status" className="text-sm">נשמר.</p>}
      {r.error && <p role="alert" className="text-sm text-danger">{ERROR_LABEL[r.error] ?? "הפעולה נכשלה."}</p>}
    </form>
  </details>;
}
