import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { getReports } from "@/server/reports";
import { Card } from "@/components/ui";

const fmtMin = (m: number | null) => (m == null ? "—" : m < 60 ? `${m} דק׳` : `${Math.floor(m / 60)} שע׳ ${m % 60} דק׳`);

/** S10 reports: funnel, win rate, handling and production times, expected margin (90 days). */
export default async function ReportsPage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "reports", "read")) notFound();
  const r = await getReports(actor);
  const max = Math.max(1, ...r.funnel.map((f) => f.value));
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">דוחות</h1>
      <p className="text-sm text-text-secondary">{r.days} הימים האחרונים. נתוני הדגמה.</p>
      <Card className="space-y-2">
        <h2 className="font-semibold">משפך מכירות</h2>
        <ul className="space-y-2">
          {r.funnel.map((f) => (
            <li key={f.key} className="grid grid-cols-[7rem_1fr_3rem] items-center gap-2 text-sm">
              <span>{f.label}</span>
              <span className="h-3 rounded-full bg-primary" style={{ width: `${Math.max(2, (f.value / max) * 100)}%` }} aria-hidden />
              <span className="text-end">{f.value.toLocaleString("he-IL")}</span>
            </li>
          ))}
        </ul>
      </Card>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4">
        <Card><span className="block text-sm text-text-secondary">שיעור סגירה</span><span className="block text-3xl font-bold">{r.winRate == null ? "—" : `${r.winRate}%`}</span></Card>
        <Card><span className="block text-sm text-text-secondary">זמן טיפול חציוני בפנייה</span><span className="block text-3xl font-bold">{fmtMin(r.medianHandleMinutes)}</span><span className="text-xs text-text-secondary">{r.handledCount} פניות</span></Card>
        <Card><span className="block text-sm text-text-secondary">זמן חציוני מהזמנה עד אספקה מלאה</span><span className="block text-3xl font-bold">{r.medianLeadDays == null ? "—" : `${r.medianLeadDays} ימים`}</span><span className="text-xs text-text-secondary">{r.deliveredOrders} הזמנות</span></Card>
        {r.marginVisible && <Card><span className="block text-sm text-text-secondary">רווחיות צפויה בעסקאות שנסגרו</span><span className="block text-3xl font-bold">{r.expectedMarginPct == null ? "—" : `${r.expectedMarginPct}%`}</span><span className="text-xs text-text-secondary">רווח בפועל: ממתין לנתוני ייצור</span></Card>}
      </div>
    </div>
  );
}
