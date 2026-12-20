"use client";
import { useActionState, useEffect, useState, type ReactNode } from "react";
import { btnPrimary } from "@/components/ui";
import type { MutationResult } from "./floor-actions";

export function MutationForm({ action, children, label, initialId }: {
  action: (previous: MutationResult, data: FormData) => Promise<MutationResult>; children?: ReactNode; label: string; initialId?: string;
}) {
  const [result, submit, pending] = useActionState(action, {});
  const [requestId, setRequestId] = useState(initialId);
  useEffect(() => { if (result.ok && initialId) setRequestId(crypto.randomUUID()); }, [result, initialId]);
  return <form action={submit} className="space-y-2">
    {requestId && <input type="hidden" name="requestId" value={requestId} />}
    {children}
    <button className={btnPrimary} disabled={pending}>{pending ? "ממתינה לאישור…" : label}</button>
    {result.error && <p role="alert" className="text-danger text-sm">הפעולה לא אושרה · {result.error}</p>}
    {result.ok && <p role="status" className="text-success text-sm">השרת אישר את הפעולה. {result.unitId && <a className="underline" href={`/floor/unit/${result.unitId}`}>פתיחת היחידה</a>}</p>}
  </form>;
}

export function PrintLabel() {
  return <button type="button" className="min-h-11 rounded-input border border-border px-3" onClick={() => window.print()}>הדפסת תווית</button>;
}
