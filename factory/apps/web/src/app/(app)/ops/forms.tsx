"use client";
import { useActionState, useState } from "react";
import { ROLES } from "@yc/domain";
import { ReauthField } from "@/components/reauth-field";
import { ERROR_LABEL, ROLE_LABEL } from "@/lib/labels";
import { btnGhost, btnPrimary, input } from "@/components/ui";
import { addPriceAction, changeRoleAction, deactivateAction, inviteAction, linkDocumentAction, retryAction, syncNowAction, type OpsResult } from "./actions";

const init: OpsResult = {};
function Err({ code }: { code?: string }) {
  if (!code) return null;
  return <p role="alert" className="text-sm text-danger">{ERROR_LABEL[code] ?? "הפעולה נכשלה."}</p>;
}

export function SyncNowButton() {
  const [r, act, pending] = useActionState(syncNowAction, init);
  return (
    <form action={act} className="flex flex-wrap items-center gap-2">
      <button className={btnPrimary} disabled={pending}>הפעלת סנכרון עכשיו</button>
      {r.ok && <p role="status" className="text-sm text-success">הסנכרון נרשם ויורץ בסבב הקרוב.</p>}
      <Err code={r.error} />
    </form>
  );
}

export function RetryButton({ errorId, label, disabled }: { errorId: string; label: string; disabled?: boolean }) {
  const [r, act, pending] = useActionState(retryAction, init);
  return (
    <form action={act} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="errorId" value={errorId} />
      <button className={btnGhost} disabled={pending || disabled} aria-label={`ניסיון חוזר: ${label}`}>ניסיון חוזר</button>
      {r.ok && <span role="status" className="text-sm text-success">נרשם.</span>}
      <Err code={r.error} />
    </form>
  );
}

export function PriceForm() {
  const [r, act, pending] = useActionState(addPriceAction, init);
  return (
    <form action={act} className="grid grid-cols-1 gap-2 md:grid-cols-4 [&>*]:min-w-0">
      <label className="text-sm">ספק<input name="supplierName" required maxLength={80} className={input} /></label>
      <label className="text-sm">מק״ט אבקה<input name="powderSku" required maxLength={40} dir="ltr" className={input} /></label>
      <label className="text-sm md:col-span-2">תיאור<input name="description" maxLength={120} className={input} /></label>
      <label className="text-sm">מחיר ליחידת תמחור<input name="pricePerUnit" type="number" min={0.01} step="0.01" required inputMode="decimal" className={input} /></label>
      <label className="text-sm">מינימום הזמנה ק״ג<input name="moqKg" type="number" min={0} step={1} required inputMode="numeric" className={input} /></label>
      <label className="text-sm">זמן אספקה (ימים)<input name="leadTimeDays" type="number" min={0} step={1} required inputMode="numeric" className={input} /></label>
      <label className="text-sm">יחידת תמחור<select name="unitGrams" className={input} defaultValue="1000"><option value="1000">ק״ג</option><option value="20000">שק 20 ק״ג</option><option value="25000">שק 25 ק״ג</option></select></label>
      <label className="text-sm">מטבע<select name="currency" className={input}><option>ILS</option><option>USD</option><option>EUR</option></select></label>
      <label className="text-sm">הובלה להזמנה במטבע ההצעה<input name="freight" type="number" min="0" step="0.01" required className={input} /></label>
      <label className="text-sm">מע״מ<select name="tax" required defaultValue="" className={input}><option value="" disabled>בחירה</option><option value="included">כלול</option><option value="excluded">לא כלול</option></select></label>
      <label className="text-sm">שיעור מע״מ באחוזים<input name="taxRate" type="number" min="0" max="100" step="0.01" required className={input} /></label>
      <label className="text-sm">אסמכתת מחיר<input name="sourceRef" required minLength={3} maxLength={120} className={input} /></label>
      <label className="text-sm">תנאי תשלום<input name="paymentTerms" maxLength={120} className={input} /></label>
      <label className="text-sm">אסמכתת תעודה<input name="certificateRef" maxLength={120} className={input} /></label>
      <label className="text-sm">זמינות בק״ג אם אומתה<input name="availableKg" type="number" min="0" step="0.001" className={input} /></label>
      <label className="text-sm">בתוקף מ-<input name="validFrom" type="date" required className={input} /></label>
      <label className="text-sm">בתוקף עד (לא חובה)<input name="validTo" type="date" className={input} /></label>
      <div className="flex items-end gap-2 md:col-span-2">
        <button className={btnPrimary} disabled={pending}>הוספת מחיר</button>
        {r.ok && <span role="status" className="text-sm text-success">נשמר.</span>}
        <Err code={r.error} />
      </div>
    </form>
  );
}

export function InviteForm() {
  const [r, act, pending] = useActionState(inviteAction, init);
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2">
      <form action={act} className="grid gap-2 md:grid-cols-[2fr_1fr_1fr_auto] md:items-end">
        <label className="text-sm">אימייל<input name="email" type="email" required dir="ltr" className={input} autoComplete="off" /></label>
        <label className="text-sm">תפקיד
          <select name="role" required defaultValue="" className={input}>
            <option value="" disabled>בחירה…</option>
            {ROLES.map((x) => <option key={x} value={x}>{ROLE_LABEL[x] ?? x}</option>)}
          </select>
        </label>
        <ReauthField />
        <button className={btnPrimary} disabled={pending}>יצירת הזמנה</button>
      </form>
      <Err code={r.error} />
      {r.link && (
        <div role="status" className="space-y-1 rounded-input border border-success p-3 text-sm">
          <p>קישור ההזמנה מוצג פעם אחת בלבד. העבירו אותו למוזמן/ת בערוץ מאובטח.</p>
          <code dir="ltr" className="block break-all">{r.link}</code>
          <button type="button" className={btnGhost} onClick={() => { void navigator.clipboard?.writeText(r.link!); setCopied(true); }}>{copied ? "הועתק" : "העתקה"}</button>
        </div>
      )}
    </div>
  );
}

export function DeactivateButton({ userId, name }: { userId: string; name: string }) {
  const [r, act, pending] = useActionState(deactivateAction, init);
  const [confirm, setConfirm] = useState(false);
  if (!confirm) return <button type="button" className={btnGhost} onClick={() => setConfirm(true)} aria-label={`השבתת ${name}`}>השבתה</button>;
  return (
    <form action={act} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="userId" value={userId} />
      <span className="text-sm">להשבית את {name}? החיבורים ינותקו והפניות הפתוחות ישוחררו.</span>
      <ReauthField />
      <button className={btnPrimary} disabled={pending}>אישור השבתה</button>
      <button type="button" className={btnGhost} onClick={() => setConfirm(false)}>ביטול</button>
      <Err code={r.error} />
    </form>
  );
}

/** LOCAL-03: change a user's role. Needs a fresh code; the user's sessions end at once. */
export function ChangeRoleForm({ userId, name, role }: { userId: string; name: string; role: string }) {
  const [r, act, pending] = useActionState(changeRoleAction, init);
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className={btnGhost} onClick={() => setOpen(true)} aria-label={`שינוי תפקיד ל${name}`}>שינוי תפקיד</button>;
  return (
    <form action={act} className="flex w-full flex-wrap items-end gap-2">
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="expectedRole" value={role} />
      <label className="text-sm">תפקיד חדש ל{name}
        <select name="role" required defaultValue="" className={input}>
          <option value="" disabled>בחירת תפקיד</option>
          {ROLES.filter((x) => x !== role).map((x) => <option key={x} value={x}>{ROLE_LABEL[x] ?? x}</option>)}
        </select>
      </label>
      <ReauthField />
      <span className="text-sm">כל החיבורים של {name} ינותקו. תפקיד עם הרשאות ניהול יחייב אימות דו־שלבי בכניסה הבאה.</span>
      <button className={btnPrimary} disabled={pending}>אישור שינוי</button>
      <button type="button" className={btnGhost} onClick={() => setOpen(false)}>ביטול</button>
      {r.ok && <p role="status" className="text-sm text-success">התפקיד עודכן והחיבורים נותקו.</p>}
      <Err code={r.error} />
    </form>
  );
}

export function LinkDocumentForm({ quoteId, opportunityId, current }: { quoteId: string; opportunityId: string; current: string | null }) {
  const [r, act, pending] = useActionState(linkDocumentAction, init);
  return (
    <form action={act} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="quoteId" value={quoteId} />
      <input type="hidden" name="opportunityId" value={opportunityId} />
      <label className="text-sm">מספר מסמך ב-Priority<input name="documentId" required maxLength={30} dir="ltr" defaultValue={current ?? ""} className={`${input} w-48`} /></label>
      <button className={btnGhost} disabled={pending}>שמירת קישור</button>
      {r.ok && <span role="status" className="text-sm text-success">נשמר. הקישור ייבדק בסנכרון הבא.</span>}
      <Err code={r.error} />
    </form>
  );
}
