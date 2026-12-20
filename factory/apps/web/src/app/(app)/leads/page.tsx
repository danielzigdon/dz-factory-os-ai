import Link from "next/link";
import { LEAD_STATUS_LABEL, type LeadStatus } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { listLeads, assignableUsers, type LeadFilter } from "@/server/leads";
import { fmtDate, MATCH_LABEL, SOURCE_LABEL } from "@/lib/labels";
import { Card, Pill, btnGhost, input } from "@/components/ui";
import { AssignForm } from "../forms";

const FILTERS: { key: LeadFilter; label: string }[] = [
  { key: "open", label: "פתוחות" }, { key: "unassigned", label: "לא משויכות" }, { key: "mine", label: "שלי" },
  { key: "review", label: "לבדיקת כפילות" }, { key: "all", label: "הכול" },
];

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ f?: string; q?: string }> }) {
  const actor = await requireActor();
  const sp = await searchParams;
  const filter = (FILTERS.find((f) => f.key === sp.f)?.key ?? "open") as LeadFilter;
  const [rows, users] = await Promise.all([listLeads(actor, filter, sp.q), assignableUsers(actor)]);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">תיבת פניות</h1>
      <nav aria-label="סינון פניות" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link key={f.key} href={{ pathname: "/leads", query: { f: f.key, ...(sp.q ? { q: sp.q } : {}) } }} aria-current={f.key === filter ? "page" : undefined}
            className={`rounded-full border px-3 py-2 text-sm ${f.key === filter ? "border-primary bg-primary text-bg" : "border-border-strong"}`}>{f.label}</Link>
        ))}
      </nav>
      <form role="search" className="flex gap-2">
        <input type="hidden" name="f" value={filter} />
        <label htmlFor="q" className="sr-only">חיפוש פנייה</label>
        <input id="q" name="q" defaultValue={sp.q} placeholder="שם, חברה, טלפון או אימייל" className={`${input} max-w-md`} />
        <button className={btnGhost}>חיפוש</button>
      </form>
      {rows.length === 0 ? (
        <Card><p className="text-text-secondary">אין פניות בתצוגה זו.</p></Card>
      ) : (
        <ul className="space-y-3" aria-label="רשימת פניות">
          {rows.map((l) => (
            <li key={l.id}>
              <Card className="flex flex-wrap items-center gap-3">
                <div className="min-w-48 flex-1">
                  <Link href={`/leads/${l.id}`} className="font-semibold underline-offset-4 hover:underline">{l.companyName || l.contactName}</Link>
                  <p className="text-sm text-text-secondary">{l.contactName} · {SOURCE_LABEL[l.source] ?? l.source} · {fmtDate(l.createdAt)}</p>
                </div>
                <Pill>{LEAD_STATUS_LABEL[l.status as LeadStatus] ?? l.status}</Pill>
                {l.customerMatch !== "none" && <Pill tone={l.customerMatch === "exact" ? "info" : "warn"}>{MATCH_LABEL[l.customerMatch]}</Pill>}
                {l._count.duplicates > 0 && <Pill tone="warn">{l._count.duplicates} כפילויות לבדיקה</Pill>}
                <span className="text-sm">{l.actingOwner?.name ?? l.originalOwner?.name ?? "לא משויך"}</span>
                {users.length > 0 && ["NEW", "TRIAGE"].includes(l.status) && <AssignForm leadId={l.id} users={users} compact />}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
