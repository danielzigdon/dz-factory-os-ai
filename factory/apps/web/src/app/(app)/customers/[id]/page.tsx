import Link from "next/link";
import { notFound } from "next/navigation";
import { LEAD_STATUS_LABEL, OPP_STAGE_LABEL, QUOTE_STATUS_LABEL, type LeadStatus, type OppStage, type QuoteStatus } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { getCustomer } from "@/server/mirror";
import { HttpError } from "@/server/errors";
import { fmtDate, fmtDay, fmtMoney, SOURCE_LABEL } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";

/** S03 customer card: contact details, Priority link, open actions, internal quotes, order history and interactions. */
export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  let c;
  try { c = await getCustomer(actor, id); } catch (e) {
    if (e instanceof HttpError && (e.status === 403 || e.status === 400)) notFound();
    throw e;
  }
  return (
    <div className="space-y-4">
      <Link href="/customers" className="text-sm underline">חזרה ללקוחות</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{c.legalName}</h1>
        {c.priorityCustomerId ? <Pill tone="info">Priority {c.priorityCustomerId}</Pill> : <Pill tone="warn">לא מקושר ל-Priority</Pill>}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-2">
          <h2 className="font-semibold">פרטים</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-text-secondary">עיר</dt><dd>{c.city ?? "—"}</dd>
            <dt className="text-text-secondary">טלפון</dt><dd dir="ltr" className="text-end">{c.phoneNormalized ?? "—"}</dd>
            <dt className="text-text-secondary">אימייל</dt><dd dir="ltr" className="text-end">{c.emailNormalized ?? "—"}</dd>
            <dt className="text-text-secondary">ח.פ.</dt><dd dir="ltr" className="text-end">{c.businessId ?? "—"}</dd>
            <dt className="text-text-secondary">סונכרן לאחרונה</dt><dd>{fmtDate(c.lastSyncedAt)}</dd>
          </dl>
          {c.contacts.length > 0 && (
            <ul className="space-y-1 text-sm">{c.contacts.map((x) => <li key={x.id}>{x.name}{x.role ? ` · ${x.role}` : ""}</li>)}</ul>
          )}
        </Card>
        <Card className="space-y-2">
          <h2 className="font-semibold">פניות והזדמנויות</h2>
          {c.leads.length === 0 ? <p className="text-sm text-text-secondary">אין פניות מקושרות.</p> : (
            <ul className="space-y-1 text-sm">
              {c.leads.map((l) => (
                <li key={l.id} className="flex flex-wrap gap-2">
                  <Link className="underline" href={`/leads/${l.id}`}>{l.contactName}</Link>
                  <span className="text-text-secondary">{SOURCE_LABEL[l.source] ?? l.source} · {fmtDay(l.createdAt)} · {LEAD_STATUS_LABEL[l.status as LeadStatus] ?? l.status}</span>
                  {l.opportunity && <Link className="underline" href={`/opportunities/${l.opportunity.id}`}>הזדמנות: {OPP_STAGE_LABEL[l.opportunity.stage as OppStage]}</Link>}
                </li>
              ))}
            </ul>
          )}
          {c.quotes.length > 0 && (
            <>
              <h3 className="pt-2 text-sm font-semibold">הצעות מ-Priority (לקריאה בלבד)</h3>
              <ul className="space-y-1 text-sm">{c.quotes.map((q) => <li key={q.id}>{q.priorityQuoteId} · גרסה {q.externalVersion} · {QUOTE_STATUS_LABEL[q.status as QuoteStatus] ?? q.status}</li>)}</ul>
            </>
          )}
        </Card>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-2">
          <h2 className="font-semibold">פעולות פתוחות</h2>
          {c.nextAction ? (
            <p className="text-sm"><span className="font-semibold">הפעולה הבאה: </span>
              <Link className="underline" href={`/leads/${c.nextAction.leadId}`}>{c.nextAction.title}</Link>
              <span className="text-text-secondary"> · {c.nextAction.dueAt ? `עד ${fmtDate(c.nextAction.dueAt)}` : "ללא מועד"}</span></p>
          ) : <p className="text-sm text-text-secondary">אין פעולות פתוחות.</p>}
          {c.openTasks.length > 1 && (
            <ul className="space-y-1 text-sm">{c.openTasks.slice(1).map((t) => (
              <li key={t.id}><Link className="underline" href={`/leads/${t.leadId}`}>{t.title}</Link>
                <span className="text-text-secondary"> · {t.dueAt ? `עד ${fmtDate(t.dueAt)}` : "ללא מועד"}</span></li>
            ))}</ul>
          )}
        </Card>
        <Card className="space-y-2">
          <h2 className="font-semibold">היסטוריית הצעות פנימיות</h2>
          {c.internalQuotes.length === 0 ? <p className="text-sm text-text-secondary">אין הצעות פנימיות.</p> : (
            <ul className="space-y-1 text-sm">{c.internalQuotes.map((q) => (
              <li key={q.id} className="flex flex-wrap gap-2">
                {q.opportunityId ? <Link className="underline" href={`/opportunities/${q.opportunityId}`}>גרסה {q.version ?? "—"}</Link> : <span>גרסה {q.version ?? "—"}</span>}
                <span className="text-text-secondary">{fmtDay(q.createdAt)} · {QUOTE_STATUS_LABEL[q.status as QuoteStatus] ?? q.status}{q.net != null ? ` · לפני מע״מ ${fmtMoney(q.net)}` : ""}</span>
              </li>
            ))}</ul>
          )}
        </Card>
      </div>
      {c.orders && (
        <Card className="space-y-2">
          <h2 className="font-semibold">היסטוריית הזמנות</h2>
          {c.orders.length === 0 ? <p className="text-sm text-text-secondary">אין הזמנות.</p> : (
            <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="היסטוריית הזמנות">
              <table className="w-full min-w-[34rem] text-sm">
                <thead><tr className="text-text-secondary"><th scope="col" className="p-2 text-start">הזמנה</th><th scope="col" className="p-2 text-start">תאריך</th><th scope="col" className="p-2 text-start">יעד</th><th scope="col" className="p-2 text-start">סכום</th><th scope="col" className="p-2 text-start">נותר לספק</th></tr></thead>
                <tbody>
                  {c.orders.map((o) => (
                    <tr key={o.id} className="border-t border-border">
                      <td className="p-2"><Link className="underline" href={`/orders/${o.id}`}>{o.priorityOrderId}</Link></td>
                      <td className="p-2">{fmtDay(o.orderedAt)}</td><td className="p-2">{fmtDay(o.dueAt)}</td><td className="p-2">{fmtMoney(o.total)}</td>
                      <td className="p-2">{o.progress.remaining}{o.progress.late ? " · באיחור" : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {c.interactions.length > 0 && (
        <Card className="space-y-2">
          <h2 className="font-semibold">אינטראקציות</h2>
          <ol className="space-y-1 text-sm">{c.interactions.map((i) => <li key={i.id}><span className="text-text-secondary">{fmtDate(i.at)}</span> {i.summary}</li>)}</ol>
        </Card>
      )}
    </div>
  );
}
