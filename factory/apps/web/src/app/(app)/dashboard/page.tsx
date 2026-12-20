import Link from "next/link";
import { redirect } from "next/navigation";
import { requireActor } from "@/lib/session";
import { getDashboard } from "@/server/dashboard";
import { pendingApprovals, winRateBySource } from "@/server/quotes";
import { listOrders } from "@/server/mirror";
import { integrationOverview } from "@/server/integration";
import { getReports } from "@/server/reports";
import { grantFor } from "@yc/domain";
import { SOURCE_LABEL } from "@/lib/labels";
import { Card } from "@/components/ui";

function Stat({ label, value, href, tone }: { label: string; value: number; href: string; tone?: "warn" | "danger" }) {
  const c = tone === "danger" && value > 0 ? "text-danger" : tone === "warn" && value > 0 ? "text-warning" : "";
  return (
    <Link href={href} className="block rounded-card border border-border bg-surface p-4 hover:bg-surface-raised">
      <span className="block text-sm text-text-secondary">{label}</span>
      <span className={`block text-3xl font-bold ${c}`}>{value.toLocaleString("he-IL")}</span>
    </Link>
  );
}

/** S01, CRM widgets only (A-08). */
export default async function DashboardPage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "leads", "read")) {
    if (grantFor(actor.role, "production", "read") || grantFor(actor.role, "stock", "read") || grantFor(actor.role, "quality", "read")) redirect("/floor");
    if (grantFor(actor.role, "orders", "read")) redirect("/orders");
    if (grantFor(actor.role, "users", "read")) redirect("/users");
    redirect("/login");
  }
  const d = await getDashboard(actor);
  const max = Math.max(1, ...d.bySource.map((x) => x.count));
  const [win, approvals] = await Promise.all([winRateBySource(actor), pendingApprovals(actor)]);
  const canApprove = !!grantFor(actor.role, "approvals", "decide");
  // A-08 Sprint 4 widgets: orders at risk, sync success, expected profitability (each only with its permission).
  const [risk, sync, rep] = await Promise.all([
    grantFor(actor.role, "orders", "read") ? listOrders(actor, "risk") : null,
    grantFor(actor.role, "integration", "read") ? integrationOverview(actor) : null,
    grantFor(actor.role, "reports", "read") && grantFor(actor.role, "margin", "read") ? getReports(actor) : null,
  ]);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">לוח בקרה</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="פניות חדשות היום" value={d.newToday} href="/leads?f=all" />
        <Stat label="פניות פתוחות" value={d.open} href="/leads?f=open" />
        <Stat label="ללא אחראי" value={d.unassigned} href="/leads?f=unassigned" tone="warn" />
        <Stat label="חרגו מ-SLA" value={d.slaOverdue} href="/leads?f=open" tone="danger" />
        <Stat label="לבדיקת כפילות" value={d.review} href="/leads?f=review" tone="warn" />
        <Stat label="המשימות שלי" value={d.myTasks} href="/tasks" />
        <Stat label="משימות באיחור" value={d.overdueTasks} href="/tasks" tone="danger" />
        {canApprove && <Stat label="הצעות ממתינות לאישור" value={approvals.length} href="/approvals" tone="warn" />}
        {risk && <Stat label="הזמנות בסיכון" value={risk.length} href="/orders?f=risk" tone="danger" />}
        {sync && <Stat label="תקלות סנכרון פתוחות" value={sync.errors.length} href="/integration" tone="warn" />}
      </div>
      <Card className="space-y-2">
        <h2 className="font-semibold">פניות לפי מקור, 30 ימים</h2>
        {d.bySource.length === 0 ? <p className="text-sm text-text-secondary">אין פניות בתקופה.</p> : (
          <ul className="space-y-2">
            {d.bySource.map((s) => (
              <li key={s.source} className="grid grid-cols-[6rem_1fr_3rem] items-center gap-2 text-sm">
                <span>{SOURCE_LABEL[s.source] ?? s.source}</span>
                <span className="h-3 rounded-full bg-primary" style={{ width: `${(s.count / max) * 100}%` }} aria-hidden />
                <span className="text-end">{s.count.toLocaleString("he-IL")}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="space-y-2">
        <h2 className="font-semibold">שיעור זכייה לפי מקור</h2>
        {win.length === 0 ? <p className="text-sm text-text-secondary">אין עדיין הזדמנויות סגורות.</p> : (
          <ul className="space-y-2">
            {win.map((w) => (
              <li key={w.source} className="grid grid-cols-[6rem_1fr_7rem] items-center gap-2 text-sm">
                <span>{SOURCE_LABEL[w.source] ?? w.source}</span>
                <span className="h-3 rounded-full bg-success" style={{ width: `${w.rate}%` }} aria-hidden />
                <span className="text-end">{w.rate}% ({w.won}/{w.won + w.lost})</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {(sync || rep) && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {sync && <Card><Link href="/integration" className="block"><span className="block text-sm text-text-secondary">הצלחת סנכרון Priority, 24 שעות</span><span className="block text-3xl font-bold">{sync.successRate == null ? "—" : `${sync.successRate}%`}</span></Link></Card>}
          {rep && <Card><Link href="/reports" className="block"><span className="block text-sm text-text-secondary">רווחיות צפויה, עסקאות שנסגרו (90 יום)</span><span className="block text-3xl font-bold">{rep.expectedMarginPct == null ? "—" : `${rep.expectedMarginPct}%`}</span></Link></Card>}
        </div>
      )}
      <p className="text-xs text-text-secondary">שעות פעילות וספי SLA (30/60 דקות) הם ברירת מחדל, ממתין להחלטה (Q-02, Q-03).</p>
    </div>
  );
}
