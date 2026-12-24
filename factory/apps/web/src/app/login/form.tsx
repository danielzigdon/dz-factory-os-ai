"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { btnPrimary, input } from "@/components/ui";
import { startEnrolmentAction } from "../mfa/setup/actions";
import { MfaSetup, type Enrolment } from "../mfa/setup/setup";

export function LoginForm() {
  const router = useRouter();
  const [step, setStep] = useState<"password" | "totp" | "enrol">("password");
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Held in memory only while this screen is open, so the person is signed in right after enrolment.
  const creds = useRef<{ email: string; password: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Form actions reset uncontrolled fields; keep the e-mail after a failed attempt so only the password is retyped.
  const [email, setEmail] = useState("");

  async function onPassword(fd: FormData) {
    setBusy(true); setError(null);
    const c = { email: String(fd.get("email")), password: String(fd.get("password")) };
    const r = await authClient.signIn.email(c);
    if (r.error?.message === "MFA_ENROLMENT_REQUIRED") {
      // The password was just accepted: start TOTP enrolment with it here instead of asking for it again.
      creds.current = c;
      const e = await startEnrolmentAction(c.email, c.password);
      setBusy(false);
      if (!e.ok) return router.push("/mfa/setup");
      setEnrolment({ ticket: e.ticket, secret: e.secret, qrSvg: e.qrSvg, codes: e.backupCodes });
      return setStep("enrol");
    }
    setBusy(false);
    if (r.error) {
      if (r.error.message === "ACCOUNT_LOCKED") return setError("החשבון ננעל זמנית לאחר ניסיונות שגויים. נסו שוב בעוד 15 דקות.");
      return setError(r.error.status === 429 ? "יותר מדי ניסיונות בזמן קצר. המתינו מעט ונסו שוב." : "פרטי הכניסה שגויים.");
    }
    if ((r.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) return setStep("totp");
    router.replace("/start");
  }
  async function onTotp(fd: FormData) {
    setBusy(true); setError(null);
    const r = await authClient.twoFactor.verifyTotp({ code: String(fd.get("code")) });
    setBusy(false);
    if (r.error) return setError("הקוד שגוי או שפג תוקפו.");
    router.replace("/start");
  }

  async function afterEnrolment() {
    const c = creds.current;
    creds.current = null;
    setEnrolment(null);
    if (!c) return setStep("password");
    const r = await authClient.signIn.email(c);
    if ((r.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
      setNotice("האימות הדו־שלבי הופעל. להשלמת הכניסה הקלידו את הקוד הנוכחי מהאפליקציה.");
      return setStep("totp");
    }
    setStep("password");
  }

  if (step === "enrol" && enrolment) return (
    <div className="space-y-3">
      <p className="text-sm text-text-secondary">לתפקיד שלך נדרש אימות דו־שלבי. זה נעשה פעם אחת בלבד.</p>
      <MfaSetup initial={enrolment} onEnrolled={afterEnrolment} />
    </div>
  );
  return step === "password" ? (
    <form action={onPassword} className="space-y-4">
      <label className="block space-y-1"><span className="text-sm">אימייל</span>
        <input name="email" type="email" required autoComplete="username" dir="ltr" className={input} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label className="block space-y-1"><span className="text-sm">סיסמה</span>
        <input name="password" type="password" required autoComplete="current-password" dir="ltr" className={input} /></label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button disabled={busy} className={`${btnPrimary} w-full`}>כניסה</button>
    </form>
  ) : (
    <form action={onTotp} className="space-y-4">
      {notice && <p role="status" className="text-sm">{notice}</p>}
      <label className="block space-y-1"><span className="text-sm">קוד אימות מהאפליקציה (6 ספרות)</span>
        <input name="code" inputMode="numeric" pattern="\d{6}" required autoComplete="one-time-code" dir="ltr" className={input} autoFocus /></label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button disabled={busy} className={`${btnPrimary} w-full`}>אימות</button>
    </form>
  );
}
