import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "./db";
import { resetDb } from "@/test/helpers";
import { loadFloorExercise, receiveUnit, applyFloorAction } from "./floor";
import { confirmBalanceObservation, confirmReceipt, decideAdjustment, lotTrace, movePowder, observeReceipt, openPackage, requestAdjustment, transferPowder } from "./stock";

beforeEach(resetDb);
const act = (role: string) => ({ id: randomUUID(), role, active: true });
const warehouse = act("warehouse"), quality = act("quality"), lead = act("production_lead");
const source = { documentNo: "DN-DEMO-X", lineNo: 1, sku: "POWDER-01", lot: "LOT-X", site: "DEMO-SITE", location: "A1",
  expectedRal: "RAL 9005", expectedFinish: "מט", expectedGrams: 25000,
  mailAt: new Date("2026-12-18T08:00Z"), deliveryAt: new Date("2026-12-19T08:00Z") };
const now = new Date("2026-12-20T12:00Z");
const evidence = (receiptId: string) => ({ receiptId, actualRal: "RAL 9005", actualFinish: "מט", grossGrams: 26000,
  tareGrams: 1000, physicalAt: new Date("2026-12-19T09:00Z"), evidenceRef: "מדידה סינתטית" });
async function receipt() { return observeReceipt(warehouse, source); }
async function lot() {
  const r = await receipt(); const result = await confirmReceipt(warehouse, evidence(r.id), now);
  if (typeof result.lotId !== "string") throw new Error("not recorded");
  return result.lotId;
}
describe("receipt acceptance", () => {
  it("TC-RCV-01 · same document is idempotent; another document stays separate", async () => {
    const a = await receipt(), again = await receipt(), b = await observeReceipt(warehouse, { ...source, documentNo: "DN-DEMO-Y" });
    expect(again.id).toBe(a.id); expect(b.id).not.toBe(a.id);
    expect(await db.powderReceipt.count()).toBe(2); expect(await db.powderMovement.count()).toBe(0);
  });
  it("TC-RCV-02 · no independent evidence means no stock or payment approval", async () => {
    const r = await receipt();
    await expect(confirmReceipt(warehouse, { ...evidence(r.id), evidenceRef: "" }, now)).rejects.toMatchObject({ status: 400 });
    expect(await db.powderMovement.count()).toBe(0); expect(await db.powderLot.count()).toBe(0);
    await expect(confirmReceipt(act("finance"), evidence(r.id), now)).rejects.toMatchObject({ status: 403 });
  });
  it("TC-RCV-03 · conflicting content for the same source identity is quarantined", async () => {
    const r = await receipt(), changed = await observeReceipt(warehouse, { ...source, expectedGrams: 20000 });
    expect(changed).toMatchObject({ id: r.id, status: "CONFLICT", expectedGrams: 25000 });
    await expect(confirmReceipt(warehouse, evidence(r.id), now)).rejects.toMatchObject({ code: "RECEIPT_ALREADY_RECORDED" });
    expect(await db.powderMovement.count()).toBe(0);
  });
  it("TC-RCV-04 · color or finish mismatch and unverified tare do not add stock", async () => {
    const r = await receipt();
    expect(await confirmReceipt(warehouse, { ...evidence(r.id), actualFinish: "מבריק" }, now)).toEqual({ status: "REVIEW" });
    expect(await confirmReceipt(warehouse, { ...evidence(r.id), tareGrams: null }, now)).toEqual({ status: "REVIEW" });
    expect(await db.powderLot.count()).toBe(0);
    expect(await confirmReceipt(warehouse, evidence(r.id), now)).toMatchObject({ status: "RECORDED" });
    expect(await db.powderMovement.count()).toBe(1);
  });
  it("TC-RCV-05 · expected weight and mail date are not physical weight or delivery date", async () => {
    const r = await receipt();
    expect(r.mailAt).not.toEqual(r.deliveryAt); expect(r.physicalAt).toBeNull();
    const result = await confirmReceipt(warehouse, { ...evidence(r.id), grossGrams: 24100, tareGrams: 1100 }, now);
    expect(result).toMatchObject({ status: "RECORDED" });
    expect(await db.powderLot.findFirst()).toMatchObject({ availableGrams: 23000, lot: "LOT-X" });
    expect(await db.powderReceipt.findUnique({ where: { id: r.id } })).toMatchObject({ expectedGrams: 25000, recordedAt: now });
  });
  it("TC-RCV-06 · physical, recorded and balance times remain distinct", async () => {
    const r = await receipt();
    expect(r.status).toBe("PENDING"); expect(r.physicalAt).toBeNull(); expect(r.balanceAt).toBeNull();
    await confirmReceipt(warehouse, evidence(r.id), new Date(Date.now() - 60_000));
    const recorded = await db.powderReceipt.findUniqueOrThrow({ where: { id: r.id } });
    expect(recorded.physicalAt).not.toEqual(recorded.recordedAt); expect(recorded.balanceAt).toBeNull();
    await confirmBalanceObservation(warehouse, r.id, new Date(), "בדיקת יתרה סינתטית");
    expect((await db.powderReceipt.findUniqueOrThrow({ where: { id: r.id } })).balanceAt).not.toBeNull();
  });
});

describe("stock invariants", () => {
  it("parallel reservations never exceed available stock and retries do not duplicate", async () => {
    const lotId = await lot(), doc = await loadFloorExercise(lead);
    const unit = await receiveUnit(lead, { requestId: randomUUID(), documentId: doc, version: 1, lineNo: 1, quantity: 10, label: "FU-STOCK" });
    const cmd = { requestId: randomUUID(), lotId, unitId: unit.unitId, action: "reserve" as const, grams: 18000, reason: "הקצאה סינתטית" };
    const results = await Promise.allSettled([movePowder(warehouse, cmd), movePowder(warehouse, { ...cmd, requestId: randomUUID() })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const row = await db.powderLot.findUniqueOrThrow({ where: { id: lotId } });
    expect(row).toMatchObject({ availableGrams: 7000, reservedGrams: 18000 });
    const successful = results[0]!.status === "fulfilled" ? cmd : null;
    if (successful) await movePowder(warehouse, successful);
    expect(await db.powderMovement.count({ where: { action: "reserve" } })).toBe(1);
    await expect(applyFloorAction(lead, { requestId: randomUUID(), unitId: unit.unitId, revision: 1, action: "split", quantity: 4 })).rejects.toMatchObject({ code: "MATERIAL_ALLOCATION_OPEN" });
  });
  it("return is bounded by issued material and requires quality release", async () => {
    const lotId = await lot(), doc = await loadFloorExercise(lead);
    const u = await receiveUnit(lead, { requestId: randomUUID(), documentId: doc, version: 1, lineNo: 1, quantity: 1, label: "FU-RET" });
    const move = (action: "reserve" | "issue" | "return" | "consume", grams: number) => movePowder(warehouse, {
      requestId: randomUUID(), lotId, unitId: u.unitId, action, grams, reason: "תנועה סינתטית" });
    await move("reserve", 5000);
    await expect(move("issue", 5000)).rejects.toMatchObject({ code: "PACKAGE_NOT_OPENED" }); // LOCAL-16
    await openPackage(warehouse, { requestId: randomUUID(), lotId, reason: "פתיחת אריזה (דמו)" });
    await move("issue", 5000);
    await expect(move("return", 6000)).rejects.toMatchObject({ code: "QUANTITY_EXCEEDED" });
    await move("return", 2000); await move("consume", 3000);
    expect(await db.powderLot.findUniqueOrThrow({ where: { id: lotId } })).toMatchObject({ availableGrams: 20000, heldGrams: 2000, reservedGrams: 0 });
    await expect(movePowder(warehouse, { requestId: randomUUID(), lotId, action: "release", grams: 2000, reason: "בדיקה" })).rejects.toMatchObject({ status: 403 });
    await movePowder(quality, { requestId: randomUUID(), lotId, action: "release", grams: 2000, reason: "בדיקה" });
  });
  it("count corrections require independent approval and reject stale counts", async () => {
    const lotId = await lot(), req = await requestAdjustment(warehouse, lotId, 24000, "ספירה");
    await decideAdjustment(quality, req.id, true, "בדיקה עצמאית");
    expect((await db.powderLot.findUniqueOrThrow({ where: { id: lotId } })).availableGrams).toBe(24000);
    await expect(decideAdjustment(quality, req.id, true, "בדיקה חוזרת")).rejects.toMatchObject({ code: "NOT_PENDING" });
    const stale = await requestAdjustment(warehouse, lotId, 23000, "ספירה");
    await movePowder(warehouse, { requestId: randomUUID(), lotId, action: "hold", grams: 10, reason: "הסגר" });
    // A hold changes allocation but not the total; a second count change invalidates the snapshot.
    const other = await requestAdjustment(warehouse, lotId, 22000, "ספירה נוספת");
    await decideAdjustment(quality, other.id, true, "אישור");
    await expect(decideAdjustment(quality, stale.id, true, "אישור")).rejects.toMatchObject({ code: "STALE_VERSION" });
  });
});

describe("LOCAL-16 powder traceability: package, location, issue, return, count", () => {
  const open = (lotId: string) => openPackage(warehouse, { requestId: randomUUID(), lotId, reason: "פתיחת אריזה מקורית (דמו)" });
  const transfer = (lotId: string, grams: number, toLocation = "B2") => transferPowder(warehouse, { requestId: randomUUID(), lotId, grams, toLocation, reason: "העברה למדף (דמו)" });

  it("a sealed package moves only whole; after opening part of it moves and both sides are traced", async () => {
    const lotId = await lot();
    await expect(transfer(lotId, 5000)).rejects.toMatchObject({ code: "PACKAGE_NOT_OPENED" });
    await open(lotId);
    await expect(open(lotId)).rejects.toMatchObject({ code: "PACKAGE_ALREADY_OPENED" });
    const { transferId } = await transfer(lotId, 5000);
    const lots = await db.powderLot.findMany({ where: { lot: "LOT-X" }, orderBy: { location: "asc" } });
    expect(lots.map((l) => [l.location, l.availableGrams, !!l.openedAt])).toEqual([["A1", 20000, true], ["B2", 5000, true]]);
    expect(await db.powderMovement.count({ where: { transferId } })).toBe(2);
    const t = await lotTrace(warehouse, lotId);
    expect(t).toMatchObject({ documentedGrams: 25000, receivedGrams: 25000, varianceGrams: 0, onHand: 25000, unexplained: 0 });
    expect(t.timeline.map((x) => [x.location, x.action, x.shelf])).toEqual([["A1", "receive", 25000], ["A1", "open", 25000], ["A1", "transfer_out", 20000], ["B2", "transfer_in", 5000]]);
  });

  it("a whole sealed package moves without opening and stays sealed", async () => {
    const lotId = await lot();
    await transfer(lotId, 25000, "C3");
    const dest = await db.powderLot.findFirstOrThrow({ where: { lot: "LOT-X", location: "C3" } });
    expect(dest).toMatchObject({ availableGrams: 25000, openedAt: null });
    await expect(transfer(lotId, 1)).rejects.toMatchObject({ code: "QUANTITY_EXCEEDED" });
  });

  it("issue, return to quarantine, consumption and an approved count correction keep the trace balanced", async () => {
    const lotId = await lot(), doc = await loadFloorExercise(lead);
    const u = await receiveUnit(lead, { requestId: randomUUID(), documentId: doc, version: 1, lineNo: 1, quantity: 1, label: "FU-TRACE" });
    await open(lotId);
    const move = (action: "reserve" | "issue" | "return" | "consume", grams: number) => movePowder(warehouse, { requestId: randomUUID(), lotId, unitId: u.unitId, action, grams, reason: "תנועה (דמו)" });
    await move("reserve", 6000); await move("issue", 6000); await move("return", 1000); await move("consume", 4000);
    let t = await lotTrace(warehouse, lotId);
    expect(t).toMatchObject({ onHand: 20000, issuedOutstanding: 1000, consumed: 4000, unexplained: 0 });
    const req = await requestAdjustment(warehouse, lotId, 19500, "ספירה פיזית (דמו)"); // 19000 available + 1000 held = 20000 expected, 500 g short
    await decideAdjustment(quality, req.id, true, "נבדק (דמו)");
    t = await lotTrace(warehouse, lotId);
    expect(t.unexplained).toBe(0);
    expect(t.onHand).toBe(19500);
  });

  it("parallel transfers of the last grams: one succeeds, nothing goes negative", async () => {
    const lotId = await lot();
    await open(lotId);
    const r = await Promise.allSettled([transfer(lotId, 20000, "B2"), transfer(lotId, 20000, "C3")]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const lots = await db.powderLot.findMany({ where: { lot: "LOT-X" } });
    expect(lots.reduce((n, l) => n + l.availableGrams, 0)).toBe(25000);
    expect(lots.every((l) => l.availableGrams >= 0)).toBe(true);
  });

  it("a pending or changed source document shows in the trace and adds nothing", async () => {
    const lotId = await lot();
    await observeReceipt(warehouse, { ...source, documentNo: "DN-DEMO-Y" });
    await observeReceipt(warehouse, { ...source, documentNo: "DN-DEMO-Y", expectedGrams: 30000 }); // changed content
    const t = await lotTrace(warehouse, lotId);
    expect(t.pendingDocuments).toEqual([{ documentNo: "DN-DEMO-Y", status: "CONFLICT", expectedGrams: 25000 }]);
    expect(t.onHand).toBe(25000);
  });
});
