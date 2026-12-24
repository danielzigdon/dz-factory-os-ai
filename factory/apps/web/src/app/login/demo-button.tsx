"use client";
import { useState, useTransition } from "react";
import { btnPrimary, input } from "@/components/ui";
import { demoLoginAction, localLoginAction } from "./demo-actions";

export function DemoLoginButton() {
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const [role, setRole] = useState("manager");
  return (
    <div className="space-y-2 rounded-input border border-border p-3">
      <label className="block text-sm">
        להיכנס בתור
        <select className={`${input} mt-1 w-full`} value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="manager">מנהל</option>
          <option value="sales">מכירות</option>
          <option value="production_lead">מוביל ייצור</option>
          <option value="operator">מפעיל</option>
          <option value="quality">איכות</option>
          <option value="warehouse">מחסן ושילוח</option>
          <option value="finance">כספים</option>
          <option value="user_admin">ניהול הרשאות</option>
        </select>
      </label>
      <button type="button" disabled={pending} className={`${btnPrimary} w-full`}
        onClick={() => start(async () => { const r = await demoLoginAction(role); if (r && !r.ok) setFailed(true); })}>
        כניסה מהירה לדמו
      </button>
      <p className="text-xs text-text-secondary">גרסת דמו בלבד: נתונים סינתטיים, ללא סיסמה וללא קוד.</p>
      {failed && <p role="alert" className="text-sm text-danger">הכניסה המהירה לא זמינה כרגע.</p>}
    </div>
  );
}

/** LOCAL-RUN-01: one-click sign-in for the owner on their own computer. */
export function LocalLoginButton() {
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  return (
    <div className="space-y-2">
      <button type="button" disabled={pending} className={`${btnPrimary} w-full`}
        onClick={() => start(async () => { const r = await localLoginAction(); if (r && !r.ok) setFailed(true); })}>
        כניסה
      </button>
      <p className="text-xs text-text-secondary">המערכת פועלת רק על המחשב הזה.</p>
      {failed && <p role="alert" className="text-sm text-danger">הכניסה לא הצליחה. סגרו ופתחו את המערכת מחדש מהאייקון.</p>}
    </div>
  );
}
