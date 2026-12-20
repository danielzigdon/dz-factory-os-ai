import Link from "next/link";
import { notFound } from "next/navigation";
import { grantFor, type QuoteCalc } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { pendingApprovals } from "@/server/quotes";
import { APPROVAL_REASON_LABEL, CONFIDENCE_LABEL, fmtDate, fmtMoney } from "@/lib/labels";
import { Card } from "@/components/ui";
import { DecideForm } from "../opportunities/forms";

/** Manager approvals queue (A-03 / AC3.3). */
export default async function ApprovalsPage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "approvals", "decide")) notFound();
  const rows = await pendingApprovals(actor);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">אישורי הצעות מחיר</h1>
      <p className="text-xs text-text-secondary">ספי האישור הם ברירת מחדל, ממתין להחלטה (Q-04).</p>
      {rows.length === 0 ? <Card><p className="text-sm text-text-secondary">אין הצעות שממתינות לאישור.</p></Card> : (
        <ul className="space-y-3">
          {rows.map((a) => {
            const q = a.version.quote;
            const name = q.opportunity ? q.opportunity.lead.companyName || q.opportunity.lead.contactName : "—";
            const s = a.version.snapshot as Partial<QuoteCalc>;
            return (
              <li key={a.id}>
                <Card className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold"><Link className="underline" href={`/opportunities/${q.opportunityId}`}>{name}</Link> · גרסה {a.version.version}</h2>
                    <span className="text-xs text-text-secondary">הוגשה {fmtDate(a.timestamp)}</span>
                  </div>
                  <p className="text-sm text-warning">סיבה: {a.reason.split(",").map((x) => APPROVAL_REASON_LABEL[x] ?? x).join(", ")}</p>
                  <p className="text-sm">לפני מע״מ {fmtMoney(s.net)} · רווחיות משוערת {s.marginPct ?? "—"}% · {s.costConfidence ? CONFIDENCE_LABEL[s.costConfidence] : ""}</p>
                  <DecideForm approvalId={a.id} label={`${name} גרסה ${a.version.version}`} />
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
