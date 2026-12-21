"use client";
import { useActionState, useEffect, useId, useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { LOST_REASONS, LOST_REASON_LABEL, type Finish, type LineInput, type QuoteCalc, type QuoteOptions } from "@yc/domain";
import { APPROVAL_REASON_LABEL, COMPLEXITY_LABEL, CONFIDENCE_LABEL, ERROR_LABEL, fmtMoney } from "@/lib/labels";
import { btnGhost, btnPrimary, input } from "@/components/ui";
import { ReauthField } from "@/components/reauth-field";
import { createQuoteAction, decideAction, previewAction, quoteStepAction, saveQuoteAction, stageAction, type ActionResult } from "./actions";

const init: ActionResult = {};
/**
 * LOCAL-11: a lost reply (network cut, server restart) leaves the outcome unknown. Say so instead of crashing,
 * and let the user refresh first: a retry is safe because the server refuses a view that is no longer current.
 */
function guarded(fn: (prev: ActionResult, fd: FormData) => Promise<ActionResult>) {
  return async (prev: ActionResult, fd: FormData): Promise<ActionResult> => {
    try { return await fn(prev, fd); } catch { return { error: "UNKNOWN_RESULT" }; }
  };
}
const guardedSave = guarded(saveQuoteAction);
const guardedCreate = guarded(createQuoteAction);
const guardedStep = guarded(quoteStepAction);
type View = { versionId: string | null; status: string };
function ViewFields({ view }: { view?: View }) {
  if (!view) return null;
  return <><input type="hidden" name="viewVersionId" value={view.versionId ?? ""} /><input type="hidden" name="viewStatus" value={view.status} /></>;
}
function Err({ code }: { code?: string }) {
  if (!code) return null;
  return <p role="alert" className="text-sm text-danger">{ERROR_LABEL[code] ?? "הפעולה נכשלה."}</p>;
}

type Row = { itemRef: string; qty: string; sqmPerPart: string; complexity: "simple" | "medium" | "complex"; ral: string; extras: string; discountPct: string;
  unit: "sqm" | "piece"; sides: "1" | "2"; primer: boolean; maskingPoints: string; finish: Finish; needsReview: boolean };
const empty: Row = { itemRef: "", qty: "1", sqmPerPart: "", complexity: "medium", ral: "", extras: "", discountPct: "",
  unit: "sqm", sides: "1", primer: false, maskingPoints: "", finish: "standard", needsReview: false };
const toRow = (l: LineInput): Row => ({
  itemRef: l.itemRef, qty: String(l.qty), sqmPerPart: l.sqmPerPart == null ? "" : String(l.sqmPerPart), complexity: l.complexity,
  ral: l.ral ?? "", extras: l.extras ? String(l.extras / 100) : "", discountPct: l.discountPct ? String(l.discountPct) : "",
  unit: l.unit ?? "sqm", sides: l.sides === 2 ? "2" : "1", primer: !!l.primer, maskingPoints: l.maskingPoints ? String(l.maskingPoints) : "",
  finish: l.finish ?? "standard", needsReview: !!l.needsReview,
});
const FINISH_LABEL: Record<Finish, string> = { standard: "רגיל", texture: "מרקם", metallic: "מטאלי" };
const num = (v: string) => (v.trim() === "" ? undefined : Number(v));
function toLines(rows: Row[]): LineInput[] {
  return rows.map((r) => ({
    itemRef: r.itemRef.trim(), qty: Number(r.qty), sqmPerPart: r.sqmPerPart.trim() === "" ? null : Number(r.sqmPerPart), complexity: r.complexity,
    ral: r.ral.trim() || null, extras: Math.round((num(r.extras) ?? 0) * 100), discountPct: num(r.discountPct) ?? 0,
    unit: r.unit, sides: r.sides === "2" ? 2 : 1, primer: r.primer, maskingPoints: num(r.maskingPoints) ?? 0, finish: r.finish, needsReview: r.needsReview,
  }));
}

/** S05 quote editor. Totals come from the server calculator, so cost data never reaches a browser that may not see it. */
export function QuoteEditor({ opportunityId, quoteId, initial, initialOptions, revising, view, initialValidUntil }: { opportunityId: string; quoteId?: string; initial?: LineInput[]; initialOptions?: QuoteOptions; revising?: boolean; view?: View; initialValidUntil?: string }) {
  const [rows, setRows] = useState<Row[]>(initial?.length ? initial.map(toRow) : [{ ...empty }]);
  const [options, setOptions] = useState<QuoteOptions>({ urgent: !!initialOptions?.urgent, delivery: !!initialOptions?.delivery });
  const optionsJson = JSON.stringify(options);
  const [calc, setCalc] = useState<Partial<QuoteCalc> | null>(null);
  const [calcErr, setCalcErr] = useState<string>();
  const [, startCalc] = useTransition();
  const [r, act, pending] = useActionState(quoteId ? guardedSave : guardedCreate, init);
  const uid = useId();
  const lines = toLines(rows);
  const json = JSON.stringify(lines);

  useEffect(() => {
    const t = setTimeout(() => startCalc(async () => {
      if ((JSON.parse(json) as LineInput[]).some((l) => !l.itemRef)) { setCalc(null); setCalcErr(undefined); return; }
      const res = await previewAction(json, optionsJson);
      if ("calc" in res) { setCalc(res.calc as Partial<QuoteCalc>); setCalcErr(undefined); } else { setCalc(null); setCalcErr(res.error); }
    }), 300);
    return () => clearTimeout(t);
  }, [json, optionsJson]);

  const set = (i: number, k: keyof Row, v: string | boolean) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <form action={act} className="space-y-3">
      <input type="hidden" name="opportunityId" value={opportunityId} />
      {quoteId && <input type="hidden" name="quoteId" value={quoteId} />}
      <ViewFields view={view} />
      <input type="hidden" name="lines" value={json} />
      <input type="hidden" name="options" value={optionsJson} />
      {revising && <p className="text-sm text-warning">שמירה תיצור גרסה חדשה וההצעה תחזור לטיוטה. הגרסה הקודמת נשמרת נעולה.</p>}
      <ol className="space-y-3">
        {rows.map((row, i) => {
          const id = `${uid}-${i}`;
          return (
            <li key={i} className="grid grid-cols-2 gap-2 rounded-input bg-surface-raised p-3 md:grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr_1fr_auto]">
              <label className="col-span-2 text-xs md:col-span-1">פריט / תיאור<input aria-label={`שורה ${i + 1}: פריט`} id={`${id}-item`} className={input} value={row.itemRef} onChange={(e) => set(i, "itemRef", e.target.value)} required maxLength={120} /></label>
              <label className="text-xs">כמות חלקים<input aria-label={`שורה ${i + 1}: כמות`} className={input} type="number" min={1} step={1} inputMode="numeric" value={row.qty} onChange={(e) => set(i, "qty", e.target.value)} required /></label>
              <label className="text-xs">מ״ר לחלק<input aria-label={`שורה ${i + 1}: מ״ר לחלק`} className={input} type="number" min={0} step="0.01" inputMode="decimal" placeholder="לא ידוע" value={row.sqmPerPart} onChange={(e) => set(i, "sqmPerPart", e.target.value)} /></label>
              <label className="text-xs">מורכבות
                <select aria-label={`שורה ${i + 1}: מורכבות`} className={input} value={row.complexity} onChange={(e) => set(i, "complexity", e.target.value)}>
                  {(["simple", "medium", "complex"] as const).map((c) => <option key={c} value={c}>{COMPLEXITY_LABEL[c]}</option>)}
                </select>
              </label>
              <label className="text-xs">RAL<input aria-label={`שורה ${i + 1}: RAL`} className={input} dir="ltr" value={row.ral} onChange={(e) => set(i, "ral", e.target.value)} maxLength={20} /></label>
              <label className="text-xs">תוספות ₪<input aria-label={`שורה ${i + 1}: תוספות`} className={input} type="number" min={0} step="0.01" inputMode="decimal" value={row.extras} onChange={(e) => set(i, "extras", e.target.value)} /></label>
              <label className="text-xs">הנחה %<input aria-label={`שורה ${i + 1}: הנחה`} className={input} type="number" min={0} max={100} step="0.5" inputMode="decimal" value={row.discountPct} onChange={(e) => set(i, "discountPct", e.target.value)} /></label>
              <div className="flex items-end">
                <button type="button" className={btnGhost} aria-label={`מחיקת שורה ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><Trash2 aria-hidden size={16} /></button>
              </div>
              <div className="col-span-2 flex flex-wrap items-end gap-3 md:col-span-8">
                <label className="text-xs">יחידת תמחור
                  <select aria-label={`שורה ${i + 1}: יחידת תמחור`} className={input} value={row.unit} onChange={(e) => set(i, "unit", e.target.value)}>
                    <option value="sqm">לפי מ״ר</option><option value="piece">לפי חלק</option>
                  </select>
                </label>
                <label className="text-xs">צדדים
                  <select aria-label={`שורה ${i + 1}: צדדים`} className={input} value={row.sides} onChange={(e) => set(i, "sides", e.target.value)}>
                    <option value="1">צד אחד</option><option value="2">שני צדדים</option>
                  </select>
                </label>
                <label className="text-xs">גימור
                  <select aria-label={`שורה ${i + 1}: גימור`} className={input} value={row.finish} onChange={(e) => set(i, "finish", e.target.value)}>
                    {(["standard", "texture", "metallic"] as const).map((f) => <option key={f} value={f}>{FINISH_LABEL[f]}</option>)}
                  </select>
                </label>
                <label className="text-xs">נקודות מיסוך לחלק<input aria-label={`שורה ${i + 1}: נקודות מיסוך`} className={`${input} w-28`} type="number" min={0} max={1000} step={1} inputMode="numeric" value={row.maskingPoints} onChange={(e) => set(i, "maskingPoints", e.target.value)} /></label>
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={row.primer} onChange={(e) => set(i, "primer", e.target.checked)} aria-label={`שורה ${i + 1}: שכבת יסוד`} />שכבת יסוד</label>
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={row.needsReview} onChange={(e) => set(i, "needsReview", e.target.checked)} aria-label={`שורה ${i + 1}: דורש בדיקה`} />דורש בדיקה (אין שרטוט / משטח תלת־ממדי)</label>
              </div>
              {calc?.lines?.[i] && (
                <p className="col-span-2 text-xs text-text-secondary md:col-span-8">
                  {calc.lines[i]!.unit === "piece" ? `${calc.lines[i]!.qty} חלקים` : `${calc.lines[i]!.sqm} מ״ר`} · צביעה {fmtMoney(calc.lines[i]!.breakdown?.coating)}
                  {!!calc.lines[i]!.breakdown?.primer && ` · יסוד ${fmtMoney(calc.lines[i]!.breakdown!.primer)}`}
                  {!!calc.lines[i]!.breakdown?.masking && ` · מיסוך ${fmtMoney(calc.lines[i]!.breakdown!.masking)}`}
                  {!!calc.lines[i]!.breakdown?.extras && ` · תוספות ${fmtMoney(calc.lines[i]!.breakdown!.extras)}`}
                  {` · מחירון ${fmtMoney(calc.lines[i]!.listPrice)} · נטו ${fmtMoney(calc.lines[i]!.net)}`}
                  {calc.lines[i]!.costConfidence === "low" && (calc.lines[i]!.needsReview ? " · אומדן, דורש בדיקה" : " · שטח משוער")}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <button type="button" className={btnGhost} onClick={() => setRows((rs) => [...rs, { ...empty }])}><Plus aria-hidden size={16} /> הוספת שורה</button>
      <fieldset className="flex flex-wrap gap-4 text-sm">
        <legend className="sr-only">תוספות להצעה כולה</legend>
        <label className="flex items-center gap-2"><input type="checkbox" checked={!!options.urgent} onChange={(e) => setOptions((o) => ({ ...o, urgent: e.target.checked }))} />דחוף</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={!!options.delivery} onChange={(e) => setOptions((o) => ({ ...o, delivery: e.target.checked }))} />כולל הובלה</label>
      </fieldset>
      <label className="block max-w-xs text-sm">בתוקף עד (לא חובה)<input name="validUntil" type="date" defaultValue={initialValidUntil ?? ""} className={input} /></label>
      <Totals calc={calc} />
      <Err code={calcErr} />
      <div className="flex flex-wrap items-center gap-2">
        <button className={btnPrimary} disabled={pending}>{quoteId ? "שמירת הצעה" : "יצירת הצעה"}</button>
        {r.ok && <p role="status" className="text-sm text-success">נשמר.</p>}
        <Err code={r.error} />
      </div>
    </form>
  );
}

export function Totals({ calc }: { calc: Partial<QuoteCalc> | null }) {
  if (!calc || calc.net == null) return null;
  return (
    <div aria-live="polite" className="space-y-1 rounded-input border border-border p-3 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        <dt className="text-text-secondary">סה״כ שורות</dt><dd>{fmtMoney(calc.subtotal)}</dd>
        {calc.minimumApplied && <><dt className="text-text-secondary">מינימום הזמנה</dt><dd>הוחל מינימום {fmtMoney(calc.net! - (calc.urgencyFee ?? 0) - (calc.deliveryFee ?? 0))}</dd></>}
        {!!calc.urgencyFee && <><dt className="text-text-secondary">תוספת דחיפות</dt><dd>{fmtMoney(calc.urgencyFee)}</dd></>}
        {!!calc.deliveryFee && <><dt className="text-text-secondary">הובלה</dt><dd>{fmtMoney(calc.deliveryFee)}</dd></>}
        <dt className="text-text-secondary">לפני מע״מ</dt><dd>{fmtMoney(calc.net)}</dd>
        <dt className="text-text-secondary">מע״מ</dt><dd>{fmtMoney(calc.vat)}</dd>
        <dt className="font-semibold">סה״כ לתשלום</dt><dd className="font-semibold">{fmtMoney(calc.total)}</dd>
        {calc.marginPct != null && <><dt className="text-text-secondary">רווחיות משוערת</dt><dd>{calc.marginPct}%</dd></>}
        {calc.costConfidence && <><dt className="text-text-secondary">ודאות עלות</dt><dd>{CONFIDENCE_LABEL[calc.costConfidence]}</dd></>}
      </dl>
      {calc.tableVersion && <p className="text-xs text-text-secondary">טבלת מחירים סינתטית {calc.tableVersion} · ממתין להחלטה</p>}
      {!!calc.needsApproval?.length && <p className="text-warning">נדרש אישור מנהל: {calc.needsApproval.map((n) => APPROVAL_REASON_LABEL[n] ?? n).join(", ")}</p>}
    </div>
  );
}

export function QuoteSteps({ opportunityId, quoteId, steps, view }: { opportunityId: string; quoteId: string; steps: ("submit" | "sent" | "accepted" | "rejected")[]; view?: View }) {
  const [r, act, pending] = useActionState(guardedStep, init);
  const label = { submit: "הגשה לאישור", sent: "סימון: נשלחה ללקוח", accepted: "הלקוח אישר", rejected: "הלקוח דחה" };
  if (!steps.length) return null;
  return (
    <form action={act} className="flex flex-wrap gap-2">
      <input type="hidden" name="opportunityId" value={opportunityId} />
      <input type="hidden" name="quoteId" value={quoteId} />
      <ViewFields view={view} />
      {steps.map((s) => <button key={s} name="step" value={s} disabled={pending} className={s === "submit" || s === "accepted" ? btnPrimary : btnGhost}>{label[s]}</button>)}
      <Err code={r.error} />
    </form>
  );
}

export function StageForm({ opportunityId, canNegotiate }: { opportunityId: string; canNegotiate: boolean }) {
  const [r, act, pending] = useActionState(stageAction, init);
  const [lost, setLost] = useState(false);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {canNegotiate && (
          <form action={act}><input type="hidden" name="opportunityId" value={opportunityId} />
            <button name="stage" value="NEGOTIATION" className={btnGhost} disabled={pending}>מעבר למשא ומתן</button></form>
        )}
        <button type="button" className={btnGhost} aria-expanded={lost} onClick={() => setLost((x) => !x)}>סימון הפסד</button>
      </div>
      {lost && (
        <form action={act} className="grid gap-2 md:max-w-md">
          <input type="hidden" name="opportunityId" value={opportunityId} />
          <label className="text-sm">סיבת הפסד
            <select name="reason" required defaultValue="" className={input}>
              <option value="" disabled>בחירה…</option>
              {LOST_REASONS.map((x) => <option key={x} value={x}>{LOST_REASON_LABEL[x]}</option>)}
            </select>
          </label>
          <label className="text-sm">הערה (לא חובה)<textarea name="note" maxLength={500} className={`${input} min-h-20 py-2`} /></label>
          <button name="stage" value="LOST" className={btnPrimary} disabled={pending}>אישור הפסד</button>
        </form>
      )}
      <Err code={r.error} />
    </div>
  );
}

export function DecideForm({ approvalId, label }: { approvalId: string; label: string }) {
  const [r, act, pending] = useActionState(decideAction, init);
  return (
    <form action={act} className="grid gap-2 md:grid-cols-[1fr_1fr_auto_auto] md:items-end">
      <input type="hidden" name="approvalId" value={approvalId} />
      <label className="text-sm">הערה (לא חובה)<input name="note" maxLength={500} className={input} /></label>
      <ReauthField />
      <button name="decision" value="approve" className={btnPrimary} disabled={pending} aria-label={`אישור: ${label}`}>אישור</button>
      <button name="decision" value="reject" className={btnGhost} disabled={pending} aria-label={`דחייה: ${label}`}>דחייה</button>
      <Err code={r.error} />
    </form>
  );
}
