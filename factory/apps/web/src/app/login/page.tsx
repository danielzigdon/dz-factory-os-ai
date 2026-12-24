import Link from "next/link";
import { LoginForm } from "./form";
import { DemoBadge } from "@/components/ui";
import { localSingleUser, previewDemoLogin } from "@/server/db-url";
import { DemoLoginButton, LocalLoginButton } from "./demo-button";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ enrolled?: string; invited?: string; reset?: string }> }) {
  const { enrolled, invited, reset } = await searchParams;
  if (localSingleUser(process.env)) return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-bold">כניסה ל־Yuval Control</h1>
      <LocalLoginButton />
    </main>
  );
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">כניסה ל־Yuval Control</h1>
        <DemoBadge />
      </div>
      {enrolled && <p role="status" className="rounded-input border border-success p-3 text-sm">האימות הדו־שלבי הופעל. התחברו עם הסיסמה והקוד מהאפליקציה.</p>}
      {invited && <p role="status" className="rounded-input border border-success p-3 text-sm">החשבון נוצר. התחברו עם האימייל והסיסמה שבחרתם.</p>}
      {reset && <p role="status" className="rounded-input border border-success p-3 text-sm">הסיסמה הוחלפה וכל החיבורים הקודמים נותקו. התחברו עם הסיסמה החדשה.</p>}
      {previewDemoLogin(process.env) && <DemoLoginButton />}
      <LoginForm />
      <Link href="/forgot-password" className="text-sm underline">שכחתי סיסמה</Link>
      <p className="text-xs text-text-secondary">הכניסה בהזמנה בלבד. אין הרשמה עצמית.</p>
    </main>
  );
}
