import { LoginForm } from "./form";
import { DemoBadge } from "@/components/ui";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ enrolled?: string; invited?: string }> }) {
  const { enrolled, invited } = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">כניסה ל־Yuval Control</h1>
        <DemoBadge />
      </div>
      {enrolled && <p role="status" className="rounded-input border border-success p-3 text-sm">האימות הדו־שלבי הופעל. התחברו עם הסיסמה והקוד מהאפליקציה.</p>}
      {invited && <p role="status" className="rounded-input border border-success p-3 text-sm">החשבון נוצר. התחברו עם האימייל והסיסמה שבחרתם.</p>}
      <LoginForm />
      <p className="text-xs text-text-secondary">הכניסה בהזמנה בלבד. אין הרשמה עצמית.</p>
    </main>
  );
}
