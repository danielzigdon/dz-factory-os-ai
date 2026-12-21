"use client";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { btnPrimary, input } from "@/components/ui";

// TC-AUTH-04: the same message whether or not the address exists; only a rate limit is reported differently.
export function ForgotForm() {
  const [state, setState] = useState<"idle" | "busy" | "sent" | "limited" | "failed">("idle");
  async function onSubmit(fd: FormData) {
    setState("busy");
    try {
      const r = await authClient.requestPasswordReset({ email: String(fd.get("email")), redirectTo: "/reset-password" });
      setState(r.error ? (r.error.status === 429 ? "limited" : "failed") : "sent");
    } catch {
      setState("failed");
    }
  }
  if (state === "sent") return <p role="status" className="rounded-input border border-success p-3 text-sm">אם הכתובת רשומה במערכת, נשלח אליה קישור לאיפוס. בסביבת ההדגמה ההודעה נשמרת בתיבה מקומית ואינה נשלחת בדוא״ל.</p>;
  return (
    <form action={onSubmit} className="space-y-4">
      <label className="block space-y-1"><span className="text-sm">אימייל</span>
        <input name="email" type="email" required autoComplete="username" dir="ltr" className={input} /></label>
      {state === "limited" && <p role="alert" className="text-sm text-danger">יותר מדי בקשות בזמן קצר. המתינו מעט ונסו שוב.</p>}
      {state === "failed" && <p role="alert" className="text-sm text-danger">הבקשה לא נשלחה. בדקו את החיבור ונסו שוב.</p>}
      <button disabled={state === "busy"} className={`${btnPrimary} w-full`}>שליחת קישור לאיפוס</button>
    </form>
  );
}
