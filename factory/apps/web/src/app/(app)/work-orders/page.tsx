import Link from "next/link";
import { requireActor } from "@/lib/session";
import { listWorkOrders } from "@/server/mirror";
import { fmtDay } from "@/lib/labels";
import { Card } from "@/components/ui";

const STATUSES = ["מתוכננת", "בביצוע", "הסתיימה"];

/** S07 work orders, read from Priority. Planning is not written back (Q-15, pending decision). */
export default async function WorkOrdersPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const actor = await requireActor();
  const { s } = await searchParams;
  const status = STATUSES.includes(s ?? "") ? s : undefined;
  const rows = await listWorkOrders(actor, status);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">פקודות עבודה</h1>
      <nav aria-label="סינון לפי סטטוס" className="flex flex-wrap gap-2">
        {[undefined, ...STATUSES].map((x) => (
          <Link key={x ?? "all"} href={x ? `/work-orders?s=${encodeURIComponent(x)}` : "/work-orders"} aria-current={x === status ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-input border px-3 text-sm ${x === status ? "border-primary bg-surface-raised font-semibold" : "border-border"}`}>{x ?? "הכול"}</Link>
        ))}
      </nav>
      <p className="text-xs text-text-secondary">קריאה מ-Priority בלבד (נתונים סינתטיים). האם תכנון יכתב חזרה ל-Priority: ממתין להחלטה (Q-15).</p>
      {rows.length === 0 ? <Card><p className="text-sm text-text-secondary">אין פקודות עבודה.</p></Card> : (
        <div className="relative overflow-x-auto rounded-card border border-border bg-surface" tabIndex={0} role="region" aria-label="רשימת פקודות עבודה">
          <table className="w-full min-w-[46rem] text-sm">
            <thead><tr className="text-text-secondary">
              <th scope="col" className="p-2 text-start">פקודה</th><th scope="col" className="p-2 text-start">הזמנה / לקוח</th><th scope="col" className="p-2 text-start">פריט</th><th scope="col" className="p-2 text-start">גוון</th>
              <th scope="col" className="p-2 text-start">תחנה</th><th scope="col" className="p-2 text-start">יוצר / מתוכנן</th><th scope="col" className="p-2 text-start">סטטוס</th><th scope="col" className="p-2 text-start">תכנון</th>
            </tr></thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.id} className="border-t border-border">
                  <td className="p-2">{w.priorityWoId}</td>
                  <td className="p-2">{w.order ? <Link className="underline" href={`/orders/${w.order.id}`}>{w.order.priorityOrderId}</Link> : "—"} {w.order?.customer?.legalName ?? ""}</td>
                  <td className="p-2">{w.item?.description ?? "—"}</td><td className="p-2" dir="ltr">{w.ral ?? "—"}</td><td className="p-2">{w.station ?? "—"}</td>
                  <td className="p-2">{w.producedQty}/{w.plannedQty}</td><td className="p-2">{w.status}</td><td className="p-2">{fmtDay(w.plannedStart)}–{fmtDay(w.plannedEnd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
