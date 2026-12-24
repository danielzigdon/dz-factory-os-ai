import Link from "next/link";
import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { getImport } from "@/server/imports";
import { Card, Pill } from "@/components/ui";
import { ApplyForm } from "../forms";

const KIND_LABEL: Record<string, string> = { customers: "לקוחות", suppliers: "ספקים", spare_parts: "חלקי חילוף" };
const STATUS: Record<string, { label: string; tone: "ok" | "info" | "neutral" | "danger" }> = {
  new: { label: "חדש", tone: "ok" }, update: { label: "עדכון", tone: "info" }, same: { label: "כבר קיים", tone: "neutral" }, error: { label: "שגיאה", tone: "danger" },
};

export default async function ImportPreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  if (!grantFor(actor.role, "imports", "write")) notFound();
  const b = await getImport(actor, (await params).id);
  if (!b) notFound();
  const s = b.summary;
  const parts = b.kind === "spare_parts";
  return <div className="space-y-4">
    <p><Link className="underline" href="/import">חזרה לייבוא</Link></p>
    <h1 className="text-2xl font-bold">ייבוא {KIND_LABEL[b.kind]} · {b.fileName}</h1>
    <Card className="space-y-2">
      <p>גיליון: {s.sheet} · {s.total} שורות: <b>{s.new}</b> חדשות, <b>{s.update}</b> עדכונים, {s.same} כבר קיימות, <b className={s.error ? "text-danger" : ""}>{s.error}</b> שגיאות.</p>
      {b.appliedAt ? <p role="status"><Pill tone="ok">נשמר</Pill> הייבוא נשמר. {parts ? <Link className="underline" href="/spare-parts">למסך חלקי החילוף</Link> : b.kind === "customers" ? <Link className="underline" href="/customers">למסך הלקוחות</Link> : null}</p>
        : <>
          <p className="text-sm text-text-secondary">שום דבר עוד לא נשמר. שורות עם שגיאה ושורות שכבר קיימות יידלגו.</p>
          <ApplyForm id={b.id} count={s.new + s.update} />
        </>}
    </Card>
    <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="שורות הקובץ">
      <table className="w-full min-w-[40rem] text-sm">
        <thead><tr className="text-text-secondary">{["שורה", "מצב", parts ? "מק״ט" : "שם", parts ? "תיאור" : "פרטים", parts ? "כמות" : "", "הערה"].map((x, i) => <th key={i} scope="col" className="p-2 text-start">{x}</th>)}</tr></thead>
        <tbody>{b.rows.slice(0, 500).map((r) => <tr key={r.line} className="border-t border-border align-top">
          <td className="p-2">{r.line}</td>
          <td className="p-2"><Pill tone={STATUS[r.status]!.tone}>{STATUS[r.status]!.label}</Pill></td>
          <td className="p-2" dir="auto">{String((parts ? r.data.sku : r.data.name) ?? "")}</td>
          <td className="p-2" dir="auto">{parts ? String(r.data.name ?? "") : [r.data.businessId, r.data.phone, r.data.email, r.data.contact].filter(Boolean).join(" · ")}</td>
          <td className="p-2">{parts ? String(r.data.quantity ?? "") : ""}</td>
          <td className="p-2">{r.errors.length ? <span className="text-danger">{r.errors.join(", ")}</span> : r.changes.length ? `יעודכן: ${r.changes.join(", ")}` : ""}</td>
        </tr>)}</tbody>
      </table>
      {b.rows.length > 500 && <p className="p-2 text-sm text-text-secondary">מוצגות 500 השורות הראשונות.</p>}
    </div>
  </div>;
}
