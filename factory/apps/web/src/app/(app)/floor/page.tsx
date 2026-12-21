import Link from "next/link";
import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { documentProgress, listFloor, resolveFloor, type FloorLine } from "@/server/floor";
import { HttpError } from "@/server/errors";
import { Card, Pill, input } from "@/components/ui";
import { countGapAction, countGapDecisionAction, loadExerciseAction, mergeAction, receiveUnitAction } from "../floor-actions";
import { MutationForm } from "../floor-form";
import { Scanner } from "./scanner";

export default async function FloorPage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const actor = await requireActor();
  const can = (r: "production" | "stock" | "quality", a: "read" | "update") => !!grantFor(actor.role, r, a);
  if (!can("production", "read") && !can("stock", "read") && !can("quality", "read")) notFound();
  const { docs, units, operators } = await listFloor(actor);
  const { code } = await searchParams;
  let found: Awaited<ReturnType<typeof resolveFloor>> | null = null, error = "";
  if (code) {
    try { found = await resolveFloor(actor, code); }
    catch (e) { if (e instanceof HttpError) error = e.code; else throw e; }
  }
  const showReceive = grantFor(actor.role, "production", "update") === "all";
  const selectedDocs = found?.docs ?? [];
  const progress = new Map(await Promise.all(docs.map(async (d) => [d.id, await documentProgress(actor, d.id)] as const)));
  const canApproveGap = !!grantFor(actor.role, "quality", "approve");
  const mergeable = can("production", "update") ? units.filter((u) => ["PENDING", "RELEASED"].includes(u.state)) : [];
  return <div className="space-y-4">
    <h1 className="text-2xl font-bold">עמדת סריקה</h1>
    <p className="text-sm text-text-secondary">הסריקה מזהה בלבד. כל דיווח דורש בחירה ואישור של השרת. הנתונים סינתטיים.</p>
    <Card><Scanner /></Card>
    {error && <p role="alert" className="text-danger">הקוד אינו מזוהה או שאינו זמין בהרשאה זו.</p>}
    {found && <Card className="space-y-2">
      <h2 className="font-semibold">תוצאות זיהוי</h2>
      {found.unit && <Link className="block underline" href={`/floor/unit/${found.unit.id}`}>יחידה {found.unit.label}</Link>}
      {found.assignment && <Link className="block underline" href={`/floor/unit/${found.assignment.unitId}?assignment=${found.assignment.id}`}>שיוך נשא · {found.assignment.label}</Link>}
      {selectedDocs.length > 0 && <p className="text-sm">זהו מסמך. יש לבחור במפורש שורה וכמות לפני קליטה.</p>}
    </Card>}
    {showReceive && docs.length === 0 && <Card><MutationForm action={loadExerciseAction} label="טעינת תרחיש סינתטי" /></Card>}
    {(found ? selectedDocs : docs).map((d) => {
      const lines = (d.versions[0]?.lines ?? []) as unknown as FloorLine[];
      return <Card key={d.id} className="space-y-3">
        <h2 className="font-semibold">{d.externalNo} · {d.company} · גרסה {d.version}</h2>
        {progress.get(d.id) && (() => { const p = progress.get(d.id)!; return <p className="text-sm" aria-label="מצב ההזמנה">
          הוזמנו {p.ordered} · נקלטו {p.received} · ממתינות {p.pending} · בהסגר {p.quarantined} · זמינות לשילוח {p.available} · נשלחו {p.shipped} · טרם נשלחו {p.notShipped} · {p.closed ? "הושלמה" : "לא הושלמה"}
        </p>; })()}
        {(progress.get(d.id)?.gaps ?? []).length > 0 && <ul aria-label="פערי ספירה" className="space-y-2 text-sm">
          {progress.get(d.id)!.gaps.map((g) => <li key={g.id} className="rounded-input border border-border p-2">
            פער ספירה בשורה {g.lineNo}: במסמך {g.expected} {g.uom}, נספרו {g.counted} · ראיה {g.evidenceRef} · {g.reason} · <Pill>{g.status === "PENDING" ? "ממתין לאישור" : g.status === "APPROVED" ? "אושר" : "נדחה"}</Pill>
            {g.status === "PENDING" && canApproveGap && g.requestedBy !== actor.id && <MutationForm action={countGapDecisionAction} label="שמירת החלטה">
              <input type="hidden" name="id" value={g.id} />
              <label className="block text-sm">החלטה<select name="approve" className={input} required defaultValue=""><option value="" disabled>בחירה</option><option value="yes">אישור הספירה</option><option value="no">דחייה</option></select></label>
              <label className="block text-sm">נימוק<input name="reason" className={input} minLength={3} maxLength={300} required /></label>
            </MutationForm>}
          </li>)}
        </ul>}
        <ul className="space-y-1 text-sm">{lines.map((l) => <li key={l.lineNo}>
          שורה {l.lineNo} · {l.sku} · {l.description} · {l.quantity} {l.physical ? (l.uom ?? "יח'") : "שירות"} {l.dimensions && `· ${l.dimensions}`}
        </li>)}</ul>
        {showReceive && <MutationForm action={receiveUnitAction} initialId={randomUUID()} label="אישור קליטת יחידה">
          <input type="hidden" name="documentId" value={d.id} /><input type="hidden" name="version" value={d.version} />
          <label className="block text-sm">שורת מקור
            <select className={input} name="lineNo" required defaultValue=""><option value="" disabled>בחירת שורה</option>
              {lines.filter((l) => l.physical).map((l) => <option key={l.lineNo} value={l.lineNo}>{l.lineNo} · {l.sku} · {l.dimensions}</option>)}
            </select></label>
          <label className="block text-sm">מזהה יחידה פיזית<input name="label" required dir="ltr" className={input} placeholder="FU-DEMO-01" /></label>
          <label className="block text-sm">כמות בפועל<input name="quantity" type="number" min="1" required className={input} /></label>
          <label className="block text-sm">אחראי
            <select className={input} name="ownerId" defaultValue=""><option value="">מוביל הייצור הנוכחי</option>
              {operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select></label>
        </MutationForm>}
        {showReceive && <details className="rounded-input border border-border p-3"><summary className="cursor-pointer text-sm font-semibold">דיווח פער ספירה מול המסמך</summary>
          <MutationForm action={countGapAction} label="שליחת פער לאישור">
            <input type="hidden" name="documentId" value={d.id} /><input type="hidden" name="version" value={d.version} />
            <label className="block text-sm">שורה<select className={input} name="lineNo" required defaultValue=""><option value="" disabled>בחירת שורה</option>
              {lines.filter((l) => l.physical).map((l) => <option key={l.lineNo} value={l.lineNo}>{l.lineNo} · {l.sku} · {l.quantity} {l.uom ?? "יח'"}</option>)}</select></label>
            <label className="block text-sm">כמות שנספרה בפועל<input name="counted" type="number" min="0" required className={input} /></label>
            <label className="block text-sm">סיבה<input name="reason" minLength={3} maxLength={300} required className={input} /></label>
            <label className="block text-sm">מזהה ראיה (צילום או טופס)<input name="evidenceRef" required dir="ltr" className={input} placeholder="PHOTO-DEMO-1" /></label>
          </MutationForm>
        </details>}
      </Card>;
    })}
    <Card className="space-y-2"><h2 className="font-semibold">יחידות במעקב</h2>
      {units.length ? <ul className="divide-y divide-border">{units.map((u) => <li key={u.id} className="flex flex-wrap items-center gap-3 py-2">
        <Link className="underline" href={`/floor/unit/${u.id}`}>{u.label}</Link><span>{u.sku} · {u.quantity}</span><Pill>{u.state}</Pill>
      </li>)}</ul> : <p className="text-sm text-text-secondary">אין יחידות מוצגות.</p>}
    </Card>
    {mergeable.length > 1 && <Card className="space-y-2"><h2 className="font-semibold">איחוד יחידות לנשא אחד</h2>
      <p className="text-sm text-text-secondary">רק מאותה הזמנה, אותו מק״ט, אותו גימור ואותו מצב. הספירה לכל שורה נשמרת.</p>
      <MutationForm action={mergeAction} initialId={randomUUID()} label="אישור איחוד">
        <fieldset className="space-y-1"><legend className="text-sm">יחידות לאיחוד</legend>
          {mergeable.map((u) => <label key={u.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="unit" value={`${u.id}:${u.revision}`} />{u.label} · {u.sku} · {u.quantity} · {u.state}</label>)}
        </fieldset>
        <label className="block text-sm">מזהה היחידה המאוחדת<input name="label" required dir="ltr" className={input} placeholder="FU-DEMO-24" /></label>
      </MutationForm>
    </Card>}
  </div>;
}
