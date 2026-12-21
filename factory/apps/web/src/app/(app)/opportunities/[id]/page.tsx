import Link from "next/link";
import { notFound } from "next/navigation";
import { canRevise, grantFor, LOST_REASON_LABEL, OPP_STAGE_LABEL, QUOTE_STATUS_LABEL, type LineInput, type OppStage, type QuoteCalc, type QuoteOptions, type QuoteStatus } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { getOpportunity } from "@/server/quotes";
import { HttpError } from "@/server/errors";
import { APPROVAL_REASON_LABEL, COMPLEXITY_LABEL, fmtDate, fmtMoney } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";
import { QuoteEditor, QuoteSteps, StageForm, Totals } from "../forms";
import { LinkDocumentForm } from "../../ops/forms";

type Snapshot = Partial<QuoteCalc> & { lines?: (LineInput & { sqm: number; net: number })[]; options?: QuoteOptions };
const STEPS: Partial<Record<QuoteStatus, ("submit" | "sent" | "accepted" | "rejected")[]>> = {
  DRAFT: ["submit"], APPROVED_INTERNAL: ["sent"], SENT: ["accepted", "rejected"],
};

/** S04/S05: opportunity card with versioned internal quotes. */
export default async function OpportunityPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  let opp;
  try {
    opp = await getOpportunity(actor, id);
  } catch (e) {
    if (e instanceof HttpError && (e.status === 403 || e.status === 400)) notFound();
    throw e;
  }
  const canCreate = !!grantFor(actor.role, "quotes", "create");
  const canUpdate = !!grantFor(actor.role, "quotes", "update");
  const open = opp.stage === "QUOTED" || opp.stage === "NEGOTIATION";
  const now = new Date().getTime();
  return (
    <div className="space-y-4">
      <Link href="/opportunities" className="text-sm underline">חזרה להזדמנויות</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{opp.lead.companyName || opp.lead.contactName}</h1>
        <Pill tone={opp.stage === "WON" ? "ok" : opp.stage === "LOST" ? "danger" : "info"}>{OPP_STAGE_LABEL[opp.stage as OppStage]}</Pill>
        <Link href={`/leads/${opp.lead.id}`} className="text-sm underline">לפנייה</Link>
      </div>
      <p className="text-xs text-text-secondary">המחירים מחושבים מטבלת מחירים סינתטית לצורכי הדגמה. ספי האישור הם ברירת מחדל, ממתין להחלטה (Q-04, Q-07, Q-09).</p>
      {opp.stage === "LOST" && opp.lostReasonCode && (
        <Card><p className="text-sm">סיבת הפסד: {LOST_REASON_LABEL[opp.lostReasonCode as keyof typeof LOST_REASON_LABEL] ?? opp.lostReasonCode}{opp.lostReasonNote ? ` · ${opp.lostReasonNote}` : ""}</p></Card>
      )}
      {open && canUpdate && (
        <Card className="space-y-2"><h2 className="font-semibold">שלב ההזדמנות</h2><StageForm opportunityId={opp.id} canNegotiate={opp.stage === "QUOTED"} /></Card>
      )}
      {opp.quotes.map((q) => {
        const cur = q.versions[0];
        const snap = (cur?.snapshot ?? {}) as Snapshot;
        const status = q.status as QuoteStatus;
        const steps = canUpdate ? STEPS[status] ?? [] : [];
        const pending = cur?.approvals.find((a) => a.decision === "pending");
        const view = { versionId: q.currentVersionId, status: q.status };
        const until = q.validUntil ? q.validUntil.toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" }) : undefined;
        const expired = !!q.validUntil && q.validUntil.getTime() < now && ["DRAFT", "REVIEW", "APPROVED_INTERNAL", "SENT"].includes(status);
        return (
          <Card key={q.id} className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">הצעת מחיר · גרסה {cur?.version}</h2>
              <Pill tone={status === "REJECTED" || status === "EXPIRED" ? "danger" : status === "DRAFT" ? "neutral" : "info"}>{QUOTE_STATUS_LABEL[status] ?? status}</Pill>
              {cur?.lockedAt && <Pill>נעולה</Pill>}
              {q.validUntil && <span className="text-xs text-text-secondary">בתוקף עד {fmtDate(q.validUntil)}</span>}
              {expired && <Pill tone="danger">פג תוקף</Pill>}
            </div>
            {status === "DRAFT" && canUpdate && snap.lines ? (
              <QuoteEditor opportunityId={opp.id} quoteId={q.id} initial={snap.lines} initialOptions={snap.options} view={view} initialValidUntil={until} />
            ) : (
              <>
                <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={`שורות ההצעה, גרסה ${cur?.version}`}>
                  <table className="w-full min-w-[36rem] text-sm">
                    <caption className="sr-only">שורות ההצעה, גרסה {cur?.version}</caption>
                    <thead><tr className="text-start text-text-secondary"><th scope="col" className="p-2 text-start">פריט</th><th scope="col" className="p-2 text-start">כמות</th><th scope="col" className="p-2 text-start">מ״ר</th><th scope="col" className="p-2 text-start">מורכבות</th><th scope="col" className="p-2 text-start">RAL</th><th scope="col" className="p-2 text-start">הנחה</th><th scope="col" className="p-2 text-start">נטו</th></tr></thead>
                    <tbody>
                      {(snap.lines ?? []).map((l, i) => (
                        <tr key={i} className="border-t border-border">
                          <td className="p-2">{l.itemRef}</td><td className="p-2">{l.qty}</td><td className="p-2">{l.sqm}{l.sqmPerPart == null ? " (משוער)" : ""}</td>
                          <td className="p-2">{COMPLEXITY_LABEL[l.complexity]}</td><td className="p-2" dir="ltr">{l.ral ?? "—"}</td><td className="p-2">{l.discountPct ?? 0}%</td><td className="p-2">{fmtMoney(l.net)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Totals calc={snap} />
              </>
            )}
            {status === "REVIEW" && pending && (
              <p className="text-sm text-warning">ממתינה לאישור מנהל: {pending.reason.split(",").map((x) => APPROVAL_REASON_LABEL[x] ?? x).join(", ")}</p>
            )}
            {status === "SYNC_PENDING" && (
              <div className="space-y-2">
                <p className="text-sm text-text-secondary">ההצעה ממתינה לסנכרון. היא תסומן &quot;סונכרנה&quot; רק אחרי שהסנכרון יקרא את המסמך מ-Priority ויוודא שהלקוח והסכום תואמים.</p>
                {canUpdate && <LinkDocumentForm quoteId={q.id} opportunityId={opp.id} current={q.externalDocumentId} />}
              </div>
            )}
            {q.linkVerifiedAt && <p className="text-sm text-success">קישור אומת מול Priority: <span dir="ltr">{q.priorityQuoteId}</span>, {fmtDate(q.linkVerifiedAt)}</p>}
            <QuoteSteps opportunityId={opp.id} quoteId={q.id} steps={steps} view={view} />
            {canUpdate && status !== "DRAFT" && canRevise(status) && (
              <details className="rounded-input border border-border p-3">
                <summary className="cursor-pointer text-sm font-semibold">עריכה כגרסה חדשה</summary>
                <div className="pt-3"><QuoteEditor opportunityId={opp.id} quoteId={q.id} initial={snap.lines} initialOptions={snap.options} revising view={view} initialValidUntil={until} /></div>
              </details>
            )}
            {q.versions.length > 1 && (
              <details>
                <summary className="cursor-pointer text-sm">היסטוריית גרסאות ({q.versions.length})</summary>
                <ul className="space-y-1 pt-2 text-sm">
                  {q.versions.map((v) => {
                    const s = v.snapshot as Snapshot;
                    return <li key={v.id}>גרסה {v.version} · {fmtDate(v.createdAt)} · לפני מע״מ {fmtMoney(s.net)} {v.lockedAt ? "· נעולה" : ""}</li>;
                  })}
                </ul>
              </details>
            )}
          </Card>
        );
      })}
      {open && canCreate && (
        <Card className="space-y-3">
          <h2 className="font-semibold">{opp.quotes.length ? "הצעת מחיר נוספת" : "הצעת מחיר חדשה"}</h2>
          <QuoteEditor opportunityId={opp.id} />
        </Card>
      )}
    </div>
  );
}
