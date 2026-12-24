import Link from "next/link";
import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { listSpareParts } from "@/server/spare-parts";
import { Card, btnGhost, input } from "@/components/ui";
import { QuantityForm } from "./forms";

const money = (minor: number) => new Intl.NumberFormat("he-IL", { style: "currency", currency: "ILS", maximumFractionDigits: 0 }).format(minor / 100);

/** SPARES-01: spare parts for the line and machines, separate from powder stock. */
export default async function SparePartsPage({ searchParams }: { searchParams: Promise<{ q?: string; c?: string }> }) {
  const actor = await requireActor();
  if (!grantFor(actor.role, "spare_parts", "read")) notFound();
  const { q = "", c = "" } = await searchParams;
  const { rows, totals, categories, showPrice } = await listSpareParts(actor, q, c);
  const canEdit = !!grantFor(actor.role, "spare_parts", "update");
  return <div className="space-y-4">
    <h1 className="text-2xl font-bold">חלקי חילוף</h1>
    <form role="search" className="flex flex-wrap items-end gap-2">
      <label className="block text-sm">חיפוש<input name="q" defaultValue={q} placeholder="מק״ט, תיאור או דגם" className={`${input} w-64`} /></label>
      <label className="block text-sm">קטגוריה
        <select name="c" defaultValue={c} className={`${input} w-56`}>
          <option value="">הכול</option>
          {categories.map((x) => <option key={x.name ?? ""} value={x.name ?? ""}>{x.name ?? "ללא קטגוריה"} ({x.count})</option>)}
        </select>
      </label>
      <button className={btnGhost}>סינון</button>
      {grantFor(actor.role, "imports", "write") && <Link href="/import" className={btnGhost}>ייבוא מ-Excel</Link>}
    </form>
    <p className="text-sm">{totals.items} פריטים · {totals.units} יחידות{totals.valueMinor !== null && <> · שווי מוערך לפני מע״מ {money(totals.valueMinor)}</>}</p>
    {rows.length === 0 ? <Card><p className="text-sm text-text-secondary">אין חלקי חילוף להצגה. אפשר להכניס אותם בייבוא מ-Excel.</p></Card> : (
      <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="רשימת חלקי חילוף">
        <table className="w-full min-w-[48rem] text-sm">
          <thead><tr className="text-text-secondary">{["מק״ט", "תיאור", "קטגוריה", "מצב", "כמות", ...(showPrice ? ["מחיר ליחידה"] : []), ...(canEdit ? [""] : [])].map((x, i) => <th key={i} scope="col" className="p-2 text-start">{x || <span className="sr-only">פעולות</span>}</th>)}</tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id} className="border-t border-border align-top">
            <td className="p-2" dir="ltr">{r.sku}</td>
            <td className="p-2">{r.name}{r.makerModel && <span className="block text-xs text-text-secondary" dir="auto">{r.makerModel}</span>}</td>
            <td className="p-2">{r.category}</td>
            <td className="p-2">{r.condition}</td>
            <td className="p-2">{r.quantity} {r.unit}</td>
            {showPrice && <td className="p-2">{r.unitPriceMinor === null ? "—" : money(r.unitPriceMinor)}</td>}
            {canEdit && <td className="p-2"><QuantityForm id={r.id} sku={r.sku} quantity={r.quantity} /></td>}
          </tr>)}</tbody>
        </table>
      </div>
    )}
  </div>;
}
