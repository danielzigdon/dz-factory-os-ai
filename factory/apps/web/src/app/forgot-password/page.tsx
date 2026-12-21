import Link from "next/link";
import { DemoBadge } from "@/components/ui";
import { ForgotForm } from "./form";

export default function ForgotPasswordPage() {
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">איפוס סיסמה</h1>
        <DemoBadge />
      </div>
      <p className="text-sm">הזינו את האימייל של החשבון. אם הוא קיים, יישלח אליו קישור לאיפוס שתקף ל־30 דקות ולשימוש אחד.</p>
      <ForgotForm />
      <Link href="/login" className="text-sm underline">חזרה לכניסה</Link>
    </main>
  );
}
