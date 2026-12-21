import Link from "next/link";
import { notFound } from "next/navigation";
import { canTransition, grantFor, LEAD_STATUS_LABEL, OPEN_LEAD_STATUSES, type LeadStatus } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { assignableUsers, getLead } from "@/server/leads";
import { listLeadFiles } from "@/server/attachments";
import { DeleteFileForm, LinkFileButton, UploadFileForm } from "./files";
import { HttpError } from "@/server/errors";
import { FILE_STATUS_LABEL, SCAN_NOTE_LABEL, fmtDate, MATCH_LABEL, RULE_LABEL, SOURCE_LABEL } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";
import { AssignForm, CompleteTaskButton, CustomerSearch, DuplicateActions, InteractionForm, StatusButtons, TaskForm } from "../../forms";

const TRANSFER_LABEL: Record<string, string> = { manual_absence: "היעדרות", sla_auto: "העברה אוטומטית בחריגת SLA" };

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  let lead;
  try {
    lead = await getLead(actor, id);
  } catch (e) {
    if (e instanceof HttpError && (e.status === 403 || e.status === 400)) notFound();
    throw e;
  }
  const users = await assignableUsers(actor);
  const status = lead.status as LeadStatus;
  const next = (["CONTACTED", "QUALIFIED", "DISQUALIFIED"] as const).filter((s) => canTransition(status, s));
  const canUpdate = !!grantFor(actor.role, "leads", "update");
  const canDeleteFiles = !!grantFor(actor.role, "leads", "merge");
  const files = await listLeadFiles(actor, lead.id);
  const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))}KB`;
  return (
    <div className="space-y-4">
      <Link href="/leads" className="text-sm underline">חזרה לתיבת הפניות</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{lead.companyName || lead.contactName}</h1>
        <Pill>{LEAD_STATUS_LABEL[status] ?? status}</Pill>
        {lead.customerMatch !== "none" && <Pill tone="warn">{MATCH_LABEL[lead.customerMatch]}</Pill>}
      </div>
      {lead.opportunity && (
        <Card><Link className="underline" href={`/opportunities/${lead.opportunity.id}`}>מעבר להזדמנות ולהצעות המחיר</Link></Card>
      )}
      {status === "MERGED" && lead.mergedIntoId && <Card><Link className="underline" href={`/leads/${lead.mergedIntoId}`}>הפנייה מוזגה. מעבר לפנייה המאוחדת</Link></Card>}
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-2">
          <h2 className="font-semibold">פרטי הפנייה</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-text-secondary">איש קשר</dt><dd>{lead.contactName}</dd>
            <dt className="text-text-secondary">מקור</dt><dd>{SOURCE_LABEL[lead.source] ?? lead.source}</dd>
            <dt className="text-text-secondary">טלפון</dt><dd dir="ltr" className="text-end">{lead.phoneNormalized ?? "—"}</dd>
            <dt className="text-text-secondary">אימייל</dt><dd dir="ltr" className="text-end">{lead.emailNormalized ?? "—"}</dd>
            <dt className="text-text-secondary">ח.פ.</dt><dd dir="ltr" className="text-end">{lead.businessId ?? lead.businessIdRaw ?? "—"}</dd>
            <dt className="text-text-secondary">נקלטה</dt><dd>{fmtDate(lead.createdAt)}</dd>
            <dt className="text-text-secondary">לקוח מקושר</dt><dd>{lead.customer?.legalName ?? "אין"}</dd>
          </dl>
          {lead.message && <p className="whitespace-pre-wrap rounded-input bg-surface-raised p-3 text-sm">{lead.message}</p>}
        </Card>
        <Card className="space-y-3">
          <h2 className="font-semibold">שיוך וסטטוס</h2>
          <p className="text-sm">אחראי/ת: {lead.actingOwner?.name ?? lead.originalOwner?.name ?? "לא משויך"}</p>
          {users.length > 0 && canTransition(status, "ASSIGNED") && <AssignForm leadId={lead.id} users={users} current={lead.originalOwnerId} />}
          {canUpdate && next.length > 0 && <StatusButtons leadId={lead.id} allowed={[...next]} />}
          {canUpdate && !lead.customerId && OPEN_LEAD_STATUSES.includes(status) && (
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">חיפוש לקוח קיים (חובה לפני הסמכה)</h3>
              <p className="text-xs text-text-secondary">{lead.customerSearchAt ? `חיפוש תועד ב-${fmtDate(lead.customerSearchAt)}` : "טרם בוצע חיפוש."}</p>
              <CustomerSearch leadId={lead.id} />
            </div>
          )}
        </Card>
      </div>
      {lead.duplicates.length > 0 && (
        <Card className="space-y-3">
          <h2 className="font-semibold">כפילויות אפשריות ({lead.duplicates.length})</h2>
          <ul className="space-y-3">
            {lead.duplicates.map((d) => (
              <li key={d.id} className="space-y-2 border-t border-border pt-3 first:border-0 first:pt-0">
                <p className="text-sm">התאמה לפי {RULE_LABEL[d.matchRule] ?? d.matchRule}: {d.candidateLeadId ? <Link className="underline" href={`/leads/${d.candidateLeadId}`}>פנייה קיימת</Link> : "לקוח קיים"}</p>
                {canUpdate && <DuplicateActions leadId={lead.id} dup={d} />}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card className="space-y-3">
        <h2 className="font-semibold">משימות</h2>
        {canUpdate && status !== "MERGED" && <TaskForm leadId={lead.id} />}
        {lead.tasks.length === 0 ? <p className="text-sm text-text-secondary">אין משימות.</p> : (
          <ul className="space-y-2">
            {lead.tasks.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2 rounded-input bg-surface-raised p-3 text-sm">
                <span className="flex-1">{t.title}</span>
                <span className="text-text-secondary">{t.dueAt ? fmtDate(t.dueAt) : "ללא יעד"}</span>
                {t.completedAt
                  ? t.completedByName && <span className="text-text-secondary">הושלמה בידי {t.completedByName}</span>
                  : t.assignedToName && <span className="text-text-secondary">אצל {t.assignedToName}</span>}
                {t.completedAt ? <Pill tone="ok">הושלמה</Pill> : canUpdate && <CompleteTaskButton taskId={t.id} leadId={lead.id} label={t.title} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {lead.ownershipHistory.length > 0 && (
        <Card className="space-y-2">
          <h2 className="font-semibold">היסטוריית בעלות</h2>
          <ol className="space-y-1 text-sm">
            {lead.ownershipHistory.map((h) => (
              <li key={h.id}>
                <span className="text-text-secondary">{fmtDate(h.transferredAt)}</span>{" "}
                {TRANSFER_LABEL[h.reason] ?? h.reason}: מ{h.from ?? "ללא בעלים"} אל {h.to ?? "—"}
                {h.returnedAt ? <span className="text-text-secondary"> · הוחזר {fmtDate(h.returnedAt)}</span> : <Pill tone="info">פעיל</Pill>}
              </li>
            ))}
          </ol>
        </Card>
      )}
      <Card className="space-y-3">
        <h2 className="font-semibold">קבצים</h2>
        <p className="text-xs text-text-secondary">כל קובץ נבדק בהסגר לפני שאפשר להוריד אותו. מדיניות שמירה ממתינה להחלטה (Q-11).</p>
        {canUpdate && status !== "MERGED" && <UploadFileForm leadId={lead.id} />}
        {files.length === 0 ? <p className="text-sm text-text-secondary">אין קבצים.</p> : (
          <ul className="space-y-2" aria-label="קבצי הפנייה">
            {files.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-2 rounded-input bg-surface-raised p-3 text-sm">
                {f.status === "CLEAN" && !f.deletedAt && !f.unlinkedAt
                  ? <a className="flex-1 underline" href={`/api/attachments/${f.id}`} download>{f.filename}</a>
                  : <span className="flex-1">{f.filename || "קובץ"}</span>}
                <span className="text-text-secondary">{kb(f.size)} · {fmtDate(f.createdAt)}{f.uploadedByName ? ` · ${f.uploadedByName}` : ""}</span>
                {f.deletedAt ? <Pill tone="warn">נמחק</Pill> : f.unlinkedAt ? <Pill>נותק</Pill>
                  : <Pill tone={f.status === "CLEAN" ? "ok" : f.status === "REJECTED" ? "warn" : "info"}>{FILE_STATUS_LABEL[f.status] ?? f.status}</Pill>}
                {f.status === "REJECTED" && f.scanNote && <span className="w-full text-xs text-danger">{SCAN_NOTE_LABEL[f.scanNote] ?? f.scanNote}</span>}
                {f.unlinkedAt && !f.deletedAt && <span className="w-full text-xs text-text-secondary">נותק ב-{fmtDate(f.unlinkedAt)} בידי {f.unlinkedByName}</span>}
                {f.deletedAt && <span className="w-full text-xs text-text-secondary">נמחק ב-{fmtDate(f.deletedAt)} בידי {f.deletedByName}: {f.deleteReason}</span>}
                {canUpdate && !f.deletedAt && status !== "MERGED" && <LinkFileButton id={f.id} leadId={lead.id} op={f.unlinkedAt ? "relink" : "unlink"} label={f.filename} />}
                {canDeleteFiles && !f.deletedAt && <DeleteFileForm id={f.id} leadId={lead.id} label={f.filename} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="space-y-3">
        <h2 className="font-semibold">תיעוד פעילות</h2>
        {canUpdate && status !== "MERGED" && <InteractionForm leadId={lead.id} />}
        {lead.interactions.length === 0 ? <p className="text-sm text-text-secondary">אין תיעוד עדיין.</p> : (
          <ol className="space-y-2">
            {lead.interactions.map((i) => <li key={i.id} className="rounded-input bg-surface-raised p-3 text-sm"><span className="text-text-secondary">{fmtDate(i.at)} · {i.channel}</span><p>{i.summary}</p></li>)}
          </ol>
        )}
      </Card>
    </div>
  );
}
