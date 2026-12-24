import { randomUUID } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { beforeEach, expect, it } from "vitest";
import { resetDb } from "@/test/helpers";
import { db } from "./db";
import { applyImport, getImport, parseRows, previewImport } from "./imports";
import { readXlsx } from "./xlsx";
import { listSpareParts, setSparePartQuantity } from "./spare-parts";

beforeEach(resetDb);
const manager = { id: randomUUID(), role: "manager", active: true };
const warehouse = { id: randomUUID(), role: "warehouse", active: true };

/** Builds a minimal synthetic .xlsx: shared strings for text, numbers inline, an optional title row first. */
function xlsx(rows: (string | number | null)[][], sheet = "גיליון1") {
  const shared: string[] = [];
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const col = (i: number) => String.fromCharCode(65 + i);
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => v === null ? "" : typeof v === "number"
    ? `<c r="${col(ci)}${ri + 1}"><v>${v}</v></c>`
    : `<c r="${col(ci)}${ri + 1}" t="s"><v>${shared.push(v) - 1}</v></c>`).join("")}</row>`).join("");
  return zipSync({
    "xl/workbook.xml": strToU8(`<workbook xmlns:r="r"><sheets><sheet name="${esc(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`),
    "xl/sharedStrings.xml": strToU8(`<sst>${shared.map((s) => `<si><t>${esc(s)}</t></si>`).join("")}</sst>`),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>${body}</sheetData></worksheet>`),
  });
}
const PARTS = [
  ["ספירת מלאי (דמו)"], [],
  ["#", 'מק"ט', "תיאור מוצר", "קטגוריה", "יחידה", "כמות במלאי", "מחיר ליח' לפני מע\"מ (₪)", "כמות שנספרה"],
  [1, "DEMO-001", "מנוע מסוע (דמו)", "מסוע", "יח'", 2, 1500, null],
  [2, "DEMO-002", "פילטר (דמו)", "פילטרים", "יח'", 5, 80.5, 4],
  [3, "DEMO-002", "פילטר כפול (דמו)", "פילטרים", "יח'", 1, null, null],
  [4, null, "שורה בלי מק״ט (דמו)", null, null, 1, null, null],
  [null, null, 'סה"כ', null, null, null, null, null],
];

it("reads headings below a title row, prefers the counted quantity and flags bad rows", () => {
  const { sheet, rows } = parseRows("spare_parts", readXlsx(xlsx(PARTS)));
  expect(sheet).toBe("גיליון1");
  expect(rows.map((r) => [r.line, r.status])).toEqual([[4, "new"], [5, "new"], [6, "error"], [7, "error"]]);
  expect(rows[1]!.data).toMatchObject({ sku: "DEMO-002", quantity: 4, unitPriceMinor: 8050 });
  expect(rows[2]!.errors[0]).toContain("כפול בקובץ");
  expect(rows[3]!.errors).toContain("חסר מק״ט");
});

it("refuses a file that is not xlsx, has no known columns, or an unknown kind", async () => {
  expect(() => readXlsx(strToU8("not a zip"))).toThrow();
  await expect(previewImport(manager, "spare_parts", { name: "x.xlsx", bytes: xlsx([["a", "b"], [1, 2]]) })).rejects.toMatchObject({ code: "COLUMNS_NOT_FOUND" });
  await expect(previewImport(manager, "orders", { name: "x.xlsx", bytes: xlsx(PARTS) })).rejects.toMatchObject({ code: "INVALID_KIND" });
  await expect(previewImport(warehouse, "spare_parts", { name: "x.xlsx", bytes: xlsx(PARTS) })).rejects.toMatchObject({ status: 403 });
});

it("preview writes nothing; apply writes once, then a re-import updates instead of duplicating", async () => {
  const id = await previewImport(manager, "spare_parts", { name: "parts.xlsx", bytes: xlsx(PARTS) });
  expect(await db.sparePart.count()).toBe(0);
  expect((await getImport(manager, id))!.summary).toMatchObject({ total: 4, new: 2, error: 2 });
  await applyImport(manager, id);
  await expect(applyImport(manager, id)).rejects.toMatchObject({ code: "ALREADY_APPLIED" });
  expect(await db.sparePart.count()).toBe(2);
  const again = PARTS.map((r) => (r[1] === "DEMO-001" ? [...r.slice(0, 5), 7, ...r.slice(6)] : r));
  const id2 = await previewImport(manager, "spare_parts", { name: "parts.xlsx", bytes: xlsx(again) });
  const b = (await getImport(manager, id2))!;
  expect(b.rows[0]).toMatchObject({ status: "update", changes: ["כמות 2 ← 7"] });
  expect(b.rows[1]!.status).toBe("same");
  await applyImport(manager, id2);
  expect((await db.sparePart.findUnique({ where: { sku: "DEMO-001" } }))!.quantity).toBe(7);
  expect(await db.auditEvent.count({ where: { entity: "imports", action: "apply" } })).toBe(2);
});

it("customers: existing ones are only filled in; a valid ח.פ or phone finds them", async () => {
  await db.customer.create({ data: { legalName: "מבני דמו בע״מ", phoneNormalized: "+972501234567" } });
  const file = xlsx([
    ["שם לקוח", "ח.פ", "טלפון", "מייל", "איש קשר"],
    ["מבני דמו (שם אחר)", null, "050-1234567", "office@demo.test", "רונית (דמו)"],
    ["לקוח חדש (דמו)", "516123452", null, "bad-email", null],
    ["לקוח שני (דמו)", "123", null, null, null],
  ]);
  const id = await previewImport(manager, "customers", { name: "c.xlsx", bytes: file });
  const rows = (await getImport(manager, id))!.rows;
  expect(rows.map((r) => r.status)).toEqual(["update", "error", "error"]);
  expect(rows[1]!.errors).toEqual(["מייל לא תקין"]);
  expect(rows[2]!.errors).toEqual(["ח.פ לא תקין"]);
  await applyImport(manager, id);
  const c = await db.customer.findMany({ include: { contacts: true } });
  expect(c).toHaveLength(1);
  expect(c[0]).toMatchObject({ legalName: "מבני דמו בע״מ", emailNormalized: "office@demo.test" });
  expect(c[0]!.contacts[0]!.name).toBe("רונית (דמו)");
});

it("suppliers: new and filled-in rows, names matched without case", async () => {
  await db.supplier.create({ data: { name: "Demo Powders" } });
  const id = await previewImport(manager, "suppliers", { name: "s.xlsx", bytes: xlsx([
    ["ספק", "איש קשר", "טלפון"], ["demo powders", "דנה (דמו)", "08-6000000"], ["ספק חדש (דמו)", null, null],
  ]) });
  await applyImport(manager, id);
  const s = await db.supplier.findMany({ orderBy: { name: "asc" } });
  expect(s.map((x) => [x.name, x.contactName])).toEqual([["Demo Powders", "דנה (דמו)"], ["ספק חדש (דמו)", null]]);
});

it("spare parts list hides prices from roles without cost, and a stale count is refused", async () => {
  const p = await db.sparePart.create({ data: { sku: "DEMO-9", name: "חלק (דמו)", quantity: 3, unitPriceMinor: 1000 } });
  expect((await listSpareParts(warehouse)).rows[0]!.unitPriceMinor).toBeNull();
  expect((await listSpareParts(manager)).totals.valueMinor).toBe(3000);
  await setSparePartQuantity(warehouse, { id: p.id, expected: 3, quantity: 2, reason: "שימוש בתיקון" });
  await expect(setSparePartQuantity(warehouse, { id: p.id, expected: 3, quantity: 1, reason: "ספירה" })).rejects.toMatchObject({ code: "STALE_QUANTITY" });
  await expect(setSparePartQuantity({ ...warehouse, role: "sales" }, { id: p.id, expected: 2, quantity: 1, reason: "x1" })).rejects.toMatchObject({ status: 403 });
  expect(await db.auditEvent.count({ where: { entity: "spare_parts" } })).toBe(1);
});
