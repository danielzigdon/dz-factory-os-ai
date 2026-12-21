"use client";
import { useEffect, useRef } from "react";
import { btnGhost, btnPrimary } from "@/components/ui";

/**
 * doc 26 §3: a screen that fails to load shows a Hebrew error with a retry. Server details are never shown;
 * only Next's reference code, so support can find the server log entry.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <div role="alert" className="space-y-3 py-6">
      <h1 ref={heading} tabIndex={-1} className="text-xl font-bold">לא הצלחנו לטעון את המסך</h1>
      <p>ייתכן שהחיבור נקטע או שהשרת לא זמין כרגע. שום פעולה לא נרשמה מהמסך הזה.</p>
      {error.digest && <p className="text-sm text-text-secondary">קוד לבירור: <span dir="ltr">{error.digest}</span></p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} onClick={() => reset()}>ניסיון חוזר</button>
        <a className={btnGhost} href="/">חזרה למסך הראשי</a>
      </div>
    </div>
  );
}
