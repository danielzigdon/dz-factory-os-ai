import { LoginForm } from "./form";
import { DemoBadge } from "@/components/ui";

export default function LoginPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">כניסה ל־Yuval Control</h1>
        <DemoBadge />
      </div>
      <LoginForm />
      <p className="text-xs text-text-secondary">הכניסה בהזמנה בלבד. אין הרשמה עצמית.</p>
    </main>
  );
}
