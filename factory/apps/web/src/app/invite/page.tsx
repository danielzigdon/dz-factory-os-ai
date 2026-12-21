import { DemoBadge } from "@/components/ui";
import { AcceptForm } from "./form";

export const metadata = { referrer: "no-referrer" };

/**
 * A-02: invitation acceptance. The token travels only in the link's fragment (`/invite#token=…`), which browsers
 * never send to the server, so it stays out of request lines, proxy logs and Referer. It is checked on submit;
 * only its hash is stored.
 */
export default function InvitePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">הצטרפות ל־Yuval Control</h1>
        <DemoBadge />
      </div>
      <AcceptForm />
      <p className="text-xs text-text-secondary">תפקידי ניהול יתבקשו להגדיר אימות דו־שלבי בכניסה הראשונה.</p>
    </main>
  );
}
