import { MfaSetup } from "./setup";

export default function MfaSetupPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">הגדרת אימות דו־שלבי</h1>
      <p className="text-text-secondary">לתפקיד שלך נדרש אימות דו־שלבי (TOTP) לפני שימוש במערכת.</p>
      <MfaSetup />
    </main>
  );
}
