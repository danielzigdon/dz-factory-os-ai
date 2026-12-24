import "server-only";
import type { Actor } from "@yc/domain";
import { normalizeBusinessId, normalizeEmail, normalizePhone } from "@yc/domain";
import type { Prisma } from "@yc/db";
import { audit } from "./audit";
import { authorize } from "./actor";
import { db } from "./db";
import { badRequest, conflict } from "./errors";
import { readXlsx, type Cell } from "./xlsx";

// IMPORT-01: Excel import of customers, suppliers and spare parts. Upload → preview (nothing written) → a manager
// confirms → one transaction. Existing customers and suppliers are only filled in, never overwritten; a spare part
// with the same SKU takes the file's values (the file is a stock count). Duplicates inside the file are refused.

export const IMPORT_KINDS = ["customers", "suppliers", "spare_parts"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export const MAX_IMPORT_BYTES = 2_500_000;
const MAX_IMPORT_ROWS = 2_000;

type Field = string;
/** Column headings accepted for each field, compared after normalizing (spaces, quotes and case removed). */
const COLUMNS: Record<ImportKind, Record<Field, string[]>> = {
  customers: {
    name: ["שם לקוח", "שם הלקוח", "לקוח", "שם חברה", "חברה", "שם", "company", "customer", "name"],
    businessId: ["ח.פ", "חפ", "ח.פ.", "מספר עוסק", "עוסק מורשה", "ע.מ", "מספר חברה", "business id", "vat id"],
    phone: ["טלפון", "נייד", "טלפון נייד", "phone", "mobile"],
    email: ["מייל", "אימייל", "דואל", "דוא\"ל", "email", "e-mail"],
    contact: ["איש קשר", "שם איש קשר", "contact"],
  },
  suppliers: {
    name: ["שם ספק", "ספק", "שם", "supplier", "name"],
    contact: ["איש קשר", "שם איש קשר", "contact"],
    phone: ["טלפון", "נייד", "phone", "mobile"],
    email: ["מייל", "אימייל", "דואל", "email", "e-mail"],
    notes: ["הערות", "notes"],
  },
  spare_parts: {
    sku: ["מק\"ט", "מקט", "sku", "part number"],
    name: ["תיאור מוצר", "תיאור", "שם פריט", "שם חלק", "part (identified)", "part", "description"],
    makerModel: ["יצרן / דגם", "יצרן/דגם", "דגם", "יצרן", "model"],
    category: ["קטגוריה", "category"],
    condition: ["מצב", "condition"],
    unit: ["יחידה", "יחידת מידה", "unit"],
    quantity: ["כמות במלאי", "כמות", "qty", "quantity"],
    counted: ["כמות שנספרה", "counted"],
    unitPrice: ["מחיר ליח' לפני מע\"מ (₪)", "מחיר ליחידה", "מחיר", "price"],
    location: ["מיקום", "location"],
    notes: ["הערות", "notes"],
  },
};
const REQUIRED: Record<ImportKind, Field[]> = { customers: ["name"], suppliers: ["name"], spare_parts: ["sku", "name"] };

const norm = (s: string) => s.toLowerCase().replace(/["'״׳`()₪.\s/]/g, "");
const str = (c: Cell | undefined, max = 200) => {
  if (c === null || c === undefined) return null;
  const v = String(c).replace(/\s+/g, " ").trim();
  return v ? v.slice(0, max) : null;
};

export interface ImportRow {
  line: number;
  status: "new" | "update" | "same" | "error";
  data: Record<string, string | number | null>;
  errors: string[];
  changes: string[];
  existingId?: string;
}

/** Finds the sheet and heading row that match the kind best, and maps headings to fields. */
export function locateTable(kind: ImportKind, sheets: { name: string; rows: Cell[][] }[]) {
  let best: { sheet: string; header: number; map: Map<Field, number>; rows: Cell[][] } | null = null;
  for (const s of sheets) {
    for (let r = 0; r < Math.min(15, s.rows.length); r++) {
      const map = new Map<Field, number>();
      (s.rows[r] ?? []).forEach((cell, col) => {
        const h = typeof cell === "string" ? norm(cell) : "";
        if (!h) return;
        for (const [field, names] of Object.entries(COLUMNS[kind])) {
          if (!map.has(field) && names.some((n) => norm(n) === h)) map.set(field, col);
        }
      });
      if (REQUIRED[kind].every((f) => map.has(f)) && (!best || map.size > best.map.size)) best = { sheet: s.name, header: r, map, rows: s.rows };
    }
  }
  if (!best) throw badRequest("COLUMNS_NOT_FOUND");
  return best;
}

/** Pure parse: file rows → typed rows with errors. Existing-record matching happens in `previewImport`. */
export function parseRows(kind: ImportKind, sheets: { name: string; rows: Cell[][] }[]): { sheet: string; rows: ImportRow[] } {
  const t = locateTable(kind, sheets);
  const out: ImportRow[] = [];
  const seen = new Map<string, number>();
  for (let r = t.header + 1; r < t.rows.length; r++) {
    const cells = t.rows[r] ?? [];
    const get = (f: Field) => (t.map.has(f) ? cells[t.map.get(f)!] : undefined);
    if (!cells.some((c) => c !== null && c !== "")) continue;
    const errors: string[] = [];
    const data: Record<string, string | number | null> = {};
    if (kind === "spare_parts") {
      data.sku = str(get("sku"), 60);
      data.name = str(get("name"));
      if (!data.sku && !data.name) continue;
      if (!data.sku) { if (/סה"?כ|total/i.test(String(data.name))) continue; errors.push("חסר מק״ט"); }
      if (!data.name) errors.push("חסר תיאור");
      for (const f of ["makerModel", "category", "condition", "unit", "location", "notes"]) data[f] = str(get(f));
      data.unit ??= "יח'";
      const counted = get("counted"), qty = get("quantity");
      const q = counted !== null && counted !== undefined && counted !== "" ? counted : qty;
      const n = q === null || q === undefined || q === "" ? 0 : Number(q);
      if (!Number.isInteger(n) || n < 0 || n > 1_000_000) errors.push("כמות לא תקינה");
      data.quantity = Number.isInteger(n) ? n : null;
      const p = get("unitPrice");
      const price = p === null || p === undefined || p === "" ? null : Number(p);
      if (price !== null && (!Number.isFinite(price) || price < 0 || price > 10_000_000)) errors.push("מחיר לא תקין");
      data.unitPriceMinor = price !== null && Number.isFinite(price) ? Math.round(price * 100) : null;
    } else {
      data.name = str(get("name"));
      if (!data.name) { if (!cells.some((c) => str(c))) continue; errors.push("חסר שם"); }
      data.contact = str(get("contact"), 120);
      const phoneRaw = str(get("phone"), 40), emailRaw = str(get("email"), 200);
      data.phone = normalizePhone(phoneRaw);
      data.email = normalizeEmail(emailRaw);
      if (phoneRaw && !data.phone) errors.push("טלפון לא תקין");
      if (emailRaw && !data.email) errors.push("מייל לא תקין");
      if (kind === "customers") {
        const b = normalizeBusinessId(str(get("businessId"), 20));
        data.businessId = b.valid; data.businessIdRaw = b.raw;
        if (b.raw && !b.valid) errors.push("ח.פ לא תקין");
      } else data.notes = str(get("notes"), 500);
    }
    const key = kind === "spare_parts" ? String(data.sku ?? "").toUpperCase()
      : kind === "customers" && data.businessId ? `b:${data.businessId}` : `n:${String(data.name ?? "").toLowerCase()}`;
    if (key && key !== "n:") {
      if (seen.has(key)) errors.push(`כפול בקובץ (שורה ${seen.get(key)})`);
      else seen.set(key, r + 1);
    }
    out.push({ line: r + 1, status: errors.length ? "error" : "new", data, errors, changes: [] });
    if (out.length > MAX_IMPORT_ROWS) throw badRequest("TOO_MANY_ROWS");
  }
  if (!out.length) throw badRequest("NO_ROWS");
  return { sheet: t.sheet, rows: out };
}

type Tx = Prisma.TransactionClient;
const LABEL: Record<string, string> = {
  phone: "טלפון", email: "מייל", businessId: "ח.פ", contact: "איש קשר", notes: "הערות", name: "תיאור", makerModel: "יצרן/דגם",
  category: "קטגוריה", condition: "מצב", unit: "יחידה", quantity: "כמות", unitPriceMinor: "מחיר", location: "מיקום",
};

/** Marks each valid row new / update / same against what is stored now. Used by preview and again at apply time. */
async function match(tx: Tx | typeof db, kind: ImportKind, rows: ImportRow[]) {
  for (const row of rows) {
    if (row.errors.length) { row.status = "error"; continue; }
    const d = row.data;
    row.changes = []; row.existingId = undefined;
    if (kind === "spare_parts") {
      const cur = await tx.sparePart.findUnique({ where: { sku: String(d.sku) } });
      if (!cur) { row.status = "new"; continue; }
      row.existingId = cur.id;
      for (const f of ["name", "makerModel", "category", "condition", "unit", "quantity", "unitPriceMinor", "location", "notes"] as const) {
        if ((cur[f] ?? null) !== (d[f] ?? null) && !(d[f] === null && f !== "quantity")) row.changes.push(f === "quantity" ? `כמות ${cur.quantity} ← ${d.quantity}` : LABEL[f]!);
      }
    } else if (kind === "customers") {
      const or: Prisma.CustomerWhereInput[] = [{ legalName: { equals: String(d.name), mode: "insensitive" } }];
      if (d.businessId) or.unshift({ businessId: String(d.businessId) });
      if (d.phone) or.push({ phoneNormalized: String(d.phone) });
      if (d.email) or.push({ emailNormalized: String(d.email) });
      const cur = await tx.customer.findFirst({ where: { mergedIntoId: null, OR: or } });
      if (!cur) { row.status = "new"; continue; }
      row.existingId = cur.id;
      if (d.businessId && !cur.businessId) row.changes.push(LABEL.businessId!);
      if (d.phone && !cur.phoneNormalized) row.changes.push(LABEL.phone!);
      if (d.email && !cur.emailNormalized) row.changes.push(LABEL.email!);
    } else {
      const cur = await tx.supplier.findFirst({ where: { name: { equals: String(d.name), mode: "insensitive" } } });
      if (!cur) { row.status = "new"; continue; }
      row.existingId = cur.id;
      for (const [f, c] of [["contact", "contactName"], ["phone", "phoneNormalized"], ["email", "emailNormalized"], ["notes", "notes"]] as const) {
        if (d[f] && !cur[c]) row.changes.push(LABEL[f]!);
      }
    }
    row.status = row.changes.length ? "update" : "same";
  }
  return rows;
}

export function summarize(rows: ImportRow[]) {
  const s = { total: rows.length, new: 0, update: 0, same: 0, error: 0 };
  for (const r of rows) s[r.status]++;
  return s;
}

export async function previewImport(actor: Actor, kind: string, file: { name: string; bytes: Uint8Array }) {
  authorize(actor, "imports", "write");
  if (!IMPORT_KINDS.includes(kind as ImportKind)) throw badRequest("INVALID_KIND");
  if (!file.bytes.length) throw badRequest("NO_FILE");
  if (file.bytes.length > MAX_IMPORT_BYTES) throw badRequest("IMPORT_TOO_LARGE");
  if (!/\.xlsx$/i.test(file.name)) throw badRequest("NOT_XLSX");
  const { sheet, rows } = parseRows(kind as ImportKind, readXlsx(file.bytes));
  await match(db, kind as ImportKind, rows);
  const summary = { ...summarize(rows), sheet };
  const batch = await db.importBatch.create({ data: {
    kind, fileName: file.name.slice(0, 200), rows: rows as unknown as Prisma.InputJsonValue,
    summary: summary as Prisma.InputJsonValue, createdById: actor.id,
  } });
  return batch.id;
}

export async function getImport(actor: Actor, id: string) {
  authorize(actor, "imports", "write");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const b = await db.importBatch.findUnique({ where: { id } });
  return b ? { ...b, rows: b.rows as unknown as ImportRow[], summary: b.summary as ReturnType<typeof summarize> & { sheet: string } } : null;
}

export async function listImports(actor: Actor) {
  authorize(actor, "imports", "write");
  return db.importBatch.findMany({ orderBy: { createdAt: "desc" }, take: 20, select: { id: true, kind: true, fileName: true, summary: true, createdAt: true, appliedAt: true } });
}

/** Writes the confirmed preview. Rows are matched again inside the transaction, so a record added meanwhile is
 * updated rather than duplicated. A batch applies once. */
export async function applyImport(actor: Actor, id: string) {
  authorize(actor, "imports", "write");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('import-apply'))`;
    const b = await tx.importBatch.findUnique({ where: { id } });
    if (!b) throw badRequest("NOT_FOUND");
    if (b.appliedAt) throw conflict("ALREADY_APPLIED");
    const kind = b.kind as ImportKind;
    const rows = await match(tx, kind, b.rows as unknown as ImportRow[]);
    for (const row of rows) {
      const d = row.data;
      if (row.status === "error" || row.status === "same") continue;
      if (kind === "spare_parts") {
        const data = { name: String(d.name), makerModel: d.makerModel as string | null, category: d.category as string | null,
          condition: d.condition as string | null, unit: String(d.unit ?? "יח'"), quantity: Number(d.quantity ?? 0),
          unitPriceMinor: d.unitPriceMinor as number | null, location: d.location as string | null, notes: d.notes as string | null };
        if (row.existingId) {
          const keep = Object.fromEntries(Object.entries(data).filter(([k, v]) => v !== null || k === "quantity"));
          await tx.sparePart.update({ where: { id: row.existingId }, data: keep });
        } else await tx.sparePart.create({ data: { sku: String(d.sku), ...data } });
      } else if (kind === "customers") {
        const fill = { businessId: d.businessId as string | null, businessIdRaw: d.businessIdRaw as string | null,
          phoneNormalized: d.phone as string | null, emailNormalized: d.email as string | null };
        let customerId = row.existingId;
        if (customerId) {
          const cur = (await tx.customer.findUnique({ where: { id: customerId } }))!;
          const data: Record<string, string> = {};
          if (fill.businessId && !cur.businessId) { data.businessId = fill.businessId; if (fill.businessIdRaw) data.businessIdRaw = fill.businessIdRaw; }
          if (fill.phoneNormalized && !cur.phoneNormalized) data.phoneNormalized = fill.phoneNormalized;
          if (fill.emailNormalized && !cur.emailNormalized) data.emailNormalized = fill.emailNormalized;
          await tx.customer.update({ where: { id: customerId }, data });
        } else {
          customerId = (await tx.customer.create({ data: { legalName: String(d.name), ...fill } })).id;
        }
        if (d.contact && !(await tx.customerContact.findFirst({ where: { customerId, name: String(d.contact) } }))) {
          await tx.customerContact.create({ data: { customerId, name: String(d.contact), phoneNormalized: fill.phoneNormalized, emailNormalized: fill.emailNormalized } });
        }
      } else {
        const fill = { contactName: d.contact as string | null, phoneNormalized: d.phone as string | null,
          emailNormalized: d.email as string | null, notes: d.notes as string | null };
        if (row.existingId) {
          const cur = (await tx.supplier.findUnique({ where: { id: row.existingId } }))!;
          const data = Object.fromEntries(Object.entries(fill).filter(([k, v]) => v && !cur[k as keyof typeof fill]));
          await tx.supplier.update({ where: { id: row.existingId }, data });
        } else await tx.supplier.create({ data: { name: String(d.name), ...fill } });
      }
    }
    const summary = { ...summarize(rows), sheet: (b.summary as { sheet?: string }).sheet ?? "" };
    await tx.importBatch.update({ where: { id }, data: { appliedAt: new Date(), appliedById: actor.id,
      rows: rows as unknown as Prisma.InputJsonValue, summary: summary as Prisma.InputJsonValue } });
    await audit(tx, { actorId: actor.id, entity: "imports", entityId: id, action: "apply", after: { kind, fileName: b.fileName, ...summary } });
    return summary;
  }, { timeout: 60_000, maxWait: 10_000 });
}
