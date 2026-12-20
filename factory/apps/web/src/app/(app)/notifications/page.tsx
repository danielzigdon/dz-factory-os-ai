import { requireActor } from "@/lib/session";
import { myNotifications } from "@/server/notifications";
import { fmtDate } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";
import { AckButton } from "../forms";

export default async function NotificationsPage() {
  const actor = await requireActor();
  const rows = await myNotifications(actor);
  const unread = rows.filter((r) => !r.acknowledgedAt).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">התראות</h1>
        {unread > 0 && <AckButton label="סימון הכול כנקרא" />}
      </div>
      {rows.length === 0 ? <Card><p className="text-text-secondary">אין התראות.</p></Card> : (
        <ul className="space-y-2" aria-label="רשימת התראות">
          {rows.map((n) => (
            <li key={n.id}>
              <Card className={`flex flex-wrap items-center gap-3 ${n.acknowledgedAt ? "opacity-80" : ""}`}>
                {n.channel === "escalation" && <Pill tone="danger">הסלמה</Pill>}
                {!n.acknowledgedAt && <Pill tone="info">חדשה</Pill>}
                <p className="min-w-48 flex-1">{n.body}</p>
                <span className="text-sm text-text-secondary">{fmtDate(n.dueAt)}</span>
                {!n.acknowledgedAt && <AckButton id={n.id} label="נקרא" />}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
