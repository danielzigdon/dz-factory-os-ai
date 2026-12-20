import Link from "next/link";
import { Bell, LogOut } from "lucide-react";
import { grantFor } from "@yc/domain";
import { unreadCount } from "@/server/notifications";
import { requireActor } from "@/lib/session";
import { ROLE_LABEL } from "@/lib/labels";
import { DemoBadge } from "@/components/ui";
import { logoutAction } from "./actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  const unread = await unreadCount(actor);
  const nav = [
    { href: "/dashboard", label: "לוח בקרה" }, { href: "/leads", label: "פניות" }, { href: "/tasks", label: "משימות" },
    ...(grantFor(actor.role, "quotes", "read") ? [{ href: "/opportunities", label: "הזדמנויות" }] : []),
    ...(grantFor(actor.role, "approvals", "decide") ? [{ href: "/approvals", label: "אישורים" }] : []),
    ...(grantFor(actor.role, "delegations", "create") ? [{ href: "/absence", label: "היעדרות" }] : []),
  ];
  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:p-2">דילוג לתוכן</a>
      <header className="flex flex-wrap items-center gap-3 border-b border-border bg-surface px-4 py-3">
        <Link href="/dashboard" className="text-lg font-bold">Yuval Control</Link>
        <DemoBadge />
        <nav aria-label="ניווט ראשי" className="flex flex-wrap gap-x-3 text-sm">
          {nav.map((n) => <Link key={n.href} href={n.href} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{n.label}</Link>)}
        </nav>
        <div className="ms-auto flex items-center gap-3 text-sm">
          <Link href="/notifications" className="relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-input hover:bg-surface-raised" aria-label={unread ? `התראות, ${unread} חדשות` : "התראות"}>
            <Bell aria-hidden size={18} />
            {unread > 0 && <span className="absolute -top-0.5 end-0 rounded-full bg-danger px-1.5 text-xs text-bg">{unread}</span>}
          </Link>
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
