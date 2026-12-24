"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { btnPrimary, input } from "@/components/ui";
import { completeEnrolmentAction, startEnrolmentAction } from "./actions";

const MSG: Record<string, string> = {
  INVALID_CREDENTIALS: "הפרטים שגויים, או שלחשבון זה אין צורך בהגדרה.",
  ACCOUNT_LOCKED: "החשבון ננעל זמנית לאחר ניסיונות שגויים. נסו שוב בעוד 15 דקות.",
  INVALID_CODE: "הקוד שגוי. בדקו את השעון בטלפון ונסו שוב.",
  INVALID_TICKET: "פג תוקף ההגדרה. התחילו מחדש.",
  TOO_MANY_ATTEMPTS: "יותר מדי ניסיונות. התחילו מחדש בעוד כמה דקות.",
};

/** Pre-session TOTP enrolment (TC-AUTH-02): no session exists until the code is verified. */
export type Enrolment = { ticket: string; secret: string; qrSvg: string; codes: string[] };

export function MfaSetup({ initial = null, onEnrolled }: { initial?: Enrolment | null; onEnrolled?: () => void }) {
  const router = useRouter();
  // `initial` comes from the login screen, which already checked the password: no second e-mail/password step.
  const [state, setState] = useState<Enrolment | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start(fd: FormData) {
    setBusy(true); setError(null);
    const r = await startEnrolmentAction(String(fd.get("email")), String(fd.get("password")));
    setBusy(false);
    if (!r.ok) return setError(MSG[r.error] ?? "הפעולה נכשלה.");
    setState({ ticket: r.ticket, secret: r.secret, qrSvg: r.qrSvg, codes: r.backupCodes });
  }
  async function verify(fd: FormData) {
    if (!state) return;
    setBusy(true); setError(null);
    const r = await completeEnrolmentAction(state.ticket, String(fd.get("code")));
    setBusy(false);
    if (!r.ok) {
      if (r.error === "INVALID_TICKET" || r.error === "TOO_MANY_ATTEMPTS") setState(null);
      return setError(MSG[r.error] ?? "הפעולה נכשלה.");
    }
    if (onEnrolled) return onEnrolled();
    router.replace("/login?enrolled=1");
  }

  if (!state) return (
    <form action={start} className="space-y-4">
      <label className="block space-y-1"><span className="text-sm">אימייל</span>
        <input name="email" type="email" required autoComplete="username" dir="ltr" className={input} /></label>
      <label className="block space-y-1"><span className="text-sm">סיסמה</span>
        <input name="password" type="password" required autoComplete="current-password" dir="ltr" className={input} /></label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button disabled={busy} className={`${btnPrimary} w-full`}>המשך</button>
    </form>
  );
  return (
    <form action={verify} className="space-y-4">
      <p className="text-sm">סרקו את הקוד באפליקציית אימות בטלפון (Google Authenticator, Microsoft Authenticator וכדומה):</p>
      <div role="img" aria-label="קוד QR להוספת החשבון לאפליקציית האימות" className="mx-auto w-48 rounded-input bg-white p-2"
        dangerouslySetInnerHTML={{ __html: state.qrSvg }} />
      <details className="text-sm"><summary>אי אפשר לסרוק? הקלדת מפתח ידנית</summary>
        <code dir="ltr" className="mt-2 block break-all rounded-input bg-surface-raised p-3 text-sm">{state.secret}</code></details>
      <details className="text-sm"><summary>קודי גיבוי (שמרו במקום בטוח)</summary>
        <ul dir="ltr" className="mt-2 grid grid-cols-2 gap-1 font-mono">{state.codes.map((c) => <li key={c}>{c}</li>)}</ul></details>
      <label className="block space-y-1"><span className="text-sm">קוד מהאפליקציה</span>
        <input name="code" inputMode="numeric" pattern="\d{6}" required autoComplete="one-time-code" dir="ltr" className={input} /></label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button disabled={busy} className={`${btnPrimary} w-full`}>אימות והפעלה</button>
    </form>
  );
}
