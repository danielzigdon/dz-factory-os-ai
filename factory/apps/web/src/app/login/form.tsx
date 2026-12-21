"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { btnPrimary, input } from "@/components/ui";

export function LoginForm() {
  const router = useRouter();
  const [step, setStep] = useState<"password" | "totp">("password");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Form actions reset uncontrolled fields; keep the e-mail after a failed attempt so only the password is retyped.
  const [email, setEmail] = useState("");

  async function onPassword(fd: FormData) {
    setBusy(true); setError(null);
    const r = await authClient.signIn.email({ email: String(fd.get("email")), password: String(fd.get("password")) });
    setBusy(false);
    if (r.error) {
      if (r.error.message === "MFA_ENROLMENT_REQUIRED") return router.push("/mfa/setup");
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
      <label className="block space-y-1"><span className="text-sm">קוד אימות מהאפליקציה (6 ספרות)</span>
        <input name="code" inputMode="numeric" pattern="\d{6}" required autoComplete="one-time-code" dir="ltr" className={input} autoFocus /></label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button disabled={busy} className={`${btnPrimary} w-full`}>אימות</button>
    </form>
  );
}
