import Link from "next/link";
import { requireActor } from "@/lib/session";
import { AT_RISK_DAYS, listOrders } from "@/server/mirror";
import { fmtDay } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";

const FILTERS = [{ key: "open", label: "פתוחות" }, { key: "risk", label: "בסיכון" }, { key: "all", label: "הכול" }] as const;

/** S08 orders and deliveries: ordered / good / shipped / invoiced / remaining (UAT 6). Read-only mirror. */
export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const actor = await requireActor();
  const { f } = await searchParams;
  const filter = (FILTERS.find((x) => x.key === f)?.key ?? "open") as "open" | "risk" | "all";
  const rows = await listOrders(actor, filter);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">הזמנות ואספקות</h1>
      <nav aria-label="סינון הזמנות" className="flex flex-wrap gap-2">
        {FILTERS.map((x) => (
          <Link key={x.key} href={`/orders?f=${x.key}`} aria-current={x.key === filter ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-input border px-3 text-sm ${x.key === filter ? "border-primary bg-surface-raised font-semibold" : "border-border"}`}>{x.label}</Link>
        ))}
      </nav>
      <p className="text-xs text-text-secondary">נתוני Priority לקריאה בלבד (סינתטיים). &quot;בסיכון&quot; = מועד יעד בתוך {AT_RISK_DAYS} ימים או שעבר, ונותרה כמות לספק. ברירת מחדל, ממתין להחלטה.</p>
      {rows.length === 0 ? <Card><p className="text-sm text-text-secondary">אין הזמנות בתצוגה זו.</p></Card> : (
        <div className="relative overflow-x-auto rounded-card border border-border bg-surface" tabIndex={0} role="region" aria-label="רשימת הזמנות">
          <table className="w-full min-w-[46rem] text-sm">
            <thead><tr className="text-text-secondary">
              <th scope="col" className="p-2 text-start">הזמנה</th><th scope="col" className="p-2 text-start">לקוח</th><th scope="col" className="p-2 text-start">יעד</th>
              <th scope="col" className="p-2 text-start">הוזמן</th><th scope="col" className="p-2 text-start">תקין</th><th scope="col" className="p-2 text-start">נשלח</th><th scope="col" className="p-2 text-start">חויב</th><th scope="col" className="p-2 text-start">נותר</th>
            </tr></thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id} className="border-t border-border">
                  <td className="p-2"><Link className="underline" href={`/orders/${o.id}`}>{o.priorityOrderId}</Link></td>
                  <td className="p-2">{o.customer?.legalName ?? "—"}</td>
                  <td className="p-2">{fmtDay(o.dueAt)} {o.progress.late ? <Pill tone="danger">באיחור</Pill> : o.progress.atRisk ? <Pill tone="warn">בסיכון</Pill> : null}</td>
                  <td className="p-2">{o.progress.ordered}</td><td className="p-2">{o.progress.good}</td><td className="p-2">{o.progress.shipped}</td><td className="p-2">{o.progress.invoiced}</td>
                  <td className="p-2 font-semibold">{o.progress.remaining}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
