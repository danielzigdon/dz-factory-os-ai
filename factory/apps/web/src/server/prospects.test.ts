import { randomUUID } from "node:crypto";
import { beforeEach, expect, it } from "vitest";
import { resetDb } from "@/test/helpers";
import { db } from "./db";
import { evaluateProspects } from "./prospects";
import { askAssistant } from "./assistant";

beforeEach(resetDb);
const now = new Date("2026-12-20T10:00:00Z");
const byId = async () => Object.fromEntries((await evaluateProspects(undefined, now)).map((p) => [p.id, p]));

it("LOCAL-22: reasons, source and date; missing or stale source, duplicates and do-not-contact block the draft", async () => {
  const p = await byId();
  expect(p["fx-02"]).toMatchObject({ score: 100, interest: true, blocks: [] });
  expect(p["fx-02"]!.reasons).toEqual(expect.arrayContaining(["ענף מעקות", "אזור שפלה"]));
  expect(p["fx-02"]!.draft).toContain("לכבוד מנהל/ת ייצור");
  expect(p["fx-02"]!.draft).toContain("לא נשלחה");
  expect(p["fx-01"]).toMatchObject({ interest: false, blocks: [] });
  expect(p["fx-03"]).toMatchObject({ blocks: ["NO_SOURCE"], draft: null });
  expect(p["fx-04"]).toMatchObject({ blocks: ["STALE_SOURCE"], draft: null });
  expect(p["fx-05"]).toMatchObject({ blocks: ["DUPLICATE"], duplicateOf: "fx-01", draft: null });
  expect(p["fx-06"]).toMatchObject({ blocks: ["DO_NOT_CONTACT"], draft: null });
});

it("LOCAL-22: an existing customer, lead or supplier is excluded", async () => {
  await db.customer.create({ data: { legalName: "מעקות הדגמה בע״מ (דמו)", businessId: null } });
  await db.lead.create({ data: { source: "manual", sourceEventId: "p1", contactName: "דמו", companyName: "מסגריית הדגמה א׳ (דמו)" } });
  await db.supplier.create({ data: { name: "צבעי השפלה (דמו)" } });
  const p = await byId();
  expect(p["fx-01"]!.blocks).toContain("EXISTING_LEAD");
  expect(p["fx-07"]!.blocks).toContain("SUPPLIER");
  expect(p["fx-02"]!.blocks).toEqual([]); // "בע״מ" makes it a different name; no guessing on partial names
});

it("LOCAL-22: the assistant shows ranked drafts and blocked candidates, and nothing is created or sent", async () => {
  const sales = { id: randomUUID(), role: "sales", active: true, teamId: null };
  const r = await askAssistant(sales, "prospects", undefined, now);
  expect(r.rows[0]!.detail).toContain("מעקות הדגמה");
  expect(r.rows.find((x) => x.detail.includes("רהיטי מתכת בלי מקור"))!.detail).toContain("חסום: אין מקור ותאריך");
  expect(r.note).toContain("שום פנייה לא נשלחה");
  expect(await db.lead.count()).toBe(0);
  await expect(askAssistant({ ...sales, role: "warehouse" }, "prospects", undefined, now)).rejects.toMatchObject({ status: 403 });
});
