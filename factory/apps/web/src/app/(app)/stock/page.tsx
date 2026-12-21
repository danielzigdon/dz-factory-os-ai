import { notFound } from "next/navigation";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { listStock } from "@/server/stock";
import { listFloor } from "@/server/floor";
import { Card, Pill, input } from "@/components/ui";
import { adjustmentAction, adjustmentDecisionAction, balanceAction, openPackageAction, powderAction, receiptAction, transferAction } from "../floor-actions";
import { MutationForm } from "../floor-form";

export default async function StockPage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "stock", "read")) notFound();
  const [lots, receipts, adjustments] = await listStock(actor);
  const { units } = await listFloor(actor);
  const edit = !!grantFor(actor.role, "stock", "update"), approve = !!grantFor(actor.role, "quality", "approve");
  const now = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jerusalem", dateStyle: "short", timeStyle: "short", hourCycle: "h23" }).format(new Date()).replace(" ", "T");
  return <div className="space-y-4">
    <h1 className="text-2xl font-bold">מלאי אבקה</h1>
    <p className="text-sm text-text-secondary">מעקב מקומי סינתטי בגרמים. יתרת מקור, קליטה פיזית ורישום מוצגים בנפרד.</p>
    <h2 className="text-xl font-semibold">קליטות לבירור</h2>
    {receipts.length === 0 && <p>יש לטעון תרחיש סינתטי בעמדת הסריקה.</p>}
    {receipts.map((r) => <Card key={r.id} className="space-y-2">
      <h3 className="font-semibold">{r.documentNo} · {r.sku} · {r.lot} <Pill>{r.status}</Pill></h3>
      <p className="text-sm">צפוי {r.expectedGrams} גרם · {r.expectedRal} · {r.expectedFinish} · {r.site}/{r.location}</p>
      <p className="text-xs text-text-secondary">מייל {r.mailAt?.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" }) ?? "לא אומת"} · מסירה {r.deliveryAt?.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" }) ?? "לא אומת"}</p>
      <p className="text-xs text-text-secondary">החזרה פיזית {r.physicalAt?.toISOString() ?? "לא אומת"} · רישום {r.recordedAt?.toISOString() ?? "לא אומת"} · יתרה {r.balanceAt?.toISOString() ?? "לא אומת"}</p>
      {r.observation && typeof r.observation === "object" && !Array.isArray(r.observation) && "varianceGrams" in r.observation && Number(r.observation.varianceGrams) !== 0 && <p className="text-warning">פער מול הכמות הצפויה · {String(r.observation.varianceGrams)} גרם · מטפל מתועד {r.reviewedById ?? "לא אומת"}</p>}
      {edit && ["PENDING", "REVIEW"].includes(r.status) && <MutationForm action={receiptAction} label="אימות קליטה">
        <input type="hidden" name="receiptId" value={r.id} />
        <label className="block text-sm">גוון שנבדק<input name="ral" required className={input} /></label>
        <label className="block text-sm">גימור שנבדק<input name="finish" required className={input} /></label>
        <label className="block text-sm">משקל ברוטו בגרם<input name="gross" type="number" min="1" required className={input} /></label>
        <label className="block text-sm">טרה מאומתת בגרם<input name="tare" type="number" min="0" className={input} /></label>
        <label className="block text-sm">מועד קליטה פיזית<input name="physicalAt" type="datetime-local" defaultValue={now} required className={input} /></label>
        <label className="block text-sm">אסמכתת ראיה<input name="evidence" required minLength={3} maxLength={300} className={input} /></label>
      </MutationForm>}
      {edit && r.status === "RECORDED" && !r.balanceAt && <MutationForm action={balanceAction} label="תיעוד בדיקת יתרה">
        <input type="hidden" name="receiptId" value={r.id} />
        <label className="block text-sm">מועד צפייה ביתרה<input name="at" type="datetime-local" defaultValue={now} required className={input} /></label>
        <label className="block text-sm">אסמכתת בדיקה<input name="evidence" minLength={3} required className={input} /></label>
      </MutationForm>}
    </Card>)}
    <h2 className="text-xl font-semibold">אצוות ופעולות</h2>
    {lots.map((l) => <Card key={l.id} className="space-y-3">
      <h3 className="font-semibold">{l.sku} · {l.lot} · {l.location}</h3>
      <p className="text-sm">{l.ral} · {l.finish} · זמין {l.availableGrams} · שמור {l.reservedGrams} · בהסגר {l.heldGrams} גרם · <Pill>{l.openedAt ? "אריזה נפתחה" : "אריזה מקורית סגורה"}</Pill></p>
      <Link className="text-sm underline" href={`/stock/lot/${l.id}`}>מעקב אצווה {l.lot}</Link>
      {edit && !l.openedAt && <MutationForm action={openPackageAction} initialId={randomUUID()} label="תיעוד פתיחת אריזה">
        <input type="hidden" name="lotId" value={l.id} />
        <label className="block text-sm">סיבת פתיחה<input name="reason" minLength={3} maxLength={300} required className={input} /></label>
      </MutationForm>}
      {edit && l.availableGrams > 0 && <MutationForm action={transferAction} initialId={randomUUID()} label="אישור העברת מיקום">
        <input type="hidden" name="lotId" value={l.id} />
        <label className="block text-sm">מיקום יעד<input name="toLocation" required dir="ltr" className={input} placeholder="B2" /></label>
        <label className="block text-sm">גרמים להעברה{!l.openedAt && " (אריזה סגורה עוברת שלמה בלבד)"}<input name="grams" type="number" min="1" max={l.availableGrams} required className={input} /></label>
        <label className="block text-sm">סיבת העברה<input name="reason" minLength={3} maxLength={300} required className={input} /></label>
      </MutationForm>}
      {(edit || approve) && <MutationForm action={powderAction} initialId={randomUUID()} label="אישור תנועה">
        <input type="hidden" name="lotId" value={l.id} />
        <label className="block text-sm">פעולה<select name="action" className={input} required defaultValue="">
          <option value="" disabled>בחירת פעולה</option>
          {edit && [["reserve","הקצאה"],["unreserve","ביטול הקצאה"],["issue","ניפוק"],["consume","צריכה"],["return","החזרה להסגר"],["hold","העברה להסגר"]].map(([v,n]) => <option key={v} value={v}>{n}</option>)}
          {approve && [["release","שחרור מהסגר"],["scrap","פסילה"]].map(([v,n]) => <option key={v} value={v}>{n}</option>)}
        </select></label>
        <label className="block text-sm">יחידה לפעולת הקצאה או צריכה<select name="unitId" className={input} defaultValue="">
          <option value="">ללא יחידה</option>{units.filter((u) => !["SPLIT","MERGED","SHIPPED"].includes(u.state)).map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
        </select></label>
        <label className="block text-sm">גרמים<input name="grams" type="number" min="1" required className={input} /></label>
        <label className="block text-sm">סיבה<input name="reason" minLength={3} required className={input} /></label>
      </MutationForm>}
      {edit && <MutationForm action={adjustmentAction} label="בקשת תיקון ספירה">
        <input type="hidden" name="lotId" value={l.id} />
        <label className="block text-sm">סך גרמים שנספרו<input name="counted" type="number" min="0" required className={input} /></label>
        <label className="block text-sm">סיבת פער<input name="reason" minLength={3} required className={input} /></label>
      </MutationForm>}
      <details><summary className="cursor-pointer">יומן תנועות</summary>
        <ul>{l.movements.map((m) => <li key={m.id} className="text-sm">{m.action} · {m.grams} גרם · {m.reason}</li>)}</ul>
      </details>
    </Card>)}
    <h2 className="text-xl font-semibold">בקשות תיקון</h2>
    {adjustments.map((r) => <Card key={r.id} className="space-y-2">
      <p>{r.expectedGrams} → {r.countedGrams} גרם · {r.reason} · {r.status}</p>
      {approve && r.status === "PENDING" && <MutationForm action={adjustmentDecisionAction} label="שמירת החלטה">
        <input type="hidden" name="id" value={r.id} />
        <label className="block text-sm">החלטה<select name="approve" className={input}><option value="yes">אישור</option><option value="no">דחייה</option></select></label>
        <label className="block text-sm">נימוק<input name="reason" minLength={3} required className={input} /></label>
      </MutationForm>}
    </Card>)}
    <Link className="underline" href="/floor">עמדת סריקה</Link>
  </div>;
}
