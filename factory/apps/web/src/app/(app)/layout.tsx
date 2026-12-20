import Link from "next/link";
import { LogOut } from "lucide-react";
import { requireActor } from "@/lib/session";
import { ROLE_LABEL } from "@/lib/labels";
import { DemoBadge } from "@/components/ui";
import { logoutAction } from "./actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:p-2">דילוג לתוכן</a>
      <header className="flex flex-wrap items-center gap-3 border-b border-border bg-surface px-4 py-3">
        <Link href="/leads" className="text-lg font-bold">Yuval Control</Link>
        <DemoBadge />
        <nav aria-label="ניווט ראשי" className="flex gap-3 text-sm">
          <Link href="/leads" className="underline-offset-4 hover:underline">פניות</Link>
        </nav>
        <div className="ms-auto flex items-center gap-3 text-sm">
          <span>{actor.name} · {ROLE_LABEL[actor.role] ?? actor.role}</span>
          <form action={logoutAction}>
            <button className="inline-flex min-h-11 items-center gap-1 rounded-input px-3 hover:bg-surface-raised" aria-label="התנתקות">
              <LogOut aria-hidden size={16} /> יציאה
            </button>
          </form>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl p-4">{children}</main>
    </div>
  );
}
