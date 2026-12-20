"use client";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { btnPrimary } from "@/components/ui";
import type { MutationResult } from "./floor-actions";

type FormResult = MutationResult & { unknown?: boolean };

/**
 * Floor mutation form. The request id stays the same until the server confirms, so pressing the button
 * again after a lost reply re-checks the same request and never records it twice (TC-SCAN-04,
 * doc 26 §11.1.4: never "saved" before the server answers, no prompt to enter it again).
 */
export function MutationForm({ action, children, label, initialId }: {
  action: (previous: MutationResult, data: FormData) => Promise<MutationResult>; children?: ReactNode; label: string; initialId?: string;
}) {
  const [result, submit, pending] = useActionState<FormResult, FormData>(async (prev, data) => {
    try {
      return await action(prev, data);
    } catch {
      return { unknown: true }; // network or server failure: the outcome is not known
    }
  }, {});
  const [requestId, setRequestId] = useState(initialId);
  const formRef = useRef<HTMLFormElement>(null);
  const sent = useRef<FormData | null>(null);
  useEffect(() => {
    if (!result.ok) return;
    sent.current = null;
    formRef.current?.reset(); // clear only after the server confirmed
    if (initialId) setRequestId(crypto.randomUUID());
  }, [result, initialId]);
  // After a lost reply the re-check sends the exact same request (same id and values), so the
  // fields are kept as typed instead of React's automatic reset of form actions.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = result.unknown && sent.current ? sent.current : new FormData(event.currentTarget);
    sent.current = data;
    startTransition(() => submit(data));
  }
  return <form ref={formRef} onSubmit={onSubmit} className="space-y-2">
    {requestId && <input type="hidden" name="requestId" value={requestId} />}
    {children}
    <button className={btnPrimary} disabled={pending}>{pending ? "בודקת אם נשמר…" : result.unknown && requestId ? "בדיקה חוזרת" : label}</button>
    {result.unknown && <p role="alert" className="text-warning text-sm">
      {requestId ? "לא ידוע אם נשמר: החיבור נקטע. אל תזינו מחדש. ״בדיקה חוזרת״ שולחת את אותה בקשה ולא תרשום אותה פעמיים." : "לא ידוע אם נשמר: החיבור נקטע. רעננו את המסך ובדקו לפני שליחה נוספת."}
    </p>}
    {result.error && <p role="alert" className="text-danger text-sm">הפעולה לא אושרה · {result.error}</p>}
    {result.ok && <p role="status" className="text-success text-sm">השרת אישר את הפעולה. {result.unitId && <a className="underline" href={`/floor/unit/${result.unitId}`}>פתיחת היחידה</a>}</p>}
  </form>;
}

export function PrintLabel() {
  return <button type="button" className="min-h-11 rounded-input border border-border px-3" onClick={() => window.print()}>הדפסת תווית</button>;
}
