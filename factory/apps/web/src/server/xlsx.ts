// IMPORT-01: minimal, read-only .xlsx reader (values only, no formulas evaluated, no macros, no images).
// An .xlsx file is a zip of XML parts. Only the workbook, its relationships, shared strings and worksheets are
// decompressed, each with a size cap, so a "zip bomb" or a huge embedded photo never reaches memory.
import { unzipSync } from "fflate";
import { badRequest } from "./errors";

export type Cell = string | number | boolean | null;
export interface Sheet { name: string; rows: Cell[][] }

const MAX_PART_BYTES = 30_000_000;
const MAX_ROWS = 5_000;
const MAX_COLS = 40;

const decode = (s: string) => s
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, "&");
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
/** Text of every <t> inside a shared string or inline string (rich text runs are joined). */
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1]!)).join("");
const colIndex = (ref: string) => {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

export function readXlsx(bytes: Uint8Array): Sheet[] {
  let parts: Record<string, Uint8Array>;
  try {
    parts = unzipSync(bytes, {
      filter: (f) => (f.name === "xl/workbook.xml" || f.name === "xl/_rels/workbook.xml.rels" || f.name === "xl/sharedStrings.xml"
        || /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name)) && f.originalSize <= MAX_PART_BYTES,
    });
  } catch {
    throw badRequest("NOT_XLSX");
  }
  const text = (name: string) => (parts[name] ? new TextDecoder().decode(parts[name]) : null);
  const workbook = text("xl/workbook.xml");
  const rels = text("xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) throw badRequest("NOT_XLSX");
  const shared = [...(text("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]!));
  const target = new Map([...rels.matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attr(m[0], "Id"), attr(m[0], "Target")]));
  const sheets: Sheet[] = [];
  for (const m of workbook.matchAll(/<sheet\s[^>]*\/?>/g)) {
    const name = decode(attr(m[0], "name") ?? "");
    const t = target.get(attr(m[0], "r:id"))?.replace(/^\/?(xl\/)?/, "");
    const xml = t ? text(`xl/${t}`) : null;
    if (!xml) continue;
    const rows: Cell[][] = [];
    for (const r of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const rowNo = Number(attr(r[0], "r") ?? rows.length + 1);
      if (rowNo > MAX_ROWS) throw badRequest("TOO_MANY_ROWS");
      const row: Cell[] = [];
      for (const c of r[2]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const col = colIndex(attr(c[0], "r") ?? "");
        if (col < 0 || col >= MAX_COLS) continue;
        const type = attr(c[0], "t");
        const body = c[2] ?? "";
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let value: Cell = null;
        if (type === "s" && v !== undefined) value = shared[Number(v)] ?? null;
        else if (type === "inlineStr") value = textOf(body);
        else if (type === "str" && v !== undefined) value = decode(v);
        else if (type === "b" && v !== undefined) value = v === "1";
        else if (type === "e") value = null;
        else if (v !== undefined) value = Number.isFinite(Number(v)) ? Number(v) : decode(v);
        row[col] = value;
      }
      rows[rowNo - 1] = Array.from(row, (x) => x ?? null);
    }
    sheets.push({ name, rows: Array.from(rows, (x) => x ?? []) });
  }
  if (!sheets.length) throw badRequest("NOT_XLSX");
  return sheets;
}
