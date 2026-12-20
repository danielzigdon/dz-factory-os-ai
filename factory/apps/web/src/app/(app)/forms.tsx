"use client";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { ERROR_LABEL } from "@/lib/labels";
import { btnGhost, btnPrimary, input } from "@/components/ui";
import { assignAction, dismissAction, interactionAction, linkAction, mergeAction, searchCustomersAction, statusAction, type ActionResult } from "./actions";

const init: ActionResult = {};
function Err({ r }: { r: ActionResult }) {
  if (!r.error) return null;
  return <p role="alert" className="text-sm text-danger">{ERROR_LABEL[r.error] ?? "הפעולה נכשלה."}</p>;
}

export function AssignForm({ leadId, users, current, compact }: { leadId: string; users: { id: string; name: string }[]; current?: string | null; compact?: boolean }) {
  const [r, act, pending] = useActionState(assignAction, init);
  return (
    <form action={act} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="leadId" value={leadId} />
      <label className="sr-only" htmlFor={`owner-${leadId}`}>שיוך לנציג</label>
      <select id={`owner-${leadId}`} name="ownerId" required defaultValue={current ?? ""} className={`${input} ${compact ? "w-40" : "w-56"}`}>
        <option value="" disabled>בחירת נציג…</option>
        {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
      </select>
      <button className={btnPrimary} disabled={pending}>שיוך</button>
      <Err r={r} />
    </form>
  );
}

export function StatusButtons({ leadId, allowed }: { leadId: string; allowed: ("CONTACTED" | "QUALIFIED" | "DISQUALIFIED")[] }) {
  const [r, act, pending] = useActionState(statusAction, init);
  const label = { CONTACTED: "סימון: נוצר קשר", QUALIFIED: "הסמכה", DISQUALIFIED: "פסילה" };
  return (
    <form action={act} className="flex flex-wrap gap-2">
      <input type="hidden" name="leadId" value={leadId} />
      {allowed.map((to) => (
        <button key={to} name="to" value={to} disabled={pending} className={to === "QUALIFIED" ? btnPrimary : btnGhost}>{label[to]}</button>
      ))}
      <Err r={r} />
    </form>
  );
}

export function DuplicateActions({ leadId, dup }: { leadId: string; dup: { id: string; candidateLeadId: string | null; candidateCustomerId: string | null } }) {
  const [rl, link, p1] = useActionState(linkAction, init);
  const [rd, dismiss, p2] = useActionState(dismissAction, init);
  const [rm, merge, p3] = useActionState(mergeAction, init);
  return (
    <div className="flex flex-wrap gap-2">
      {dup.candidateCustomerId && (
        <form action={link}><input type="hidden" name="leadId" value={leadId} /><input type="hidden" name="customerId" value={dup.candidateCustomerId} />
          <button className={btnPrimary} disabled={p1}>קישור ללקוח</button></form>
      )}
      {dup.candidateLeadId && (
        <form action={merge}><input type="hidden" name="sourceId" value={leadId} /><input type="hidden" name="targetId" value={dup.candidateLeadId} />
          <button className={btnPrimary} disabled={p3}>מיזוג לפנייה הקיימת</button></form>
      )}
      <form action={dismiss}><input type="hidden" name="leadId" value={leadId} /><input type="hidden" name="duplicateId" value={dup.id} />
        <button className={btnGhost} disabled={p2}>לא כפילות</button></form>
      <Err r={rl} /><Err r={rd} /><Err r={rm} />
    </div>
  );
}

export function InteractionForm({ leadId }: { leadId: string }) {
  const [r, act, pending] = useActionState(interactionAction, init);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (r.ok) ref.current?.reset(); }, [r]);
  return (
    <form ref={ref} action={act} className="space-y-2">
      <input type="hidden" name="leadId" value={leadId} />
      <label className="block text-sm" htmlFor="channel">ערוץ</label>
      <select id="channel" name="channel" className={`${input} w-40`} defaultValue="phone">
        <option value="phone">טלפון</option><option value="email">מייל</option><option value="whatsapp">WhatsApp</option><option value="meeting">פגישה</option>
      </select>
      <label className="block text-sm" htmlFor="summary">סיכום שיחה</label>
      <textarea id="summary" name="summary" required rows={3} className={`${input} py-2`} />
      <button className={btnPrimary} disabled={pending}>שמירת תיעוד</button>
      <Err r={r} />
    </form>
  );
}

export function CustomerSearch({ leadId }: { leadId: string }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<{ id: string; legalName: string; businessId: string | null }[] | null>(null);
  const [err, setErr] = useState<string>();
  const [pending, start] = useTransition();
  const [lr, link] = useActionState(linkAction, init);
  return (
    <div className="space-y-2">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await searchCustomersAction(leadId, q); setRows(r.rows); setErr(r.error); }); }}>
        <label className="sr-only" htmlFor="csearch">חיפוש לקוח לפי שם או ח.פ.</label>
        <input id="csearch" value={q} onChange={(e) => setQ(e.target.value)} required placeholder="שם לקוח או ח.פ." className={input} />
        <button className={btnGhost} disabled={pending}>חיפוש</button>
      </form>
      {err && <p role="alert" className="text-sm text-danger">{ERROR_LABEL[err] ?? "החיפוש נכשל."}</p>}
      {rows && (rows.length === 0 ? <p className="text-sm text-text-secondary">לא נמצא לקוח. אפשר להסמיך, ויוקם לקוח פנימי חדש.</p> : (
        <ul className="divide-y divide-border">
          {rows.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 py-2">
              <span>{c.legalName} {c.businessId && <span dir="ltr" className="text-text-secondary">({c.businessId})</span>}</span>
              <form action={link}><input type="hidden" name="leadId" value={leadId} /><input type="hidden" name="customerId" value={c.id} />
                <button className={btnGhost}>קישור</button></form>
            </li>
          ))}
        </ul>
      ))}
      <Err r={lr} />
    </div>
  );
}
