import { input } from "@/components/ui";

export function ReauthField() {
  return <label className="text-sm">קוד אימות נוסף
    <input name="reauthCode" required inputMode="numeric" pattern="[0-9]{6}" minLength={6} maxLength={6}
      autoComplete="one-time-code" dir="ltr" className={input} />
  </label>;
}
