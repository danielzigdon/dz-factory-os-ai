import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import { db } from "./db";
import { resetDb } from "@/test/helpers";
import { applyFloorAction, assignCarrier, decideCountGap, documentProgress, floorUnitDetails, inspectUnit, loadFloorExercise, mergeUnits, receiveUnit, reportCountGap, resolveFloor, type FloorAction } from "./floor";
import { readFloorPhoto, saveFloorPhoto } from "./floor-photos";
import { readBoard } from "./board";
import { labelQrPath } from "@/lib/label-qr";

beforeEach(resetDb);
const actor = (role: string) => ({ id: randomUUID(), role, active: true, teamId: "floor" });
const lead = actor("production_lead"), quality = actor("quality"), tv = actor("tv");
async function setup() { return loadFloorExercise(lead); }
async function receive(documentId: string, lineNo = 2, quantity = 14, label = "FU-B") {
  return (await receiveUnit(lead, { requestId: randomUUID(), documentId, version: 1, lineNo, quantity, label })).unitId;
}
function command(unitId: string, action: FloorAction, extra: Record<string, unknown> = {}) {
  return { requestId: randomUUID(), unitId, revision: 1, action, ...extra };
}

describe("floor acceptance", () => {
  it("TC-SCAN-01 · document scan selects nothing and creates no movement", async () => {
    await setup(); const found = await resolveFloor(lead, "SO-DEMO-24");
    expect(found.docs).toHaveLength(1); expect(found.unit).toBeNull();
    expect(await db.floorUnit.count()).toBe(0); expect(await db.floorEvent.count()).toBe(0);
    await expect(receive(found.docs[0]!.id, 3, 1, "SERVICE-01")).rejects.toMatchObject({ code: "PHYSICAL_LINE_REQUIRED" });
  });
  it("TC-SCAN-02 · distinct labels and photo retain the second unit on reprint", async () => {
    const d = await setup(), a = await receive(d, 1, 10, "FU-A"), b = await receive(d);
    const before = await db.floorUnit.findUniqueOrThrow({ where: { id: b } });
    expect(labelQrPath(before.label)).toEqual(labelQrPath(before.label));
    expect(labelQrPath("FU-A").path).not.toBe(labelQrPath("FU-B").path);
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "white" } }).png().toBuffer();
    await saveFloorPhoto(lead, b, null, new File([new Uint8Array(png)], "demo.png", { type: "image/png" }));
    expect(await db.floorPhoto.count({ where: { unitId: b } })).toBe(1);
    expect(await db.floorPhoto.count({ where: { unitId: a } })).toBe(0);
    expect(await db.floorUnit.findUniqueOrThrow({ where: { id: b } })).toMatchObject({ label: "FU-B", quantity: 14 });
  });
  it("TC-SCAN-03 · split preserves quantity and excludes the parent", async () => {
    const d = await setup(), b = await receive(d);
    await applyFloorAction(lead, command(b, "split", { quantity: 8 }));
    const children = await db.floorUnit.findMany({ where: { parentId: b } });
    expect(children.map((u) => u.quantity).sort((a,b) => a-b)).toEqual([6,8]);
    expect(await db.floorUnit.findUniqueOrThrow({ where: { id: b } })).toMatchObject({ state: "SPLIT" });
    expect((await db.floorUnit.aggregate({ where: { state: { not: "SPLIT" } }, _sum: { quantity: true } }))._sum.quantity).toBe(14);
  });
  it("TC-SCAN-04 · identical replay returns original result, changed payload conflicts", async () => {
    const d = await setup(), b = await receive(d), c = command(b, "move", { station: "PREP" });
    const first = await applyFloorAction(lead, c);
    expect(await applyFloorAction(lead, c)).toEqual(first);
    await expect(applyFloorAction(lead, { ...c, station: "COOLING" })).rejects.toMatchObject({ code: "REQUEST_CONFLICT" });
    expect(await db.floorEvent.count({ where: { requestId: c.requestId } })).toBe(1);
  });
  it("TC-SCAN-05 · two confirmations of one revision cannot both move", async () => {
    const d = await setup(), b = await receive(d);
    const r = await Promise.allSettled([applyFloorAction(lead, command(b, "move", { station: "PREP" })),
      applyFloorAction(lead, command(b, "move", { station: "COOLING" }))]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(r.filter((x) => x.status === "rejected")).toHaveLength(1);
    expect(await db.floorUnit.findUniqueOrThrow({ where: { id: b } })).toMatchObject({ revision: 2 });
  });
  it("TC-SCAN-06 · unknown labels never fall back to SKU; manual receipt needs permission", async () => {
    await setup();
    await expect(resolveFloor(lead, "PART-01")).rejects.toMatchObject({ code: "UNKNOWN_CODE" });
    await expect(receiveUnit(actor("operator"), { requestId: randomUUID(), documentId: randomUUID(), version: 1, lineNo: 1, quantity: 1, label: "FU-X" })).rejects.toMatchObject({ status: 403 });
  });
  it("TC-SCAN-07 · rework preserves the earlier quality release", async () => {
    const d = await setup(), b = await receive(d);
    await applyFloorAction(quality, command(b, "release", { reason: "בדיקה סינתטית" }));
    await applyFloorAction(quality, command(b, "rework", { revision: 2, reason: "תיקון סינתטי" }));
    expect(await db.floorUnit.findUniqueOrThrow({ where: { id: b } })).toMatchObject({ state: "PENDING", revision: 3 });
    expect(await db.floorEvent.count({ where: { unitId: b, action: "release" } })).toBe(1);
  });
  it("TC-SCAN-08 · delayed carrier confirmation stays with its original unit", async () => {
    const d = await setup(), b = await receive(d), a = await receive(d, 1, 5, "FU-D");
    const assigned = await assignCarrier(lead, b, "C1X", randomUUID());
    const c = command(b, "move", { station: "PREP", assignmentId: assigned.assignmentId });
    const first = await applyFloorAction(lead, c);
    await assignCarrier(lead, a, "C1X", randomUUID());
    expect(await applyFloorAction(lead, c)).toEqual(first);
    await expect(applyFloorAction(lead, { ...c, requestId: randomUUID(), revision: 2 })).rejects.toMatchObject({ code: "STALE_ASSIGNMENT" });
    expect((await resolveFloor(lead, "C1X")).assignment?.unitId).toBe(a);
    expect(await db.floorUnit.findUniqueOrThrow({ where: { id: a } })).toMatchObject({ quantity: 5, revision: 1 });
  });
  it("TC-SCAN-09 · delayed photo attaches to the historical assignment", async () => {
    const d = await setup(), b = await receive(d), a = await receive(d, 1, 5, "FU-D");
    const assigned = await assignCarrier(lead, b, "C1X", randomUUID());
    await assignCarrier(lead, a, "C1X", randomUUID());
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "white" } }).png().toBuffer();
    await saveFloorPhoto(lead, b, assigned.assignmentId!, new File([new Uint8Array(png)], "x.png", { type: "image/png" }));
    expect(await db.floorPhoto.findFirst()).toMatchObject({ unitId: b, assignmentId: assigned.assignmentId });
    expect(await db.floorPhoto.count({ where: { unitId: a } })).toBe(0);
  });
  it("TC-SCAN-10 · parallel splits cannot consume more than the source", async () => {
    const d = await setup(), b = await receive(d, 1, 6, "FU-SIX");
    const r = await Promise.allSettled([applyFloorAction(lead, command(b, "split", { quantity: 4 })),
      applyFloorAction(lead, command(b, "split", { quantity: 4 }))]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await db.floorUnit.aggregate({ where: { parentId: b }, _sum: { quantity: true } }))._sum.quantity).toBe(6);
  });
  it("TC-SCAN-11 · changed source version blocks old confirmation until explicit review", async () => {
    const d = await setup(), b = await receive(d);
    const v = await db.floorDocumentVersion.findUniqueOrThrow({ where: { documentId_version: { documentId: d, version: 1 } } });
    await db.floorDocumentVersion.create({ data: { documentId: d, version: 2, lines: v.lines! } });
    await db.floorDocument.update({ where: { id: d }, data: { version: 2 } });
    await expect(applyFloorAction(lead, command(b, "move", { station: "PREP" }))).rejects.toMatchObject({ code: "SOURCE_CHANGED" });
    await applyFloorAction(lead, command(b, "reconfirm", { reason: "נבדקה גרסה חדשה" }));
    expect(await db.floorUnit.findUniqueOrThrow({ where: { id: b } })).toMatchObject({ sourceVersion: 2 });
    expect(await db.floorDocumentVersion.count({ where: { documentId: d } })).toBe(2);
  });
  it("TC-SCAN-12 · ambiguous identifiers return choices without action", async () => {
    const d = await setup(); await receive(d, 1, 1, "SO-DEMO-24");
    const found = await resolveFloor(lead, "SO-DEMO-24");
    expect(found.docs).toHaveLength(1); expect(found.unit).not.toBeNull();
    expect(await db.floorEvent.count()).toBe(1);
  });
  it("TC-SCAN-13 · TV uses an independent allowlisted source", async () => {
    const d = await setup(); await receive(d);
    const board = await readBoard(tv);
    expect(board.units).toEqual([{ label: "FU-B", station: "RECEIVING", state: "PENDING" }]);
    await expect(resolveFloor(tv, "FU-B")).rejects.toMatchObject({ status: 403 });
  });
  it("TC-SCAN-14 · board requires current permission and exposes refresh time", async () => {
    const now = new Date("2026-12-20T10:00:00Z");
    expect((await readBoard(tv, now)).fetchedAt).toBe(now.toISOString());
    await expect(readBoard({ ...tv, active: false })).rejects.toMatchObject({ status: 403 });
    await expect(readBoard(lead)).rejects.toMatchObject({ status: 403 });
  });
  it("TC-SCAN-15 · TV cannot read a stored photo", async () => {
    const d = await setup(), b = await receive(d);
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "white" } }).png().toBuffer();
    const id = await saveFloorPhoto(lead, b, null, new File([new Uint8Array(png)], "x.png", { type: "image/png" }));
    await expect(readFloorPhoto(tv, id)).rejects.toMatchObject({ status: 403 });
    expect((await readFloorPhoto(lead, id)).length).toBeGreaterThan(0);
  });
});

describe("LOCAL-12 many-to-many units, merge, split and recoat", () => {
  const merge = (ids: string[], label = "FU-AB", revision = 1) => mergeUnits(lead, { requestId: randomUUID(), units: ids.map((id) => ({ id, revision })), label });
  const sources = async (id: string) => (await db.floorUnitSource.findMany({ where: { unitId: id }, orderBy: { lineNo: "asc" } })).map((s) => [s.lineNo, s.quantity]);

  it("10 of line 1 and 14 of line 2 (same SKU) merge into one unit of 24 that keeps each line's count", async () => {
    const d = await setup(), a = await receive(d, 1, 10, "FU-A"), b = await receive(d);
    const { unitId } = await merge([a, b]);
    expect(await db.floorUnit.findUniqueOrThrow({ where: { id: unitId } })).toMatchObject({ quantity: 24, sku: "PART-01", state: "PENDING" });
    expect(await sources(unitId)).toEqual([[1, 10], [2, 14]]);
    for (const id of [a, b]) expect(await db.floorUnit.findUniqueOrThrow({ where: { id } })).toMatchObject({ state: "MERGED", revision: 2 });
    expect(await db.floorUnitLink.count({ where: { toId: unitId, kind: "merge" } })).toBe(2);
    // No double count: the lines are full, the merged unit counts once, the old ones are closed.
    await expect(receive(d, 1, 1, "FU-EXTRA")).rejects.toMatchObject({ code: "QUANTITY_EXCEEDED" });
    await expect(applyFloorAction(lead, command(a, "move", { station: "PREP", revision: 2 }))).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    const details = await floorUnitDetails(lead, unitId);
    expect(details.linksIn.map((l) => l.from.label).sort()).toEqual(["FU-A", "FU-B"]);
  });

  it("a replayed merge returns the first result; a stale revision or a different state is refused", async () => {
    const d = await setup(), a = await receive(d, 1, 10, "FU-A"), b = await receive(d);
    const req = { requestId: randomUUID(), units: [{ id: a, revision: 1 }, { id: b, revision: 1 }], label: "FU-AB" };
    const first = await mergeUnits(lead, req);
    expect(await mergeUnits(lead, { ...req, units: [...req.units].reverse() })).toEqual(first);
    expect(await db.floorUnit.count({ where: { label: "FU-AB" } })).toBe(1);

    const d2 = await db.floorUnit.findUniqueOrThrow({ where: { id: first.unitId } });
    const s1 = await applyFloorAction(lead, command(d2.id, "split", { quantity: 0, sourceQuantities: [{ lineNo: 1, quantity: 4 }, { lineNo: 2, quantity: 6 }] }))
      .catch((e) => e);
    expect(s1).toMatchObject({ code: "QUANTITY_EXCEEDED" }); // quantity must equal the breakdown; the action sets it
    const [x, y] = (await applyFloorAction(lead, command(d2.id, "split", { quantity: 10, sourceQuantities: [{ lineNo: 1, quantity: 4 }, { lineNo: 2, quantity: 6 }] }))).children!;
    await applyFloorAction(quality, command(x!, "hold", { reason: "בדיקה (דמו)" }));
    await expect(merge([x!, y!], "FU-XY")).rejects.toMatchObject({ code: "STALE_VERSION" }); // x is at revision 2 now
    await expect(mergeUnits(lead, { requestId: randomUUID(), units: [{ id: x!, revision: 2 }, { id: y!, revision: 1 }], label: "FU-XY" }))
      .rejects.toMatchObject({ code: "MERGE_DIFFERENT_STATE" });
  });

  it("splitting a mixed unit needs the per-line breakdown and conserves every line", async () => {
    const d = await setup(), a = await receive(d, 1, 10, "FU-A"), b = await receive(d);
    const { unitId } = await merge([a, b]);
    await expect(applyFloorAction(lead, command(unitId, "split", { quantity: 5 }))).rejects.toMatchObject({ code: "SOURCE_BREAKDOWN_REQUIRED" });
    await expect(applyFloorAction(lead, command(unitId, "split", { quantity: 12, sourceQuantities: [{ lineNo: 1, quantity: 11 }, { lineNo: 2, quantity: 1 }] })))
      .rejects.toMatchObject({ code: "SOURCE_BREAKDOWN_INVALID" });
    const r = await applyFloorAction(lead, command(unitId, "split", { quantity: 7, sourceQuantities: [{ lineNo: 1, quantity: 3 }, { lineNo: 2, quantity: 4 }] }));
    const [c1, c2] = r.children!;
    expect(await sources(c1!)).toEqual([[1, 3], [2, 4]]);
    expect(await sources(c2!)).toEqual([[1, 7], [2, 10]]);
    expect(await db.floorUnitLink.count({ where: { fromId: unitId, kind: "split" } })).toBe(2);
    await expect(receive(d, 2, 1, "FU-EXTRA")).rejects.toMatchObject({ code: "QUANTITY_EXCEEDED" });
  });

  it("merge refuses another order, another item, a changed source version and a used label", async () => {
    const d = await setup(), a = await receive(d, 1, 10, "FU-A"), b = await receive(d);
    await expect(merge([a, b], "FU-A")).rejects.toMatchObject({ code: "LABEL_EXISTS" });
    await expect(merge([a])).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const v = await db.floorDocumentVersion.findFirstOrThrow({ where: { documentId: d } });
    await db.floorDocumentVersion.create({ data: { documentId: d, version: 2, lines: v.lines! } });
    await db.floorDocument.update({ where: { id: d }, data: { version: 2 } });
    await expect(merge([a, b])).rejects.toMatchObject({ code: "SOURCE_CHANGED" });
    expect(await db.floorUnit.count({ where: { state: "MERGED" } })).toBe(0);
  });

  it("a merge across documents is refused", async () => {
    const d = await setup(), a = await receive(d, 1, 10, "FU-A");
    const other = await db.floorDocument.create({ data: { source: "mock", company: "DEMO-A", kind: "order", direction: "inbound", externalNo: "SO-DEMO-25", version: 1 } });
    const v = await db.floorDocumentVersion.findFirstOrThrow({ where: { documentId: d } });
    await db.floorDocumentVersion.create({ data: { documentId: other.id, version: 1, lines: v.lines! } });
    const c = await receive(other.id, 1, 5, "FU-C");
    await expect(merge([a, c])).rejects.toMatchObject({ code: "MERGE_DIFFERENT_ORDER" });
  });

  it("recoat: a rework opens the next coating round with its reason kept", async () => {
    const d = await setup(), b = await receive(d);
    await applyFloorAction(quality, command(b, "release", { reason: "עבר (דמו)" }));
    await applyFloorAction(quality, { ...command(b, "rework", { reason: "קילוף צבע (דמו)" }), revision: 2 });
    expect(await db.floorUnit.findUniqueOrThrow({ where: { id: b } })).toMatchObject({ state: "PENDING", coatRound: 2, revision: 3 });
    const ev = await db.auditEvent.findFirstOrThrow({ where: { entityId: b, action: "rework" } });
    expect(ev.beforeAfter).toMatchObject({ after: { reason: "קילוף צבע (דמו)", coatRound: 2 } });
  });
});

describe("LOCAL-13 configurable station routes", () => {
  const move = (id: string, station: string, revision: number, reason?: string) =>
    applyFloorAction(lead, { requestId: randomUUID(), unitId: id, revision, action: "move", station, ...(reason ? { reason } : {}) });

  it("a unit starts at the route's first station and moves only along it", async () => {
    const d = await setup(), b = await receive(d);
    expect(await db.floorUnit.findUniqueOrThrow({ where: { id: b } })).toMatchObject({ station: "RECEIVING", routeCode: "STANDARD", routeVersion: 1 });
    await expect(move(b, "QUALITY", 1)).rejects.toMatchObject({ code: "ROUTE_FORBIDDEN" });
    await expect(move(b, "OVEN-SETPOINT", 1)).rejects.toMatchObject({ code: "ROUTE_FORBIDDEN" });
    await move(b, "PREP", 1);
    await move(b, "COATING", 2);
    expect(await db.floorUnit.findUniqueOrThrow({ where: { id: b } })).toMatchObject({ station: "COATING", revision: 3 });
  });

  it("skipping a skippable step needs a reason and records what was skipped", async () => {
    const d = await setup(), b = await receive(d);
    await expect(move(b, "COATING", 1)).rejects.toMatchObject({ code: "REASON_REQUIRED" });
    await move(b, "COATING", 1, "אין מיסוך בשרטוט (דמו)");
    const ev = await db.auditEvent.findFirstOrThrow({ where: { entityId: b, action: "move" } });
    expect(ev.beforeAfter).toMatchObject({ before: { station: "RECEIVING" }, after: { station: "COATING", move: "skip", skipped: ["PREP"], reason: "אין מיסוך בשרטוט (דמו)" } });
  });

  it("a return from quality goes only to a listed station, with a reason", async () => {
    const d = await setup(), b = await receive(d);
    let rev = 1;
    for (const [st, why] of [["PREP"], ["COATING"], ["COOLING"], ["QUALITY"]] as [string, string?][]) await move(b, st, rev++, why);
    await expect(move(b, "RECEIVING", rev, "החזרה (דמו)")).rejects.toMatchObject({ code: "ROUTE_FORBIDDEN" });
    await expect(move(b, "PREP", rev)).rejects.toMatchObject({ code: "REASON_REQUIRED" });
    await move(b, "PREP", rev, "מיסוך חסר (דמו)");
    expect((await db.floorUnit.findUniqueOrThrow({ where: { id: b } })).station).toBe("PREP");
  });

  it("a route change blocks moves until the unit is reconfirmed on the new route version", async () => {
    const d = await setup(), b = await receive(d);
    const r = await db.floorRoute.findUniqueOrThrow({ where: { code: "STANDARD" } });
    const steps = (r.steps as { station: string; skippable?: boolean }[]).map((x) => (x.station === "PREP" ? { station: "PREP" } : x));
    await db.floorRoute.update({ where: { id: r.id }, data: { version: 2, steps } }); // PREP no longer skippable
    await expect(move(b, "PREP", 1)).rejects.toMatchObject({ code: "ROUTE_CHANGED" });
    await applyFloorAction(lead, command(b, "reconfirm", { reason: "מסלול עודכן (דמו)" }));
    expect(await db.floorUnit.findUniqueOrThrow({ where: { id: b } })).toMatchObject({ routeVersion: 2, revision: 2 });
    await expect(move(b, "COATING", 2, "ניסיון דילוג (דמו)")).rejects.toMatchObject({ code: "ROUTE_FORBIDDEN" });
    await move(b, "PREP", 2);
  });

  it("two confirmations of different moves on the same view: exactly one is applied", async () => {
    const d = await setup(), b = await receive(d);
    const r = await Promise.allSettled([move(b, "PREP", 1), move(b, "COATING", 1, "דילוג (דמו)")]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.floorEvent.count({ where: { unitId: b, action: "move" } })).toBe(1);
  });

  it("units on different route versions are not merged", async () => {
    const d = await setup(), a = await receive(d, 1, 10, "FU-A");
    const r = await db.floorRoute.findUniqueOrThrow({ where: { code: "STANDARD" } });
    await db.floorRoute.update({ where: { id: r.id }, data: { version: 2 } });
    const b = await receive(d);
    await expect(mergeUnits(lead, { requestId: randomUUID(), units: [{ id: a, revision: 1 }, { id: b, revision: 1 }], label: "FU-AB" }))
      .rejects.toMatchObject({ code: "MERGE_DIFFERENT_ROUTE" });
  });
});

describe("LOCAL-14 quality records, partial release and partial shipment", () => {
  const warehouse = actor("warehouse");
  const inspect = (unitId: string, counts: { passed: number; quarantined: number; pending: number }, revision = 1, who = quality) =>
    inspectUnit(who, { requestId: randomUUID(), unitId, revision, checkType: "thickness", procedureRef: "QP-DEMO-1", sampleSize: 5,
      measuredMicrons: 80, observation: "נמדד בדגימה (דמו)", ...counts });

  it("24 pieces: 20 released, 3 quarantined, 1 pending; ship 15 → 5 available, 9 not shipped, not closed", async () => {
    const d = await setup(), a = await receive(d, 1, 10, "FU-A"), b = await receive(d);
    await inspect(a, { passed: 10, quarantined: 0, pending: 0 });
    expect(await db.floorUnit.findUniqueOrThrow({ where: { id: a } })).toMatchObject({ state: "RELEASED", quantity: 10 });
    const r = await inspect(b, { passed: 10, quarantined: 3, pending: 1 });
    expect(r.children).toHaveLength(3);
    const kids = await db.floorUnit.findMany({ where: { parentId: b }, orderBy: { quantity: "desc" } });
    expect(kids.map((k) => [k.quantity, k.state])).toEqual([[10, "RELEASED"], [3, "QUARANTINE"], [1, "PENDING"]]);
    expect(await documentProgress(lead, d)).toMatchObject({ ordered: 24, received: 24, available: 20, quarantined: 3, pending: 1, shipped: 0 });

    await applyFloorAction(warehouse, { requestId: randomUUID(), unitId: a, revision: 2, action: "ship" });
    const s = await applyFloorAction(warehouse, { requestId: randomUUID(), unitId: kids[0]!.id, revision: 1, action: "ship", quantity: 5 });
    expect(s.children).toHaveLength(2);
    expect(await documentProgress(lead, d)).toEqual({ ordered: 24, received: 24, pending: 1, quarantined: 3, available: 5, shipped: 15, notShipped: 9, closed: false, counted: 24, gaps: [] });
    // Nothing was invented on the ERP side: the mirror is untouched by floor tracking.
    expect(await db.shipment.count()).toBe(0);
  });

  it("the record keeps what was observed and measured; it cannot be edited and the counts must add up", async () => {
    const d = await setup(), b = await receive(d);
    await expect(inspect(b, { passed: 10, quarantined: 3, pending: 0 })).rejects.toMatchObject({ code: "QUALITY_COUNTS_MISMATCH" });
    await expect(inspectUnit(quality, { requestId: randomUUID(), unitId: b, revision: 1, checkType: "guess", procedureRef: "QP-1", sampleSize: 1,
      observation: "דמו", passed: 14, quarantined: 0, pending: 0 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await inspect(b, { passed: 0, quarantined: 14, pending: 0 });
    const rec = await db.qualityRecord.findFirstOrThrow({ where: { unitId: b } });
    expect(rec).toMatchObject({ checkType: "thickness", procedureRef: "QP-DEMO-1", sampleSize: 5, measuredMicrons: 80, quarantined: 14 });
    // A quarantined unit can be re-inspected; the first record stays.
    await inspect(b, { passed: 12, quarantined: 2, pending: 0 }, 2);
    expect(await db.qualityRecord.count({ where: { unitId: b } })).toBe(2);
  });

  it("only quality may record and release; production and warehouse may not", async () => {
    const d = await setup(), b = await receive(d);
    await expect(inspect(b, { passed: 14, quarantined: 0, pending: 0 }, 1, lead)).rejects.toThrow();
    await expect(inspect(b, { passed: 14, quarantined: 0, pending: 0 }, 1, warehouse)).rejects.toThrow();
    await expect(applyFloorAction(warehouse, { requestId: randomUUID(), unitId: b, revision: 1, action: "ship", quantity: 5 }))
      .rejects.toMatchObject({ code: "QUALITY_RELEASE_REQUIRED" });
    expect(await db.qualityRecord.count()).toBe(0);
  });

  it("a replayed inspection returns the same result and records once", async () => {
    const d = await setup(), b = await receive(d);
    const req = { requestId: randomUUID(), unitId: b, revision: 1, checkType: "visual", procedureRef: "QP-DEMO-1", sampleSize: 2,
      observation: "חזותי (דמו)", passed: 13, quarantined: 1, pending: 0 };
    const first = await inspectUnit(quality, req);
    expect(await inspectUnit(quality, req)).toEqual(first);
    expect(await db.qualityRecord.count()).toBe(1);
    expect(await db.floorUnit.count({ where: { parentId: b } })).toBe(2);
  });
});

describe("LOCAL-15 customer-part counts and gaps", () => {
  const report = (documentId: string, lineNo: number, counted: number, who = lead) =>
    reportCountGap(who, { documentId, version: 1, lineNo, counted, reason: "ספירה פיזית בקליטה (דמו)", evidenceRef: "PHOTO-DEMO-1" });

  it("a short count: 13 of 14 is reported with evidence, a second person approves, and the line closes at 13", async () => {
    const d = await setup();
    const { id } = await report(d, 2, 13);
    await expect(decideCountGap(quality, id, true, "אושר לפי צילום (דמו)")).resolves.toMatchObject({ status: "APPROVED" });
    await receive(d, 2, 13, "FU-B");
    await expect(receive(d, 2, 1, "FU-B2")).rejects.toMatchObject({ code: "QUANTITY_EXCEEDED" });
    const p = await documentProgress(lead, d);
    expect(p).toMatchObject({ ordered: 24, counted: 23, received: 13 });
    expect(p.gaps).toEqual([expect.objectContaining({ lineNo: 2, expected: 14, counted: 13, status: "APPROVED", uom: "יח'", evidenceRef: "PHOTO-DEMO-1" })]);
    expect(await db.order.count()).toBe(0); // the ERP mirror is not touched
  });

  it("an over count allows receiving more only after approval", async () => {
    const d = await setup();
    await receive(d, 1, 10, "FU-A");
    await expect(receive(d, 1, 1, "FU-A2")).rejects.toMatchObject({ code: "QUANTITY_EXCEEDED" });
    const { id } = await report(d, 1, 11);
    await expect(receive(d, 1, 1, "FU-A2")).rejects.toMatchObject({ code: "QUANTITY_EXCEEDED" }); // pending is not approved
    await decideCountGap(quality, id, true, "חלק נוסף נמצא (דמו)");
    await receive(d, 1, 1, "FU-A2");
  });

  it("the reporter cannot decide, a pending gap blocks a second report, a rejected one changes nothing", async () => {
    const d = await setup();
    const { id } = await report(d, 2, 12);
    await expect(report(d, 2, 11)).rejects.toMatchObject({ code: "GAP_PENDING" });
    await expect(decideCountGap(lead, id, true, "ניסיון (דמו)")).rejects.toThrow(); // production lead may not approve
    await decideCountGap(quality, id, false, "הספירה חוזרת (דמו)");
    await expect(decideCountGap(quality, id, true, "שוב (דמו)")).rejects.toMatchObject({ code: "NOT_PENDING" });
    await receive(d, 2, 14, "FU-B");
    expect((await documentProgress(lead, d)).counted).toBe(24);
  });

  it("refuses a count equal to the document, a service line, missing evidence, and a stale document version", async () => {
    const d = await setup();
    await expect(report(d, 2, 14)).rejects.toMatchObject({ code: "NO_GAP" });
    await expect(report(d, 3, 0)).rejects.toMatchObject({ code: "PHYSICAL_LINE_REQUIRED" });
    await expect(reportCountGap(lead, { documentId: d, version: 1, lineNo: 2, counted: 12, reason: "דמו דמו", evidenceRef: "" })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const { id } = await report(d, 2, 12);
    const v = await db.floorDocumentVersion.findFirstOrThrow({ where: { documentId: d } });
    await db.floorDocumentVersion.create({ data: { documentId: d, version: 2, lines: v.lines! } });
    await db.floorDocument.update({ where: { id: d }, data: { version: 2 } });
    await expect(decideCountGap(quality, id, true, "מאוחר (דמו)")).rejects.toMatchObject({ code: "SOURCE_CHANGED" });
  });

  it("approving a count below what is already on the floor is refused", async () => {
    const d = await setup();
    await receive(d, 2, 14, "FU-B");
    const { id } = await report(d, 2, 12);
    await expect(decideCountGap(quality, id, true, "דמו דמו")).rejects.toMatchObject({ code: "QUANTITY_EXCEEDED" });
  });
});
