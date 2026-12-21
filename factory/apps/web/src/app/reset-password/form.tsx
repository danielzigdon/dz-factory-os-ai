"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { authClient } from "@/lib/auth-client";
import { btnPrimary, input } from "@/components/ui";

export function ResetForm({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function onSubmit(fd: FormData) {
    const pw = String(fd.get("password")), again = String(fd.get("confirm"));
    if (pw !== again) return setError("הסיסמאות אינן זהות.");
    setBusy(true); setError(null);
    try {
      const r = await authClient.resetPassword({ newPassword: pw, token });
      if (!r.error) return router.replace("/login?reset=1");
      setError(r.error.message === "PASSWORD_TOO_COMMON" ? "הסיסמה נפוצה מדי. בחרו סיסמה אחרת."
        : r.error.message?.includes("short") ? "הסיסמה קצרה מדי: לפחות 12 תווים."
        : "הקישור אינו בתוקף: פג תוקפו או שכבר נעשה בו שימוש.");
    } catch {
      setError("לא ידוע אם הסיסמה הוחלפה: החיבור נקטע. נסו להתחבר עם הסיסמה החדשה, ואם לא מצליח בקשו קישור חדש.");
    } finally { setBusy(false); }
  }
  return (
    <form action={onSubmit} className="space-y-4">
      <label className="block space-y-1"><span className="text-sm">סיסמה חדשה (12 תווים לפחות)</span>
        <input name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" dir="ltr" className={input} /></label>
      <label className="block space-y-1"><span className="text-sm">אימות הסיסמה</span>
        <input name="confirm" type="password" required minLength={12} maxLength={128} autoComplete="new-password" dir="ltr" className={input} /></label>
      {error && <p role="alert" className="text-sm text-danger">{error} {error.includes("בתוקף") && <Link href="/forgot-password" className="underline">בקשת קישור חדש</Link>}</p>}
      <p className="text-xs text-text-secondary">החלפת הסיסמה מנתקת את כל החיבורים הפעילים לחשבון.</p>
      <button disabled={busy} className={`${btnPrimary} w-full`}>שמירת הסיסמה</button>
    </form>
  );
}
