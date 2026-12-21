import { notFound } from "next/navigation";
import { grantFor, requiresMfa } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { db } from "@/server/db";
import { authorize } from "@/server/actor";
import { fmtDate, ROLE_LABEL } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";
import { ChangeRoleForm, DeactivateButton, InviteForm } from "../ops/forms";

/** S11 users and permissions: invitation only (A-02), MFA status, deactivation (offboarding). */
export default async function UsersPage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "users", "read")) notFound();
  authorize(actor, "users", "read");
  const [users, invitations] = await Promise.all([
    db.user.findMany({ orderBy: [{ active: "desc" }, { name: "asc" }], select: { id: true, name: true, email: true, role: true, active: true, twoFactorEnabled: true, teamId: true, deactivatedAt: true } }),
    db.userInvitation.findMany({ where: { usedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" }, select: { id: true, email: true, role: true, expiresAt: true } }),
  ]);
  const canInvite = !!grantFor(actor.role, "users", "invite");
  const canDeactivate = !!grantFor(actor.role, "users", "deactivate");
  const canChangeRole = !!grantFor(actor.role, "users", "update");
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">משתמשים והרשאות</h1>
      {canInvite && <Card className="space-y-2"><h2 className="font-semibold">הזמנת משתמש</h2><p className="text-xs text-text-secondary">אין הרשמה עצמית. תפקיד עם הרשאות ניהול יחויב באימות דו־שלבי לפני הכניסה הראשונה.</p><InviteForm /></Card>}
      {invitations.length > 0 && (
        <Card className="space-y-2">
          <h2 className="font-semibold">הזמנות פתוחות</h2>
          <ul className="space-y-1 text-sm">{invitations.map((i) => <li key={i.id}><span dir="ltr">{i.email}</span> · {ROLE_LABEL[i.role] ?? i.role} · בתוקף עד {fmtDate(i.expiresAt)}</li>)}</ul>
        </Card>
      )}
      <ul className="space-y-2">
        {users.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface p-3 text-sm">
            <span className="min-w-0 flex-1"><span className="font-semibold">{u.name}</span> <span dir="ltr" className="text-text-secondary">{u.email}</span></span>
            <Pill>{ROLE_LABEL[u.role] ?? u.role}</Pill>
            {requiresMfa(u.role) && (u.twoFactorEnabled ? <Pill tone="ok">אימות דו־שלבי פעיל</Pill> : <Pill tone="warn">ממתין להגדרת אימות</Pill>)}
            {!u.active ? <Pill tone="danger">מושבת</Pill> : canDeactivate && u.id !== actor.id && <DeactivateButton userId={u.id} name={u.name} />}
            {u.active && canChangeRole && u.id !== actor.id && <ChangeRoleForm userId={u.id} name={u.name} role={u.role} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
