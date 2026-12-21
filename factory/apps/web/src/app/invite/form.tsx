"use client";
import { useActionState, useEffect, useState } from "react";
import { btnPrimary, input } from "@/components/ui";
import { acceptAction } from "./actions";

const MSG: Record<string, string> = {
  INVITATION_INVALID: "ההזמנה אינה בתוקף, כבר נוצלה או בוטלה. בקשו הזמנה חדשה.",
  WEAK_PASSWORD: "הסיסמה חלשה מדי: לפחות 12 תווים, ולא סיסמה נפוצה.",
  PASSWORD_MISMATCH: "הסיסמאות אינן זהות.",
};

export function AcceptForm() {
  const [r, act, pending] = useActionState(acceptAction, {});
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const t = new URLSearchParams(window.location.hash.slice(1)).get("token");
    // Drop the fragment from the address bar and history once read.
    if (t) window.history.replaceState(null, "", window.location.pathname);
    setToken(t ? t.slice(0, 200) : null); // reading the fragment needs the browser
  }, []);
  if (token === undefined) return null;
  if (token === null) return <p role="alert" className="text-sm text-danger">{MSG.INVITATION_INVALID}</p>;
  return (
    <form action={act} className="space-y-3">
      <input type="hidden" name="token" value={token} />
      <label className="block text-sm">שם מלא<input name="name" required maxLength={80} autoComplete="name" className={input} /></label>
      <label className="block text-sm">סיסמה (לפחות 12 תווים)<input name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" className={input} /></label>
      <label className="block text-sm">אימות סיסמה<input name="confirm" type="password" required minLength={12} maxLength={128} autoComplete="new-password" className={input} /></label>
      {r.error && <p role="alert" className="text-sm text-danger">{MSG[r.error] ?? "הפעולה נכשלה."}</p>}
      <button className={`${btnPrimary} w-full`} disabled={pending}>יצירת חשבון</button>
    </form>
  );
}
