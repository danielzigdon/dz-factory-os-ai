import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { listSupplierPrices } from "@/server/suppliers";
import { fmtDay } from "@/lib/labels";
import { Card, Pill, btnGhost, input } from "@/components/ui";
import { PriceForm } from "../ops/forms";

const GAP_LABEL: Record<string, string> = {
  NO_PRICE: "חסר מחיר", NO_SOURCE: "חסרה אסמכתה", NO_FREIGHT: "חסרה עלות הובלה", NO_TAX: "חסר מע״מ",
  NOT_PACK_MULTIPLE: "הכמות אינה כפולה של גודל האריזה", BELOW_MOQ: "מתחת למינימום הזמנה", OVER_AVAILABLE: "מעל הזמינות שהספק אישר", TOO_SLOW: "זמן אספקה ארוך מהנדרש",
};
const STATE_LABEL: Record<string, string> = { SUPERSEDED: "גרסה קודמת", EXPIRED: "פג תוקף", NOT_YET_VALID: "טרם נכנס לתוקף" };
const money = (minor: number, currency: string) => new Intl.NumberFormat("he-IL", { style: "currency", currency }).format(minor / 100);
export default async function SupplierPricesPage({ searchParams }: { searchParams: Promise<{ kg?: string; days?: string }> }) {
  const actor = await requireActor();
  if (!grantFor(actor.role, "supplier_prices", "read")) notFound();
  const sp = await searchParams;
  const requested = Number(sp.kg ?? 100);
  const kg = Number.isSafeInteger(requested) && requested >= 1 && requested <= 100000 ? requested : 100;
  const d = sp.days ? Number(sp.days) : NaN;
  const days = Number.isSafeInteger(d) && d >= 0 && d <= 365 ? d : null;
  const groups = await listSupplierPrices(actor, new Date(), kg, days);
  return <div className="space-y-4">
    <h1 className="text-2xl font-bold">מחירוני ספקים</h1>
    <p className="text-sm text-text-secondary">השוואה סינתטית לפי כמות, הובלה ומע״מ. כל מטבע מושווה בנפרד, בלי המרה. הצעה חסרת אסמכתה או תנאים נשארת ללא דירוג, עם הסיבה.</p>
    <p className="text-sm text-text-secondary">הסימון &quot;הזול בתוקף&quot; הוא המלצה פנימית בלבד ואינו אישור רכש.</p>
    <form action="/supplier-prices" className="flex flex-wrap items-end gap-2">
      <label className="block text-sm">כמות להשוואה בק״ג<input name="kg" type="number" min="1" max="100000" defaultValue={kg} className={input} required /></label>
      <label className="block text-sm">נדרש תוך (ימים, רשות)<input name="days" type="number" min="0" max="365" defaultValue={days ?? ""} className={input} /></label>
      <button className={btnGhost}>עדכון השוואה</button>
    </form>
    {grantFor(actor.role, "supplier_prices", "write") && <Card className="space-y-2"><h2 className="font-semibold">הוספת מחיר</h2><PriceForm /></Card>}
    {groups.length === 0 && <Card><p>אין מחירים עדיין.</p></Card>}
    {groups.map((g) => <Card key={g.sku} className="space-y-2">
      <h2 className="font-semibold"><span dir="ltr">{g.sku}</span>{g.description ? ` · ${g.description}` : ""}</h2>
      <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={`הצעות ספקים ל-${g.sku}`}>
        <table className="w-full min-w-[48rem] text-sm">
          <thead><tr className="text-text-secondary">{["ספק וגרסה", "מחיר", "מינימום", "אספקה", "תוקף", "עלות לפני מע״מ", "תנאים"].map((x) => <th key={x} scope="col" className="p-2 text-start">{x}</th>)}</tr></thead>
          <tbody>{g.current.map((o) => <tr key={o.id} className="border-t border-border">
            <td className="p-2">{o.supplier.name} · v{o.version}</td>
            <td className="p-2">{money(o.pricePerUnit ?? o.priceKg, o.currency)} / {o.unitGrams / 1000} ק״ג</td>
            <td className="p-2">{o.moqKg} ק״ג</td><td className="p-2">{o.leadTimeDays} ימים</td>
            <td className="p-2">{fmtDay(o.validFrom)}–{o.validTo ? fmtDay(o.validTo) : "פתוח"}</td>
            <td className="p-2">{o.landed === null ? <>לא ניתן להשוות{o.gaps.length > 0 && <ul className="text-xs text-text-secondary">{o.gaps.map((x) => <li key={x}>{GAP_LABEL[x] ?? x}</li>)}</ul>}</> : money(o.landed, o.currency)}
              {g.bestIds.includes(o.id) && <div><Pill tone="ok">הזול בתוקף</Pill></div>}</td>
            <td className="p-2">{o.state !== "CURRENT" && <Pill>{STATE_LABEL[o.state]}</Pill>}
              <details><summary className="cursor-pointer">פרטי הצעה</summary>
                <p>מקור {o.sourceRef ?? "לא אומת"}</p><p>הובלה {o.freightMinor === null ? "לא אומת" : money(o.freightMinor, o.currency)}</p>
                <p>מע״מ {o.taxIncluded === null ? "לא אומת" : o.taxIncluded ? "כלול" : "לא כלול"} · {o.taxRateBps === null ? "לא אומת" : o.taxRateBps / 100 + "%"}</p>
                <p>תשלום {o.paymentTerms ?? "לא אומת"} · תעודה {o.certificateRef ?? "לא אומת"}</p>
                <p>זמינות {o.availableGrams === null ? "לא אומת" : o.availableGrams / 1000 + " ק״ג"}</p>
              </details>
            </td>
          </tr>)}</tbody>
        </table>
      </div>
      {!g.comparable && <p className="text-sm text-warning">אין כרגע הצעה שאפשר לדרג לכמות הזו.</p>}
      {g.currencies.length > 1 && <p className="text-sm text-text-secondary">יש הצעות ב-{g.currencies.join(", ")}. כל מטבע מדורג בנפרד.</p>}
      {g.history.length > 0 && <details className="text-sm">
        <summary className="cursor-pointer underline">גרסאות קודמות ושפג תוקפן ({g.history.length})</summary>
        <ul className="mt-2 space-y-1" aria-label={`היסטוריית הצעות ל-${g.sku}`}>{g.history.map((o) => <li key={o.id}>
          {o.supplier.name} · v{o.version} · {money(o.pricePerUnit ?? o.priceKg, o.currency)} / {o.unitGrams / 1000} ק״ג · {fmtDay(o.validFrom)}–{o.validTo ? fmtDay(o.validTo) : "פתוח"} · <Pill>{STATE_LABEL[o.state]}</Pill>
        </li>)}</ul>
      </details>}
    </Card>)}
  </div>;
}
