import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { integrationOverview } from "@/server/integration";
import { ENTITY_LABEL, fmtDate, RUN_STATUS_LABEL, TRIGGER_LABEL } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";
import { RetryButton, SyncNowButton } from "../ops/forms";

const MAPPING = [
  ["לקוחות", "CUSTOMERS", "customers", "שם, עיר, מספר לקוח"],
  ["הזמנות ושורות", "ORDERS / ORDERITEMS", "orders, order_lines", "סטטוס, יעד, כמויות"],
  ["פקודות עבודה", "SERNUMBERS", "work_orders", "כמות מתוכננת, יוצר, תקין, תחנה"],
  ["תעודות משלוח", "DOCUMENTS_D", "shipments", "כמות שנשלחה, תאריך"],
  ["חשבוניות", "AINVOICES", "invoices", "כמות, סכום"],
  ["הצעות מחיר", "CPROF", "quotes (origin=priority)", "גרסה, סכום, שורות"],
] as const;

/** S12 integration center: sync log, failures, field mapping and limited manual retry (AC4.4). */
export default async function IntegrationPage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "integration", "read")) notFound();
  const o = await integrationOverview(actor);
  const canAct = !!grantFor(actor.role, "integration", "update");
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">מרכז אינטגרציה</h1>
      <p className="text-sm text-warning">מצב הדגמה: מתאם Priority מדומה, קריאה בלבד. אין חיבור ל-Priority ואין כתיבה אליו.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card><span className="block text-sm text-text-secondary">הצלחת סנכרון, 24 שעות</span><span className="block text-3xl font-bold">{o.successRate == null ? "—" : `${o.successRate}%`}</span><span className="text-xs text-text-secondary">{o.runs24h} הרצות</span></Card>
        <Card><span className="block text-sm text-text-secondary">תקלות פתוחות</span><span className={`block text-3xl font-bold ${o.errors.length ? "text-danger" : ""}`}>{o.errors.length}</span></Card>
        <Card><span className="block text-sm text-text-secondary">הרצה אחרונה</span><span className="block text-lg font-bold">{o.runs[0] ? `${RUN_STATUS_LABEL[o.runs[0].status] ?? o.runs[0].status} · ${fmtDate(o.runs[0].startedAt)}` : "טרם הורץ"}</span></Card>
      </div>
      {canAct && <SyncNowButton />}
      <Card className="space-y-2">
        <h2 className="font-semibold">תקלות</h2>
        {o.errors.length === 0 ? <p className="text-sm text-text-secondary">אין תקלות פתוחות.</p> : (
          <ul className="space-y-2">
            {o.errors.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 rounded-input bg-surface-raised p-3 text-sm">
                <span className="min-w-0 flex-1"><span className="font-semibold">{ENTITY_LABEL[e.entity] ?? e.entity} <span dir="ltr">{e.externalId}</span></span>: {e.message}</span>
                <span className="text-text-secondary">ניסיונות חוזרים {e.retryCount}/{o.retryLimit}</span>
                {e.retryRequestedAt ? <Pill tone="info">ממתין לסבב</Pill> : canAct && <RetryButton errorId={e.id} label={`${e.entity} ${e.externalId}`} disabled={e.retryCount >= o.retryLimit} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="space-y-2">
        <h2 className="font-semibold">יומן סנכרון</h2>
        <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="יומן סנכרון">
          <table className="w-full min-w-[36rem] text-sm">
            <thead><tr className="text-text-secondary"><th scope="col" className="p-2 text-start">התחלה</th><th scope="col" className="p-2 text-start">סוג</th><th scope="col" className="p-2 text-start">מצב</th><th scope="col" className="p-2 text-start">נוצרו</th><th scope="col" className="p-2 text-start">עודכנו</th><th scope="col" className="p-2 text-start">ללא שינוי</th><th scope="col" className="p-2 text-start">נכשלו</th></tr></thead>
            <tbody>{o.runs.map((r) => {
              const st = Object.values((r.stats ?? {}) as Record<string, { created?: number; updated?: number; unchanged?: number; failed?: number }>).filter((x) => typeof x === "object");
              const sum = (k: "created" | "updated" | "unchanged" | "failed") => st.reduce((s, x) => s + (x[k] ?? 0), 0);
              return (
                <tr key={r.id} className="border-t border-border">
                  <td className="p-2">{fmtDate(r.startedAt)}</td><td className="p-2">{TRIGGER_LABEL[r.trigger] ?? r.trigger}</td><td className="p-2">{RUN_STATUS_LABEL[r.status] ?? r.status}</td>
                  <td className="p-2">{sum("created")}</td><td className="p-2">{sum("updated")}</td><td className="p-2">{sum("unchanged")}</td><td className="p-2">{sum("failed")}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </Card>
      <Card className="space-y-2">
        <h2 className="font-semibold">מיפוי שדות</h2>
        <p className="text-xs text-text-secondary">שמות ישויות Priority הם הצעה לבדיקה מול יועץ Priority (Q-05, ממתין להחלטה).</p>
        <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="מיפוי שדות">
          <table className="w-full min-w-[36rem] text-sm">
            <thead><tr className="text-text-secondary"><th scope="col" className="p-2 text-start">נושא</th><th scope="col" className="p-2 text-start">Priority</th><th scope="col" className="p-2 text-start">טבלה במערכת</th><th scope="col" className="p-2 text-start">שדות</th></tr></thead>
            <tbody>{MAPPING.map(([a, b, c, d]) => <tr key={a} className="border-t border-border"><td className="p-2">{a}</td><td className="p-2" dir="ltr">{b}</td><td className="p-2" dir="ltr">{c}</td><td className="p-2">{d}</td></tr>)}</tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
