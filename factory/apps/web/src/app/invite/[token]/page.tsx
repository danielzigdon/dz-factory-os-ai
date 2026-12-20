import { DemoBadge } from "@/components/ui";
import { AcceptForm } from "./form";

export const metadata = { referrer: "no-referrer" };

/** A-02: invitation acceptance. The token is checked on submit; only its hash is stored. */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">הצטרפות ל־Yuval Control</h1>
        <DemoBadge />
      </div>
      <AcceptForm token={token.slice(0, 200)} />
      <p className="text-xs text-text-secondary">תפקידי ניהול יתבקשו להגדיר אימות דו־שלבי בכניסה הראשונה.</p>
    </main>
  );
}
