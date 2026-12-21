import Link from "next/link";
import { DemoBadge } from "@/components/ui";
import { ResetForm } from "./form";

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams;
  const usable = !!token && !error;
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">בחירת סיסמה חדשה</h1>
        <DemoBadge />
      </div>
      {usable ? <ResetForm token={token} /> : (
        <p role="alert" className="text-sm text-danger">הקישור אינו בתוקף: פג תוקפו או שכבר נעשה בו שימוש. <Link href="/forgot-password" className="underline">בקשת קישור חדש</Link></p>
      )}
      <Link href="/login" className="text-sm underline">חזרה לכניסה</Link>
    </main>
  );
}
