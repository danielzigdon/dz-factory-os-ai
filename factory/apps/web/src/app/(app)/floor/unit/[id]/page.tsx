import Link from "next/link";
import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { grantFor, allowed } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { CLOSED_STATES, floorUnitDetails, type FloorAction } from "@/server/floor";
import { HttpError } from "@/server/errors";
import { labelQrPath } from "@/lib/label-qr";
import { Card, Pill, input } from "@/components/ui";
import { carrierAction, floorAction, photoAction } from "../../../floor-actions";
import { MutationForm, PrintLabel } from "../../../floor-form";

const LABELS: Record<FloorAction, string> = { move: "דיווח מעבר", split: "פיצול יחידה", hold: "העברה להסגר", release: "שחרור איכות", rework: "פתיחת מחזור תיקון", ship: "דיווח שילוח", reconfirm: "אימות גרסת מקור" };

export default async function UnitPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ assignment?: string }> }) {
  const actor = await requireActor();
  let u: Awaited<ReturnType<typeof floorUnitDetails>>;
  try { u = await floorUnitDetails(actor, (await params).id); }
  catch (e) { if (e instanceof HttpError) notFound(); throw e; }
  const { assignment } = await searchParams;
  const current = u.assignments.find((a) => a.id === assignment);
  if (assignment && !current) notFound();
  const active = !(CLOSED_STATES as readonly string[]).includes(u.state);
  const multi = u.sources.length > 1;
  const production = allowed(actor, "production", "update", { ownerId: u.ownerId });
  const actions: FloorAction[] = [];
  const routeChanged = !!u.route && u.route.version !== u.routeVersion;
  const MOVE_KIND = { next: "התחנה הבאה", skip: "דילוג", return: "חזרה" } as const;
  if (active && (u.sourceVersion !== u.document.version || routeChanged)) {
    if (production) actions.push("reconfirm");
  } else if (active) {
    if (production && u.state === "PENDING" && u.moves.length) actions.push("move");
    if (production && u.quantity > 1) actions.push("split");
    if (grantFor(actor.role, "quality", "update") && ["PENDING", "RELEASED"].includes(u.state)) actions.push("hold");
    if (grantFor(actor.role, "quality", "approve") && ["PENDING", "QUARANTINE"].includes(u.state)) actions.push("release");
    if (grantFor(actor.role, "quality", "approve") && ["RELEASED", "QUARANTINE"].includes(u.state)) actions.push("rework");
    if (grantFor(actor.role, "shipments", "update") && u.state === "RELEASED") actions.push("ship");
  }
  const qr = labelQrPath(u.label);
  return <div className="space-y-4">
    <Link className="underline" href="/floor">חזרה לעמדת הסריקה</Link>
    <h1 className="text-2xl font-bold">יחידה {u.label}</h1>
    <Card className="space-y-2">
      <p>{u.document.externalNo} · {u.sku} · {u.quantity} יחידות</p>
      <ul aria-label="שורות מקור" className="text-sm">{u.sources.map((s) => <li key={s.lineNo}>שורה {s.lineNo}: {s.quantity} יחידות</li>)}</ul>
      <p>תחנה {u.station} · <Pill>{u.state}</Pill> · גרסה {u.revision} · מחזור צביעה {u.coatRound}</p>
      <p className="text-sm text-text-secondary">גרסת מקור {u.sourceVersion} מתוך {u.document.version} · מסלול {u.route?.name ?? u.routeCode} גרסה {u.routeVersion}</p>
      {routeChanged && <p role="alert" className="text-warning">מסלול התחנות עודכן לגרסה {u.route!.version}. יש לאמת לפני דיווח מעבר.</p>}
      {u.sourceVersion !== u.document.version && <div role="alert" className="text-warning">
        <p>גרסת המקור השתנתה. יש לבדוק את השורה לפני דיווח נוסף.</p>
        {u.sourceLines.map((v) => <div key={v.version} className="text-sm">גרסה {v.version}:
          {u.sources.map((s) => { const l = v.lines.find((x) => x.lineNo === s.lineNo);
            return <p key={s.lineNo}>שורה {s.lineNo} · {l ? `${l.sku} · ${l.dimensions} · ${l.finish} · ${l.quantity}` : "השורה חסרה"}</p>; })}</div>)}
      </div>}
      {current?.endedAt && <p role="alert" className="text-warning">שיוך הנשא הסתיים. אישור חדש יידחה.</p>}
      {u.parentId && <Link className="underline" href={`/floor/unit/${u.parentId}`}>יחידת מקור</Link>}
      {u.children.map((c) => <Link key={c.id} className="block underline" href={`/floor/unit/${c.id}`}>{c.label} · {c.quantity}</Link>)}
      {u.linksIn.filter((l) => l.kind === "merge").map((l) => <Link key={l.id} className="block underline" href={`/floor/unit/${l.from.id}`}>אוחדה מ־{l.from.label}</Link>)}
      {u.linksOut.filter((l) => l.kind === "merge").map((l) => <Link key={l.id} className="block underline" href={`/floor/unit/${l.to.id}`}>אוחדה אל {l.to.label}</Link>)}
    </Card>
    <Card className="space-y-2">
      <h2 className="font-semibold">תווית היחידה</h2>
      <div className="print-label w-fit bg-white p-2 text-black">
        <svg role="img" aria-label={`קוד QR של ${u.label}`} viewBox={`0 0 ${qr.size} ${qr.size}`} width="150" height="150" shapeRendering="crispEdges">
          <rect width={qr.size} height={qr.size} fill="white" /><path d={qr.path} fill="black" />
        </svg>
        <p dir="ltr">{u.label}</p><p dir="ltr">{u.sku} · {u.quantity}</p>
      </div>
      <PrintLabel />
    </Card>
    {actions.map((action) => <Card key={action} className="space-y-2">
      <h2 className="font-semibold">{LABELS[action]}</h2>
      <MutationForm action={floorAction} initialId={randomUUID()} label="אישור דיווח">
        <input type="hidden" name="unitId" value={u.id} /><input type="hidden" name="revision" value={u.revision} />
        <input type="hidden" name="action" value={action} />
        {assignment && <input type="hidden" name="assignmentId" value={assignment} />}
        {action === "move" && <>
          <label className="block text-sm">תחנת יעד<select name="station" className={input} required defaultValue="">
            <option value="" disabled>בחירת תחנה</option>
            {u.moves.map((m) => <option key={m.to} value={m.to}>{m.to} · {MOVE_KIND[m.kind]}{m.skipped.length ? ` (מדלג על ${m.skipped.join(", ")})` : ""}</option>)}</select></label>
          <label className="block text-sm">סיבה (חובה בדילוג או בחזרה)<input className={input} name="reason" maxLength={300} /></label>
        </>}
        {action === "split" && !multi && <label className="block text-sm">כמות לילד הראשון<input className={input} name="quantity" type="number" min="1" max={u.quantity - 1} required /></label>}
        {action === "split" && multi && <fieldset className="space-y-1"><legend className="text-sm">כמה מכל שורה עוברות ליחידה הראשונה</legend>
          {u.sources.map((s) => <label key={s.lineNo} className="block text-sm">שורה {s.lineNo} (עד {s.quantity})<input className={input} name={`src-${s.lineNo}`} type="number" min="0" max={s.quantity} defaultValue="0" /></label>)}
        </fieldset>}
        {["hold", "release", "rework", "reconfirm"].includes(action) && <label className="block text-sm">סיבה<input className={input} name="reason" minLength={3} maxLength={300} required /></label>}
      </MutationForm>
    </Card>)}
    {active && grantFor(actor.role, "production", "update") === "all" && <Card>
      <h2 className="mb-2 font-semibold">שיוך נשא</h2>
      <MutationForm action={carrierAction} initialId={randomUUID()} label="אישור שיוך">
        <input type="hidden" name="unitId" value={u.id} />
        <label className="block text-sm">מזהה נשא<input className={input} name="carrier" required dir="ltr" /></label>
      </MutationForm>
    </Card>}
    {production && <Card className="space-y-2">
      <h2 className="font-semibold">צילום סינתטי</h2>
      <MutationForm action={photoAction} label="צירוף צילום">
        <input type="hidden" name="unitId" value={u.id} /><input type="hidden" name="assignmentId" value={assignment ?? ""} />
        <label className="block text-sm">PNG או JPEG עד 512KB<input className={input} type="file" name="photo" accept="image/png,image/jpeg" required /></label>
      </MutationForm>
      {u.photos.map((p) => <a key={p.id} className="block underline" href={`/api/floor/photos/${p.id}`}>פתיחת צילום</a>)}
    </Card>}
    <Card><h2 className="font-semibold">היסטוריית דיווחים</h2>
      <ul>{u.events.map((e) => <li key={e.id} className="text-sm">{e.action} · {e.createdAt.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })}</li>)}</ul>
    </Card>
  </div>;
}
