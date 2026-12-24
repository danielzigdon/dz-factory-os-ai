import Link from "next/link";
import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { listImports } from "@/server/imports";
import { Card, Pill } from "@/components/ui";
import { UploadForm } from "./forms";

const KIND_LABEL: Record<string, string> = { customers: "לקוחות", suppliers: "ספקים", spare_parts: "חלקי חילוף" };

/** IMPORT-01: Excel import with a preview before anything is saved. */
export default async function ImportPage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "imports", "write")) notFound();
  const batches = await listImports(actor);
  return <div className="space-y-4">
    <h1 className="text-2xl font-bold">ייבוא מ-Excel</h1>
    <Card className="space-y-3"><UploadForm /></Card>
    <Card className="space-y-2 text-sm">
      <h2 className="font-semibold">אילו עמודות המערכת מזהה</h2>
      <p><b>לקוחות:</b> שם לקוח (חובה), ח.פ, טלפון, מייל, איש קשר.</p>
      <p><b>ספקים:</b> שם ספק (חובה), איש קשר, טלפון, מייל, הערות.</p>
      <p><b>חלקי חילוף:</b> מק״ט ותיאור (חובה), יצרן / דגם, קטגוריה, מצב, יחידה, כמות במלאי או כמות שנספרה, מחיר ליחידה, מיקום, הערות.</p>
      <p className="text-text-secondary">לקוח או ספק שכבר קיים לא נדרס: המערכת רק משלימה פרטים חסרים. חלק חילוף עם אותו מק״ט מתעדכן לפי הקובץ. שורות כפולות או שגויות לא נשמרות.</p>
    </Card>
    {batches.length > 0 && <Card className="space-y-2">
      <h2 className="font-semibold">ייבואים אחרונים</h2>
      <ul className="space-y-1 text-sm">{batches.map((b) => <li key={b.id}>
        <Link className="underline" href={`/import/${b.id}`}>{KIND_LABEL[b.kind] ?? b.kind} · {b.fileName}</Link>{" "}
        {b.appliedAt ? <Pill tone="ok">נשמר</Pill> : <Pill>תצוגה מקדימה</Pill>}
      </li>)}</ul>
    </Card>}
  </div>;
}
