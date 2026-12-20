import Link from "next/link";
import { requireActor } from "@/lib/session";
import { myTasks } from "@/server/tasks";
import { fmtDate } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";
import { CompleteTaskButton } from "../forms";

export default async function TasksPage() {
  const actor = await requireActor();
  const tasks = await myTasks(actor);
  const now = new Date();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">המשימות שלי</h1>
      {tasks.length === 0 ? <Card><p className="text-text-secondary">אין משימות פתוחות.</p></Card> : (
        <ul className="space-y-3" aria-label="רשימת משימות">
          {tasks.map((t) => (
            <li key={t.id}>
              <Card className="flex flex-wrap items-center gap-3">
                <div className="min-w-48 flex-1">
                  <p className="font-semibold">{t.title}</p>
                  {t.lead && <Link href={`/leads/${t.lead.id}`} className="text-sm underline">{t.lead.companyName || t.lead.contactName}</Link>}
                </div>
                <span className="text-sm">{t.dueAt ? fmtDate(t.dueAt) : "ללא יעד"}</span>
                {t.dueAt && t.dueAt < now && <Pill tone="danger">באיחור</Pill>}
                <CompleteTaskButton taskId={t.id} leadId={t.leadId} label={t.title} />
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
