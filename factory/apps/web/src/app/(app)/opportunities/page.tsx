import Link from "next/link";
import { OPP_STAGE_LABEL, QUOTE_STATUS_LABEL, type OppStage, type QuoteStatus } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { listOpportunities } from "@/server/quotes";
import { fmtDate, SOURCE_LABEL } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";

const tone = (s: string) => (s === "WON" ? "ok" : s === "LOST" ? "danger" : s === "NEGOTIATION" ? "info" : "neutral") as "ok" | "danger" | "info" | "neutral";

/** S04 opportunities list (scope by role, A-07). */
export default async function OpportunitiesPage() {
  const actor = await requireActor();
  const rows = await listOpportunities(actor);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">הזדמנויות</h1>
      {rows.length === 0 ? (
        <Card><p className="text-sm text-text-secondary">אין הזדמנויות עדיין. הזדמנות נפתחת כשפנייה מוסמכת.</p></Card>
      ) : (
        <ul className="space-y-2">
          {rows.map((o) => {
            const q = o.quotes[0];
            return (
              <li key={o.id}>
                <Link href={`/opportunities/${o.id}`} className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-surface p-4 hover:bg-surface-raised">
                  <span className="min-w-0 flex-1 font-semibold">{o.lead.companyName || o.lead.contactName}</span>
                  <Pill tone={tone(o.stage)}>{OPP_STAGE_LABEL[o.stage as OppStage] ?? o.stage}</Pill>
                  <span className="text-sm text-text-secondary">{q ? `הצעה: ${QUOTE_STATUS_LABEL[q.status as QuoteStatus] ?? q.status}` : "אין הצעה"}</span>
                  <span className="text-sm text-text-secondary">{SOURCE_LABEL[o.source] ?? o.source}</span>
                  <span className="text-sm text-text-secondary">{fmtDate(o.updatedAt)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
