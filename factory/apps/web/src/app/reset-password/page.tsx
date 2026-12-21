import Link from "next/link";
import { DemoBadge } from "@/components/ui";
import { ResetForm } from "./form";

// The token arrives in the URL fragment (#token=…), which never reaches the server; the form reads it.
export default function ResetPasswordPage() {
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">בחירת סיסמה חדשה</h1>
        <DemoBadge />
      </div>
      <ResetForm />
      <Link href="/login" className="text-sm underline">חזרה לכניסה</Link>
    </main>
  );
}
