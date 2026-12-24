import Link from "next/link";
import { redirect } from "next/navigation";
import { Bell, LogOut } from "lucide-react";
import { grantFor } from "@yc/domain";
import { unreadCount } from "@/server/notifications";
import { requireActor } from "@/lib/session";
import { ROLE_LABEL } from "@/lib/labels";
import { DemoBadge } from "@/components/ui";
import { logoutAction } from "./actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  if (actor.role === "tv") redirect("/board");
  const unread = await unreadCount(actor);
  const can = (r: Parameters<typeof grantFor>[1], a: Parameters<typeof grantFor>[2]) => !!grantFor(actor.role, r, a);
  const home = can("leads", "read") ? "/dashboard" : can("production", "read") || can("stock", "read") ? "/floor" : can("orders", "read") ? "/orders" : "/users";
  const nav = [
    { href: "/dashboard", label: "לוח בקרה", show: can("leads", "read") },
    { href: "/leads", label: "פניות", show: can("leads", "read") },
    { href: "/tasks", label: "משימות", show: can("tasks", "read") },
    { href: "/customers", label: "לקוחות", show: can("customers", "read") },
    { href: "/opportunities", label: "הזדמנויות", show: can("quotes", "read") },
    { href: "/approvals", label: "אישורים", show: can("approvals", "decide") },
    { href: "/orders", label: "הזמנות", show: can("orders", "read") },
    { href: "/work-orders", label: "פקודות עבודה", show: can("work_orders", "read") },
    { href: "/floor", label: "עמדת סריקה", show: can("production", "read") || can("stock", "read") || can("quality", "read") },
    { href: "/assistant", label: "עוזרת תפעולית", show: can("assistant", "read") },
    { href: "/stock", label: "מלאי אבקה", show: can("stock", "read") },
    { href: "/spare-parts", label: "חלקי חילוף", show: can("spare_parts", "read") },
    { href: "/supplier-prices", label: "מחירוני ספקים", show: can("supplier_prices", "read") },
    { href: "/costs", label: "עלויות ורווחיות", show: can("cost", "read") },
    { href: "/reports", label: "דוחות", show: can("reports", "read") },
    { href: "/integration", label: "אינטגרציה", show: can("integration", "read") },
    { href: "/import", label: "ייבוא מ-Excel", show: can("imports", "write") },
    { href: "/users", label: "משתמשים", show: can("users", "read") },
    { href: "/absence", label: "היעדרות", show: can("delegations", "create") },
    { href: "/settings", label: "הגדרות", show: can("settings", "read") },
  ].filter((n) => n.show);
  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:p-2">דילוג לתוכן</a>
      <header className="flex flex-wrap items-center gap-3 border-b border-border bg-surface px-4 py-3">
        <Link href={home} className="text-lg font-bold">Yuval Control</Link>
        <DemoBadge />
        <nav aria-label="ניווט ראשי" className="order-last flex w-full flex-wrap gap-x-4 text-sm">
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
              <LogOut aria-hidden size={16} /> התנתקות
            </button>
          </form>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl p-4">{children}</main>
    </div>
  );
}
