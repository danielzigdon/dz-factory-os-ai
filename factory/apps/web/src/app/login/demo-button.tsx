"use client";
import { useState, useTransition } from "react";
import { btnPrimary } from "@/components/ui";
import { demoLoginAction } from "./demo-actions";

export function DemoLoginButton() {
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  return (
    <div className="space-y-2 rounded-input border border-border p-3">
      <button type="button" disabled={pending} className={`${btnPrimary} w-full`}
        onClick={() => start(async () => { const r = await demoLoginAction(); if (r && !r.ok) setFailed(true); })}>
        כניסה מהירה לדמו (מנהל)
      </button>
      <p className="text-xs text-text-secondary">גרסת דמו בלבד: נתונים סינתטיים, ללא סיסמה וללא קוד.</p>
      {failed && <p role="alert" className="text-sm text-danger">הכניסה המהירה לא זמינה כרגע.</p>}
    </div>
  );
}
