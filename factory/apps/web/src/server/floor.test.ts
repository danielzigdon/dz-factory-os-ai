import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import { db } from "./db";
import { resetDb } from "@/test/helpers";
import { applyFloorAction, assignCarrier, loadFloorExercise, receiveUnit, resolveFloor, type FloorAction } from "./floor";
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
