import Link from "next/link";
import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { getReports, REPORT_PERIODS, type Metric } from "@/server/reports";
import { ACTUAL_GAP_LABEL, fmtDay, fmtMoney } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";

const fmtMin = (m: number) => (m < 60 ? `${m} דק׳` : `${Math.floor(m / 60)} שע׳ ${m % 60} דק׳`);
const show = (m: Metric) => (m.value === null ? "אין נתונים" : m.unit === "%" ? `${m.value}%` : m.unit === "days" ? `${m.value} ימים` : fmtMin(m.value));

/** S10 reports. A missing figure reads "אין נתונים", never 0; each figure shows its basis, coverage and source. */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const actor = await requireActor();
  if (!grantFor(actor.role, "reports", "read")) notFound();
  const asked = Number((await searchParams).days ?? 90);
  const days = (REPORT_PERIODS as readonly number[]).includes(asked) ? asked : 90;
  const r = await getReports(actor, new Date(), days);
  const max = Math.max(1, ...r.funnel.map((f) => f.value));
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">דוחות</h1>
      <nav aria-label="תקופת הדוח" className="flex flex-wrap gap-2 text-sm">
        {REPORT_PERIODS.map((p) => <Link key={p} href={`/reports?days=${p}`} aria-current={p === days ? "page" : undefined}
          className={p === days ? "font-semibold underline" : "underline"}>{p} יום</Link>)}
      </nav>
      <p className="text-sm text-text-secondary">תקופה: {fmtDay(r.since)} עד היום ({r.days} יום). נתוני הדגמה.</p>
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
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3" aria-label="מדדים">
        {r.metrics.map((m) => (
          <li key={m.key}><Card className="h-full space-y-1">
            <span className="block text-sm text-text-secondary">{m.label}</span>
            <span className="block text-3xl font-bold">{show(m)}</span>
            {m.numerator !== null && m.denominator > 0 && <span className="block text-xs">{m.numerator} מתוך {m.denominator}</span>}
            <span className="block text-xs text-text-secondary">כיסוי: {m.counted} מתוך {m.eligible}</span>
            <details className="text-xs text-text-secondary"><summary className="cursor-pointer">איך מחושב</summary><p>{m.basis}</p><p>מקור: {m.source}</p></details>
          </Card></li>
        ))}
        {r.marginVisible && <li><Card className="h-full space-y-1">
          <span className="block text-sm text-text-secondary">רווחיות צפויה בעסקאות שנסגרו</span>
          <span className="block text-3xl font-bold">{r.expectedMarginPct == null ? "אין נתונים" : `${r.expectedMarginPct}%`}</span>
          <span className="block text-xs text-text-secondary">כיסוי: {r.expectedCounted} מתוך {r.expectedEligible} · מקור: הצעות מחיר מקומיות</span>
        </Card></li>}
      </ul>
      {r.marginVisible && <Card className="space-y-2">
        <h2 className="font-semibold">רווח צפוי מול בפועל לפי הזמנה</h2>
        {r.marginCompare.length === 0 ? <p className="text-sm text-text-secondary">אין הזמנות מקושרות להצעה בתקופה.</p> : (
          <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="רווח צפוי מול בפועל">
            <table className="w-full min-w-[36rem] text-sm">
              <thead><tr className="text-text-secondary">{["הזמנה", "לקוח", "צפוי", "בפועל", "הערה"].map((x) => <th key={x} scope="col" className="p-2 text-start">{x}</th>)}</tr></thead>
              <tbody>{r.marginCompare.map((m) => <tr key={m.orderNo} className="border-t border-border">
                <td className="p-2" dir="ltr">{m.orderNo}</td><td className="p-2">{m.customer ?? "—"}</td>
                <td className="p-2">{m.expectedPct === null ? "אין נתונים" : `${m.expectedPct}%`}</td>
                <td className="p-2">{m.actualPct === null ? "לא אומת" : `${m.actualPct}%`}</td>
                <td className="p-2">{m.gap && <Pill tone="warn">{ACTUAL_GAP_LABEL[m.gap]}</Pill>}
                  {m.partialBilled !== null && <span className="block text-xs">חויב עד כה {fmtMoney(m.partialBilled)}</span>}
                  {m.pendingCost && <span className="block text-xs">גרסת עלות חדשה ממתינה לאישור</span>}</td>
              </tr>)}</tbody>
            </table>
          </div>
        )}
      </Card>}
    </div>
  );
}
