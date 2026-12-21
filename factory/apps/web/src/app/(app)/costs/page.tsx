import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { COST_CATEGORIES, costOverview, type CostEntry } from "@/server/costs";
import { Card, Pill, input } from "@/components/ui";
import { ReauthField } from "@/components/reauth-field";
import { ACTUAL_GAP_LABEL, fmtMoney } from "@/lib/labels";
import { MutationForm } from "../floor-form";
import { submitCost, decideCost } from "./actions";

const LABEL = { labor: "עבודה", material: "חומר", energy: "אנרגיה", rework: "תיקונים", scrap: "פסילות", transport: "הובלה", overhead: "תקורה" };
export default async function CostsPage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "cost", "read")) notFound();
  const rows = await costOverview(actor);
  const write = !!grantFor(actor.role, "cost", "write"), approve = !!grantFor(actor.role, "cost", "approve");
  return <div className="space-y-4">
    <h1 className="text-2xl font-bold">עלויות ורווחיות</h1>
    <p className="text-sm text-text-secondary">עלות צפויה מתוך הצעה מקושרת. עלות בפועל דורשת מקורות ואישור עצמאי. רווחיות בפועל מוצגת לאחר חיוב מלא בלבד.</p>
    {write && rows.length > 0 && <Card><h2 className="mb-2 font-semibold">הגשת גרסת עלות</h2>
      <MutationForm action={submitCost} label="הגשה לבדיקה">
        <label className="block text-sm">הזמנה<select name="orderId" required className={input} defaultValue=""><option value="" disabled>בחירה</option>
          {rows.map((r) => <option key={r.id} value={r.id}>{r.orderNo}</option>)}</select></label>
        {COST_CATEGORIES.map((c) => <fieldset key={c} className="grid gap-2 border-t border-border pt-2 sm:grid-cols-2">
          <legend className="text-sm">{LABEL[c]}</legend>
          <label className="text-sm">סכום ₪<input name={"amount_" + c} required type="number" min="0" max="1000000" step="0.01" className={input} /></label>
          <label className="text-sm">אסמכתה<input name={"source_" + c} required minLength={3} maxLength={120} className={input} /></label>
        </fieldset>)}
      </MutationForm></Card>}
    {rows.filter((r) => r.sheet || r.expected !== null).map((r) => <Card key={r.id} className="space-y-2">
      <h2 className="font-semibold">{r.orderNo}</h2>
      <p>עלות צפויה {r.expected === null ? "לא אומת" : fmtMoney(r.expected)}</p>
      <p>עלות בפועל {r.sheet ? fmtMoney(r.sheet.total) : "לא אומת"} {r.sheet && <Pill>{r.sheet.status} · v{r.sheet.version}</Pill>}</p>
      {r.sheet && !r.current && <p className="text-warning">העלות טרם אושרה לגרסת ההזמנה הנוכחית.</p>}
      {grantFor(actor.role, "margin", "read") && <p>רווחיות בפועל {r.margin === null ? `לא אומתה${r.gap ? ` (${ACTUAL_GAP_LABEL[r.gap]})` : ""}` : r.margin + "%"}{r.approvedVersion && ` · לפי עלות מאושרת v${r.approvedVersion}`}</p>}
      {r.sheet && <ul className="text-sm">{(r.sheet.entries as unknown as CostEntry[]).map((e) => <li key={e.category}>{LABEL[e.category]} · {fmtMoney(e.amount)} · {e.source}</li>)}</ul>}
      {approve && r.sheet?.status === "REVIEW" && <MutationForm action={decideCost} label="שמירת החלטה">
        <input type="hidden" name="id" value={r.sheet.id} />
        <ReauthField />
        <label className="block text-sm">החלטה<select name="approve" className={input}><option value="yes">אישור</option><option value="no">דחייה</option></select></label>
      </MutationForm>}
    </Card>)}
  </div>;
}
