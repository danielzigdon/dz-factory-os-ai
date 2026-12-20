import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { listSupplierPrices } from "@/server/suppliers";
import { fmtDay, fmtMoney } from "@/lib/labels";
import { Card, Pill } from "@/components/ui";
import { PriceForm } from "../ops/forms";

/** S09 supplier powder prices: cost per kg, MOQ, validity, lead time and comparison by SKU. */
export default async function SupplierPricesPage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "supplier_prices", "read")) notFound();
  const groups = await listSupplierPrices(actor);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">מחירוני ספקים</h1>
      <p className="text-xs text-text-secondary">מחירים לצורכי הדגמה בלבד. המחיר הזול ביותר בתוקף לכל מק״ט מסומן.</p>
      {grantFor(actor.role, "supplier_prices", "write") && (
        <Card className="space-y-2"><h2 className="font-semibold">הוספת מחיר</h2><PriceForm /></Card>
      )}
      {groups.length === 0 ? <Card><p className="text-sm text-text-secondary">אין מחירים עדיין.</p></Card> : groups.map((g) => (
        <Card key={g.sku} className="space-y-2">
          <h2 className="font-semibold"><span dir="ltr">{g.sku}</span>{g.description ? ` · ${g.description}` : ""}</h2>
          <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={`הצעות ספקים ל-${g.sku}`}>
            <table className="w-full min-w-[34rem] text-sm">
              <thead><tr className="text-text-secondary"><th scope="col" className="p-2 text-start">ספק</th><th scope="col" className="p-2 text-start">לק״ג</th><th scope="col" className="p-2 text-start">מינימום</th><th scope="col" className="p-2 text-start">אספקה</th><th scope="col" className="p-2 text-start">תוקף</th><th scope="col" className="p-2 text-start"><span className="sr-only">סימון</span></th></tr></thead>
              <tbody>{g.offers.map((o) => (
                <tr key={o.id} className={`border-t border-border ${o.valid ? "" : "text-text-secondary"}`}>
                  <td className="p-2">{o.supplier.name}</td><td className="p-2">{fmtMoney(o.priceKg)}</td><td className="p-2">{o.moqKg} ק״ג</td><td className="p-2">{o.leadTimeDays} ימים</td>
                  <td className="p-2">{fmtDay(o.validFrom)}–{o.validTo ? fmtDay(o.validTo) : "פתוח"}</td>
                  <td className="p-2">{o.id === g.bestId ? <Pill tone="ok">הזול בתוקף</Pill> : !o.valid ? <Pill>לא בתוקף</Pill> : null}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
      ))}
    </div>
  );
}
