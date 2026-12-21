"use client";
import { useActionState, useEffect, useRef } from "react";
import { ERROR_LABEL } from "@/lib/labels";
import { btnGhost, btnPrimary, input } from "@/components/ui";
import { deleteFileAction, fileLinkAction, uploadFileAction, type ActionResult } from "../../actions";

const init: ActionResult = {};
function Err({ r }: { r: ActionResult }) {
  if (!r.error) return null;
  return <p role="alert" className="text-sm text-danger">{ERROR_LABEL[r.error] ?? "הפעולה נכשלה."}</p>;
}

export function UploadFileForm({ leadId }: { leadId: string }) {
  const [r, act, pending] = useActionState(uploadFileAction, init);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (r.ok || r.error === "FILE_REJECTED") ref.current?.reset(); }, [r]);
  return (
    <form ref={ref} action={act} className="space-y-2">
      <input type="hidden" name="leadId" value={leadId} />
      <label className="block text-sm" htmlFor="lead-file">צירוף קובץ (PDF, PNG או JPEG, עד 2MB)</label>
      <input id="lead-file" name="file" type="file" required accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" className={`${input} py-2`} />
      <button className={btnPrimary} disabled={pending}>{pending ? "מעלה ובודק…" : "העלאה לבדיקה"}</button>
      {r.ok && <p role="status" className="text-sm">הקובץ נסרק ונשמר.</p>}
      <Err r={r} />
    </form>
  );
}

export function LinkFileButton({ id, leadId, op, label }: { id: string; leadId: string; op: "unlink" | "relink"; label: string }) {
  const [r, act, pending] = useActionState(fileLinkAction, init);
  return (
    <form action={act}>
      <input type="hidden" name="id" value={id} /><input type="hidden" name="leadId" value={leadId} /><input type="hidden" name="op" value={op} />
      <button className={btnGhost} disabled={pending} aria-label={`${op === "unlink" ? "ניתוק" : "קישור מחדש"}: ${label}`}>{op === "unlink" ? "ניתוק" : "קישור מחדש"}</button>
      <Err r={r} />
    </form>
  );
}

export function DeleteFileForm({ id, leadId, label }: { id: string; leadId: string; label: string }) {
  const [r, act, pending] = useActionState(deleteFileAction, init);
  return (
    <details className="text-sm">
      <summary className="cursor-pointer underline">מחיקה מתועדת</summary>
      <form action={act} className="mt-2 space-y-2">
        <input type="hidden" name="id" value={id} /><input type="hidden" name="leadId" value={leadId} />
        <label className="block" htmlFor={`reason-${id}`}>סיבת המחיקה</label>
        <input id={`reason-${id}`} name="reason" required minLength={3} className={input} />
        <button className={btnGhost} disabled={pending} aria-label={`מחיקת הקובץ: ${label}`}>מחיקת הקובץ</button>
        <Err r={r} />
      </form>
    </details>
  );
}
