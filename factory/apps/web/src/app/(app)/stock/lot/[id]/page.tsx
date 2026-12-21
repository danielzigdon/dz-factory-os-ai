import Link from "next/link";
import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { lotTrace } from "@/server/stock";
import { HttpError } from "@/server/errors";
import { Card, Pill } from "@/components/ui";

const ACTION: Record<string, string> = {
  receive: "קליטה", open: "פתיחת אריזה", transfer_out: "העברה החוצה", transfer_in: "העברה פנימה", reserve: "הקצאה", unreserve: "ביטול הקצאה",
  issue: "ניפוק", consume: "צריכה", return: "החזרה להסגר", hold: "העברה להסגר", release: "שחרור מהסגר", scrap: "פסילה",
  adjust_add: "תיקון ספירה (+)", adjust_remove: "תיקון ספירה (−)",
};

/** LOCAL-16: one supplier lot from the source document through every location and movement. */
export default async function LotTracePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  if (!grantFor(actor.role, "stock", "read")) notFound();
  let t: Awaited<ReturnType<typeof lotTrace>>;
  try { t = await lotTrace(actor, (await params).id); }
  catch (e) { if (e instanceof HttpError) notFound(); throw e; }
  return <div className="space-y-4">
    <Link className="underline" href="/stock">חזרה למלאי</Link>
    <h1 className="text-2xl font-bold">מעקב אצווה {t.lot.lot}</h1>
    <Card className="space-y-1 text-sm" aria-label="סיכום אצווה">
      <p>{t.lot.sku} · {t.lot.ral} · {t.lot.finish}</p>
      <p>לפי מסמכי מקור שנקלטו: {t.documentedGrams} גרם · נשקל בקליטה: {t.receivedGrams} גרם · פער קליטה {t.varianceGrams} גרם</p>
      <p>במלאי בכל המיקומים: {t.onHand} גרם · מנופק לייצור: {t.issuedOutstanding} · נצרך: {t.consumed} · נפסל: {t.scrapped}</p>
      <p className={t.unexplained === 0 ? "text-success" : "text-danger"}>{t.unexplained === 0 ? "היתרה מוסברת במלואה" : `פער לא מוסבר: ${t.unexplained} גרם · יש לפתוח בקשת תיקון ספירה לבירור`}</p>
      {t.pendingDocuments.length > 0 && <p className="text-warning">מסמכים שלא נקלטו: {t.pendingDocuments.map((d) => `${d.documentNo} (${d.status}, ${d.expectedGrams} גרם)`).join(", ")}</p>}
    </Card>
    <Card><h2 className="font-semibold">מיקומים</h2>
      <ul className="text-sm">{t.locations.map((l) => <li key={l.id}>{l.location} · זמין {l.available} · שמור {l.reserved} · בהסגר {l.held} · <Pill>{l.opened ? "נפתחה" : "סגורה"}</Pill></li>)}</ul>
    </Card>
    <Card><h2 className="font-semibold">ציר תנועות</h2>
      <ol aria-label="ציר תנועות" className="text-sm">{t.timeline.map((m, i) => <li key={i}>
        {m.at.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })} · {m.location} · {ACTION[m.action] ?? m.action} · {m.grams} גרם · על המדף {m.shelf} · {m.reason}
      </li>)}</ol>
    </Card>
  </div>;
}
