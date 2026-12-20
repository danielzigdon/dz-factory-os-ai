import Link from "next/link";
import { requireActor } from "@/lib/session";
import { listCustomers } from "@/server/mirror";
import { Card } from "@/components/ui";
import { input, btnGhost } from "@/components/ui";

/** S03 list: CRM and Priority-mirrored customers, searchable. */
export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const actor = await requireActor();
  const { q = "" } = await searchParams;
  const rows = await listCustomers(actor, q);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">לקוחות</h1>
      <form role="search" className="flex max-w-lg gap-2">
        <label htmlFor="cq" className="sr-only">חיפוש לקוח</label>
        <input id="cq" name="q" defaultValue={q} placeholder="שם, מספר לקוח או עיר" className={input} />
        <button className={btnGhost}>חיפוש</button>
      </form>
      {rows.length === 0 ? <Card><p className="text-sm text-text-secondary">לא נמצאו לקוחות.</p></Card> : (
        <ul className="grid gap-2 md:grid-cols-2">
          {rows.map((c) => (
            <li key={c.id}>
              <Link href={`/customers/${c.id}`} className="block rounded-card border border-border bg-surface p-4 hover:bg-surface-raised">
                <span className="block font-semibold">{c.legalName}</span>
                <span className="block text-sm text-text-secondary">
                  {c.priorityCustomerId ? `Priority ${c.priorityCustomerId}` : "לא מקושר ל-Priority"}{c.city ? ` · ${c.city}` : ""} · הזמנות {c._count.orders} · פניות {c._count.leads}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
