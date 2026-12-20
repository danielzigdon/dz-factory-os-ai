import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { db } from "@/server/db";
import { fmtDate } from "@/lib/labels";
import { Card } from "@/components/ui";
import { AbsenceForm, EndAbsenceButton } from "../forms";

/** A-09 manual absence (S12 settings area, manager only). */
export default async function AbsencePage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "delegations", "create")) notFound();
  const [active, deputies] = await Promise.all([
    db.delegation.findFirst({ where: { managerId: actor.id, endedAt: null } }),
    db.user.findMany({ where: { role: "deputy", active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const deputy = active ? deputies.find((d) => d.id === active.deputyId) : null;
  const moved = active ? await db.ownershipTransfer.count({ where: { delegationId: active.id, returnedAt: null } }) : 0;
  return (
    <div className="max-w-xl space-y-4">
      <h1 className="text-2xl font-bold">מצב היעדרות</h1>
      <Card className="space-y-3">
        {active ? (
          <>
            <p>היעדרות פעילה מ-{fmtDate(active.startAt)}{active.endAt ? ` עד ${fmtDate(active.endAt)}` : ""}.</p>
            <p>ממלא/ת מקום: {deputy?.name ?? "—"}. פניות שהועברו: {moved}.</p>
            <EndAbsenceButton />
          </>
        ) : (
          <>
            <p className="text-sm text-text-secondary">הפניות הפתוחות שלך יועברו זמנית לממלא/ת המקום. ההרשאות שלו/ה לא משתנות. בסיום, הפניות והמשימות הפתוחות חוזרות אליך.</p>
            {deputies.length ? <AbsenceForm deputies={deputies} /> : <p>אין ממלא/ת מקום פעיל/ה במערכת.</p>}
          </>
        )}
      </Card>
      <p className="text-xs text-text-secondary">כללי ההחזרה הם ברירת מחדל, ממתין להחלטה (Q-18).</p>
    </div>
  );
}
