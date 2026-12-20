import Link from "next/link";
import { notFound } from "next/navigation";
import { QUOTE_STATUS_LABEL, type QuoteStatus } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { getOrder } from "@/server/mirror";
import { HttpError } from "@/server/errors";
import { fmtDate, fmtDay, fmtMoney } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";

/** S08 order card: lines, work orders, delivery notes and invoices from the mirror (UAT 6). */
export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  let o;
  try { o = await getOrder(actor, id); } catch (e) {
    if (e instanceof HttpError && (e.status === 403 || e.status === 400)) notFound();
    throw e;
  }
  const p = o.progress;
  const stats = [["הוזמן", p.ordered], ["יוצר", p.produced], ["תקין", p.good], ["נשלח", p.shipped], ["חויב", p.invoiced], ["נותר לספק", p.remaining]] as const;
  return (
    <div className="space-y-4">
      <Link href="/orders" className="text-sm underline">חזרה להזמנות</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">הזמנה {o.priorityOrderId}</h1>
        <Pill>{o.status}</Pill>
        {p.late ? <Pill tone="danger">באיחור</Pill> : p.atRisk ? <Pill tone="warn">בסיכון</Pill> : null}
      </div>
      <p className="text-sm">
        {o.customer ? <Link className="underline" href={`/customers/${o.customer.id}`}>{o.customer.legalName}</Link> : "—"} · הוזמנה {fmtDay(o.orderedAt)} · יעד {fmtDay(o.dueAt)} · {fmtMoney(o.total)} לפני מע״מ
        {o.quote && <> · הצעה {o.quote.opportunityId ? <Link className="underline" href={`/opportunities/${o.quote.opportunityId}`}>{o.quote.priorityQuoteId}</Link> : o.quote.priorityQuoteId} ({QUOTE_STATUS_LABEL[o.quote.status as QuoteStatus]})</>}
      </p>
      <dl className="grid grid-cols-3 gap-2 md:grid-cols-6">
        {stats.map(([k, v]) => (
          <div key={k} className="rounded-card border border-border bg-surface p-3"><dt className="text-xs text-text-secondary">{k}</dt><dd className="text-2xl font-bold">{v}</dd></div>
        ))}
      </dl>
      <Card className="space-y-2">
        <h2 className="font-semibold">שורות</h2>
        <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="שורות ההזמנה">
          <table className="w-full min-w-[32rem] text-sm">
            <thead><tr className="text-text-secondary"><th scope="col" className="p-2 text-start">#</th><th scope="col" className="p-2 text-start">פריט</th><th scope="col" className="p-2 text-start">RAL</th><th scope="col" className="p-2 text-start">כמות</th><th scope="col" className="p-2 text-start">נשלח</th><th scope="col" className="p-2 text-start">חויב</th></tr></thead>
            <tbody>{o.lines.map((l) => (
              <tr key={l.id} className="border-t border-border"><td className="p-2">{l.lineNo}</td><td className="p-2">{l.item?.description ?? "—"}</td><td className="p-2" dir="ltr">{l.ral ?? "—"}</td><td className="p-2">{l.qty}</td><td className="p-2">{l.shippedQty}</td><td className="p-2">{l.invoicedQty}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="space-y-2">
          <h2 className="font-semibold">פקודות עבודה</h2>
          <ul className="space-y-1 text-sm">{o.workOrders.map((w) => <li key={w.id}>{w.priorityWoId} · {w.status} · {w.producedQty}/{w.plannedQty} (תקין {w.goodQty}){w.station ? ` · ${w.station}` : ""}</li>)}</ul>
        </Card>
        <Card className="space-y-2">
          <h2 className="font-semibold">תעודות משלוח</h2>
          {o.shipments.length === 0 ? <p className="text-sm text-text-secondary">טרם נשלח.</p> : <ul className="space-y-1 text-sm">{o.shipments.map((s) => <li key={s.id}>{s.priorityDeliveryId} · {s.shippedQty} יח׳ · {fmtDay(s.shippedAt)}</li>)}</ul>}
        </Card>
        <Card className="space-y-2">
          <h2 className="font-semibold">חשבוניות</h2>
          {o.invoices.length === 0 ? <p className="text-sm text-text-secondary">טרם חויב.</p> : <ul className="space-y-1 text-sm">{o.invoices.map((i) => <li key={i.id}>{i.priorityInvoiceId} · {i.invoicedQty} יח׳ · {fmtMoney(i.total)}</li>)}</ul>}
        </Card>
      </div>
      <p className="text-xs text-text-secondary">מקור: מראה Priority (סינתטית), סונכרן {fmtDate(o.lastSyncedAt)}. לא ניתן לערוך כאן.</p>
    </div>
  );
}
