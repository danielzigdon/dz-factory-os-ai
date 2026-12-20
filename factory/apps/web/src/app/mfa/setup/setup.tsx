"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { btnPrimary, input } from "@/components/ui";

export function MfaSetup() {
  const router = useRouter();
  const [uri, setUri] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function start(fd: FormData) {
    setError(null);
    const r = await authClient.twoFactor.enable({ password: String(fd.get("password")) });
    if (r.error || !r.data || !("totpURI" in r.data)) return setError("הסיסמה שגויה.");
    setUri(r.data.totpURI); setCodes(r.data.backupCodes);
  }
  async function verify(fd: FormData) {
    setError(null);
    const r = await authClient.twoFactor.verifyTotp({ code: String(fd.get("code")) });
    if (r.error) return setError("הקוד שגוי. נסו שוב.");
    router.replace("/leads");
  }
  const secret = uri ? new URL(uri).searchParams.get("secret") : null;

  if (!uri) return (
    <form action={start} className="space-y-4">
      <label className="block space-y-1"><span className="text-sm">סיסמה נוכחית</span>
        <input name="password" type="password" required autoComplete="current-password" dir="ltr" className={input} /></label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button className={`${btnPrimary} w-full`}>המשך</button>
    </form>
  );
  return (
    <form action={verify} className="space-y-4">
      <p className="text-sm">הוסיפו את המפתח באפליקציית אימות (Google Authenticator, Microsoft Authenticator וכדומה):</p>
      <code dir="ltr" className="block break-all rounded-input bg-surface-raised p-3 text-sm">{secret}</code>
      <details className="text-sm"><summary>קודי גיבוי (שמרו במקום בטוח)</summary>
        <ul dir="ltr" className="mt-2 grid grid-cols-2 gap-1 font-mono">{codes.map((c) => <li key={c}>{c}</li>)}</ul></details>
      <label className="block space-y-1"><span className="text-sm">קוד מהאפליקציה</span>
        <input name="code" inputMode="numeric" pattern="\d{6}" required dir="ltr" className={input} /></label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button className={`${btnPrimary} w-full`}>אימות והפעלה</button>
    </form>
  );
}
