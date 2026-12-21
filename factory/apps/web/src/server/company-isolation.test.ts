import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "@/test/helpers";
import { db } from "./db";
import { askAssistant } from "./assistant";
import { readBoard } from "./board";
import { floorUnitDetails, listFloor, loadFloorExercise, resolveFloor } from "./floor";
import { readFloorPhoto } from "./floor-photos";
import { confirmReceipt, decideAdjustment, listStock, movePowder, requestAdjustment } from "./stock";

// LOCAL-07 (A-04/A-06, doc 26 §8/§12): a second synthetic company with the SAME document, line and lot identities.
// No list, count, scan, answer or direct action may cross from DEMO-A into DEMO-B.
beforeEach(resetDb);
const act = (role: string) => ({ id: randomUUID(), role, active: true, teamId: "demo" });
const lead = act("production_lead"), warehouse = act("warehouse"), quality = act("quality"), tv = act("tv");

async function seedOtherCompany() {
  const a = await db.floorDocument.findFirstOrThrow({ where: { company: "DEMO-A", externalNo: "SO-DEMO-24" }, include: { versions: true } });
  const doc = await db.floorDocument.create({ data: { source: "mock", company: "DEMO-B", kind: a.kind, direction: a.direction,
    externalNo: a.externalNo, version: a.version, versions: { create: { version: a.version, lines: a.versions[0]!.lines as object } } } });
  const unit = await db.floorUnit.create({ data: { label: "B-UNIT-0001", documentId: doc.id, sourceVersion: doc.version, lineNo: 1, sku: "POWDER-01", quantity: 5 } });
  const photo = await db.floorPhoto.create({ data: { unitId: unit.id, actorId: lead.id, bytes: Buffer.from("synthetic") } });
  const aReceipt = await db.powderReceipt.findFirstOrThrow({ where: { company: "DEMO-A" } });
  const receiptFields = Object.fromEntries(Object.entries(aReceipt).filter(([k]) => !["id", "createdAt", "observation"].includes(k)));
  const receipt = await db.powderReceipt.create({ data: { ...(receiptFields as typeof aReceipt), observation: undefined, company: "DEMO-B" } });
  const lot = await db.powderLot.create({ data: { source: "mock", company: "DEMO-B", site: receipt.site, sku: receipt.sku, lot: receipt.lot,
    location: receipt.location, ral: receipt.expectedRal, finish: receipt.expectedFinish, availableGrams: 99_000 } });
  const adjustment = await db.powderAdjustment.create({ data: { lotId: lot.id, requestedBy: warehouse.id, expectedGrams: 99_000, countedGrams: 1, reason: "סינתטי" } });
  return { doc, unit, photo, receipt, lot, adjustment };
}

describe("LOCAL-07 company isolation", () => {
  it("lists, scans, board and assistant show DEMO-A only, even with identical identities", async () => {
    await loadFloorExercise(lead);
    const b = await seedOtherCompany();

    const floor = await listFloor(lead);
    expect(floor.docs.every((d) => d.company === "DEMO-A")).toBe(true);
    expect(floor.units.map((u) => u.id)).not.toContain(b.unit.id);

    const scan = await resolveFloor(lead, "SO-DEMO-24");
    expect(scan.docs).toHaveLength(1);
    expect(scan.docs[0]!.company).toBe("DEMO-A");
    await expect(resolveFloor(lead, b.unit.label)).rejects.toMatchObject({ status: 403 });

    const board = await readBoard(tv);
    expect(board.units.map((u) => u.label)).not.toContain(b.unit.label);

    const [lots, receipts, adjustments] = await listStock(warehouse);
    expect(lots.map((l) => l.id)).not.toContain(b.lot.id);
    expect(receipts.map((r) => r.id)).not.toContain(b.receipt.id);
    expect(adjustments.map((x) => x.id)).not.toContain(b.adjustment.id);

    const answer = await askAssistant(warehouse, "stock");
    expect(JSON.stringify(answer)).not.toContain("99000");
  });

  it("direct reads and actions on DEMO-B ids are refused and change nothing", async () => {
    await loadFloorExercise(lead);
    const b = await seedOtherCompany();

    await expect(floorUnitDetails(lead, b.unit.id)).rejects.toMatchObject({ status: 403 });
    await expect(readFloorPhoto(lead, b.photo.id)).rejects.toMatchObject({ status: 403 });
    await expect(confirmReceipt(warehouse, { receiptId: b.receipt.id, actualRal: "RAL 9005", actualFinish: "מט", grossGrams: 2,
      tareGrams: 1, physicalAt: new Date(), evidenceRef: "סינתטי" })).rejects.toMatchObject({ status: 403 });
    await expect(movePowder(warehouse, { requestId: randomUUID(), lotId: b.lot.id, action: "hold", grams: 1, reason: "סינתטי" } as never))
      .rejects.toMatchObject({ status: 403 });
    await expect(requestAdjustment(warehouse, b.lot.id, 1, "סינתטי")).rejects.toMatchObject({ status: 403 });
    // Rejecting is a decision too: a DEMO-A approver must not close a DEMO-B request.
    await expect(decideAdjustment(quality, b.adjustment.id, false, "סינתטי")).rejects.toMatchObject({ status: 403 });
    await expect(decideAdjustment(quality, b.adjustment.id, true, "סינתטי")).rejects.toMatchObject({ status: 403 });

    expect(await db.powderLot.findUniqueOrThrow({ where: { id: b.lot.id } })).toMatchObject({ availableGrams: 99_000, reservedGrams: 0, heldGrams: 0 });
    expect(await db.powderAdjustment.findUniqueOrThrow({ where: { id: b.adjustment.id } })).toMatchObject({ status: "PENDING" });
    expect(await db.powderMovement.count({ where: { lotId: b.lot.id } })).toBe(0);
    expect(await db.floorEvent.count({ where: { unitId: b.unit.id } })).toBe(0);
  });
});
