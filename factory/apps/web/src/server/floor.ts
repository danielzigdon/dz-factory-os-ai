import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Actor } from "@yc/domain";
import { allowed, grantFor } from "@yc/domain";
import type { Prisma } from "@yc/db";
import { db } from "./db";
import { authorize } from "./actor";
import { audit } from "./audit";
import { badRequest, conflict, forbidden } from "./errors";
import { allowedMoves, classifyMove, DEMO_ROUTES, parseRoute } from "./floor-routes";

type Tx = Prisma.TransactionClient;
export type FloorLine = { lineNo: number; sku: string; description: string; quantity: number; physical: boolean; dimensions: string; finish: string; route?: string; uom?: string };
const LINES: FloorLine[] = [
  { lineNo: 1, sku: "PART-01", description: "חלק לדוגמה א׳", quantity: 10, physical: true, dimensions: "100×50", finish: "מט", route: "STANDARD", uom: "יח'" },
  { lineNo: 2, sku: "PART-01", description: "חלק לדוגמה ב׳", quantity: 14, physical: true, dimensions: "120×50", finish: "מט", route: "STANDARD", uom: "יח'" },
  { lineNo: 3, sku: "SERVICE", description: "שירות לדוגמה", quantity: 1, physical: false, dimensions: "", finish: "" },
];
const COMPANY = "DEMO-A";
export const STATIONS = ["RECEIVING", "PREP", "COATING", "COOLING", "QUALITY", "PACKING"] as const;
/** A unit in one of these states has been superseded (split, merged) or left the plant; it takes no further action. */
export const CLOSED_STATES = ["SPLIT", "MERGED", "SHIPPED"] as const;
const SUPERSEDED = ["SPLIT", "MERGED"];
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const validId = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const positive = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 1_000_000;
function checkRequest(id: string) { if (!validId(id)) throw badRequest("INVALID_INPUT"); }
function reasonText(s: string) {
  const v = s.trim();
  if (v.length < 3 || v.length > 300) throw badRequest("REASON_REQUIRED");
  return v;
}
async function requestLock(tx: Tx, key: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
}
async function prior(tx: Tx, requestId: string, payloadHash: string, actor: Actor) {
  const old = await tx.floorEvent.findUnique({ where: { requestId } });
  if (!old) return null;
  if (old.actorId !== actor.id || old.payloadHash !== payloadHash) throw conflict("REQUEST_CONFLICT");
  return old.result as { unitId: string; children?: string[]; assignmentId?: string };
}
function floorRead(actor: Actor) {
  if (!actor.active || !["production", "stock", "quality"].some((r) => grantFor(actor.role, r as "production", "read"))) throw forbidden();
}
function unitRead(actor: Actor, u: { ownerId: string | null; document: { source: string; company: string } }) {
  floorRead(actor);
  if (u.document.source !== "mock" || u.document.company !== COMPANY) throw forbidden();
  if (actor.role === "operator" && !allowed(actor, "production", "read", { ownerId: u.ownerId })) throw forbidden();
}
function docAllowed(d: { source: string; company: string }) {
  if (d.source !== "mock" || d.company !== COMPANY) throw forbidden();
}
async function getLockedUnit(tx: Tx, id: string, actor: Actor) {
  if (!validId(id)) throw badRequest("NOT_FOUND");
  await tx.$queryRaw`SELECT id FROM floor_units WHERE id = ${id}::uuid FOR UPDATE`;
  const u = await tx.floorUnit.findUnique({ where: { id }, include: { document: true, sources: { orderBy: { lineNo: "asc" } } } });
  if (!u) throw badRequest("NOT_FOUND");
  unitRead(actor, u);
  return u;
}
/** Per-line pieces already on the floor: sources of units that were not superseded by a split or merge. */
async function countedByLine(tx: Tx, documentId: string) {
  const rows = await tx.floorUnitSource.groupBy({ by: ["lineNo"], where: { unit: { documentId, state: { notIn: SUPERSEDED } } }, _sum: { quantity: true } });
  return new Map(rows.map((r) => [r.lineNo, r._sum.quantity ?? 0]));
}
/** LOCAL-15: how many pieces of a line the floor may hold: the document quantity, or the latest approved physical count. */
async function lineLimits(tx: Pick<Tx, "partCountGap">, d: { id: string; version: number }, lines: FloorLine[]) {
  const gaps = await tx.partCountGap.findMany({ where: { documentId: d.id, documentVersion: d.version, status: "APPROVED" }, orderBy: { decidedAt: "asc" } });
  const out = new Map(lines.map((l) => [l.lineNo, l.quantity]));
  for (const g of gaps) out.set(g.lineNo, g.counted);
  return out;
}
/** Every source line must still exist in the current version as a physical line of the unit's SKU. */
async function currentSourceLines(tx: Tx, d: { id: string; version: number }, sources: { lineNo: number }[], sku: string) {
  const lines = await linesAt(tx, d.id, d.version);
  return sources.map((src) => {
    const line = lines.find((l) => l.lineNo === src.lineNo);
    if (!line || !line.physical) throw badRequest("PHYSICAL_LINE_REQUIRED");
    if (line.sku !== sku) throw conflict("SOURCE_CHANGED");
    return line;
  });
}
async function loadRoute(tx: Pick<Tx, "floorRoute">, code: string) {
  const r = await tx.floorRoute.findUnique({ where: { code } });
  if (!r) throw conflict("ROUTE_MISSING");
  return parseRoute(r);
}
async function sourceLinesFor(documentId: string, versions: number[], lineNos: number[]) {
  const rows = await db.floorDocumentVersion.findMany({ where: { documentId, version: { in: [...new Set(versions)] } } });
  return rows.map((v) => ({ version: v.version, lines: (v.lines as unknown as FloorLine[]).filter((l) => lineNos.includes(l.lineNo)) }));
}
async function linesAt(tx: Pick<Tx, "floorDocumentVersion">, documentId: string, version: number): Promise<FloorLine[]> {
  const row = await tx.floorDocumentVersion.findUnique({ where: { documentId_version: { documentId, version } } });
  if (!row || !Array.isArray(row.lines)) throw conflict("SOURCE_CHANGED");
  return row.lines as unknown as FloorLine[];
}
async function currentLine(tx: Tx, d: { id: string; version: number }, lineNo: number) {
  const line = (await linesAt(tx, d.id, d.version)).find((l) => l.lineNo === lineNo);
  if (!line || !line.physical) throw badRequest("PHYSICAL_LINE_REQUIRED");
  return line;
}

/** Explicitly loads a fixed synthetic exercise. No real document ingestion is enabled. */
export async function loadFloorExercise(actor: Actor) {
  authorize(actor, "production", "update");
  if (grantFor(actor.role, "production", "update") !== "all") throw forbidden();
  return db.$transaction(async (tx) => {
    await requestLock(tx, "floor-exercise");
    const d = await tx.floorDocument.upsert({
      where: { source_company_kind_direction_externalNo: { source: "mock", company: COMPANY, kind: "order", direction: "inbound", externalNo: "SO-DEMO-24" } },
      create: { source: "mock", company: COMPANY, kind: "order", direction: "inbound", externalNo: "SO-DEMO-24", version: 1 }, update: {},
    });
    for (const r of DEMO_ROUTES) {
      await tx.floorRoute.upsert({ where: { code: r.code }, update: {},
        create: { code: r.code, name: r.name, version: r.version, steps: r.steps as unknown as Prisma.InputJsonValue, returns: r.returns as unknown as Prisma.InputJsonValue } });
    }
    await tx.floorDocumentVersion.upsert({ where: { documentId_version: { documentId: d.id, version: 1 } },
      create: { documentId: d.id, version: 1, lines: LINES as unknown as Prisma.InputJsonValue }, update: {} });
    for (const suffix of ["A", "B"]) {
      const data = { source: "mock", company: COMPANY, documentNo: "DN-DEMO-" + suffix, lineNo: 1, sku: "POWDER-01",
        lot: "LOT-" + suffix, site: "DEMO-SITE", location: "DEMO-01", expectedRal: "RAL 9005", expectedFinish: "מט", expectedGrams: 25000 };
      await tx.powderReceipt.upsert({ where: { source_company_documentNo_lineNo: { source: data.source, company: data.company, documentNo: data.documentNo, lineNo: 1 } },
        create: { ...data, payloadHash: hash(data), mailAt: new Date("2026-12-18T08:00:00Z"), deliveryAt: new Date("2026-12-20T08:00:00Z") }, update: {} });
    }
    await audit(tx, { actorId: actor.id, entity: "floor", entityId: d.id, action: "load_exercise" });
    return d.id;
  });
}

export async function listFloor(actor: Actor) {
  floorRead(actor);
  const docs = actor.role === "operator" ? [] : await db.floorDocument.findMany({
    where: { source: "mock", company: COMPANY }, include: { versions: { orderBy: { version: "desc" }, take: 1 } }, take: 50,
  });
  const units = await db.floorUnit.findMany({
    where: { document: { source: "mock", company: COMPANY }, ...(actor.role === "operator" ? { ownerId: actor.id } : {}) },
    include: { document: true, assignments: { where: { endedAt: null } } }, orderBy: { createdAt: "desc" }, take: 500,
  });
  const operators = grantFor(actor.role, "production", "update") === "all"
    ? await db.user.findMany({ where: { active: true, role: "operator" }, select: { id: true, name: true } }) : [];
  return { docs, units, operators };
}

/** Scanning only resolves a typed identifier. It never changes a quantity or state. */
export async function resolveFloor(actor: Actor, raw: string) {
  floorRead(actor);
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,80}$/.test(code)) throw badRequest("UNKNOWN_CODE");
  const [docs, unit, assignment] = await Promise.all([
    db.floorDocument.findMany({ where: { source: "mock", company: COMPANY, externalNo: code }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } }),
    db.floorUnit.findUnique({ where: { label: code }, include: { document: true } }),
    db.carrierAssignment.findFirst({ where: { carrier: code, endedAt: null }, include: { unit: { include: { document: true } } } }),
  ]);
  if (unit) unitRead(actor, unit);
  if (assignment) unitRead(actor, assignment.unit);
  if (actor.role === "operator" && docs.length) throw forbidden();
  if (!docs.length && !unit && !assignment) throw badRequest("UNKNOWN_CODE");
  return { docs, unit: unit ? { id: unit.id, label: unit.label } : null,
    assignment: assignment ? { id: assignment.id, unitId: assignment.unitId, label: assignment.unit.label } : null };
}

export async function receiveUnit(actor: Actor, input: {
  requestId: string; documentId: string; version: number; lineNo: number; quantity: number; label: string; ownerId?: string;
}) {
  authorize(actor, "production", "update");
  if (grantFor(actor.role, "production", "update") !== "all") throw forbidden();
  checkRequest(input.requestId);
  const label = input.label.trim().toUpperCase();
  if (!validId(input.documentId) || !/^[A-Z0-9-]{3,60}$/.test(label) || !positive(input.quantity) || !positive(input.lineNo)) throw badRequest("INVALID_INPUT");
  const payloadHash = hash({ actor: actor.id, ...input, label, action: "receive" });
  return db.$transaction(async (tx) => {
    await requestLock(tx, input.requestId);
    const old = await prior(tx, input.requestId, payloadHash, actor);
    if (old) return old;
    await tx.$queryRaw`SELECT id FROM floor_documents WHERE id = ${input.documentId}::uuid FOR UPDATE`;
    const doc = await tx.floorDocument.findUnique({ where: { id: input.documentId } });
    if (!doc) throw badRequest("NOT_FOUND");
    docAllowed(doc);
    if (doc.version !== input.version) throw conflict("SOURCE_CHANGED");
    const line = await currentLine(tx, doc, input.lineNo);
    const route = await loadRoute(tx, line.route ?? "STANDARD");
    const limit = (await lineLimits(tx, doc, [line])).get(line.lineNo)!;
    if (((await countedByLine(tx, doc.id)).get(line.lineNo) ?? 0) + input.quantity > limit) throw conflict("QUANTITY_EXCEEDED");
    if (await tx.floorUnit.findUnique({ where: { label } })) throw conflict("LABEL_EXISTS");
    if (input.ownerId) {
      const owner = await tx.user.findFirst({ where: { id: input.ownerId, active: true, role: { in: ["operator", "production_lead"] } } });
      if (!owner) throw badRequest("INVALID_OWNER");
    }
    const u = await tx.floorUnit.create({ data: { label, documentId: doc.id, sourceVersion: doc.version, lineNo: line.lineNo,
      sku: line.sku, quantity: input.quantity, ownerId: input.ownerId || actor.id, routeCode: route.code, routeVersion: route.version,
      station: route.steps[0]?.station ?? "RECEIVING",
      sources: { create: { lineNo: line.lineNo, quantity: input.quantity } } } });
    const result = { unitId: u.id };
    await tx.floorEvent.create({ data: { requestId: input.requestId, payloadHash, actorId: actor.id, unitId: u.id, action: "receive", result } });
    await audit(tx, { actorId: actor.id, entity: "floor_units", entityId: u.id, action: "receive", after: { quantity: u.quantity, lineNo: u.lineNo } });
    return result;
  });
}

export type FloorAction = "move" | "split" | "hold" | "release" | "rework" | "ship" | "reconfirm";
export interface FloorCommand {
  requestId: string; unitId: string; revision: number; action: FloorAction;
  quantity?: number; station?: string; reason?: string; assignmentId?: string;
  /** Split of a unit that holds several lines: how many pieces of each line go to the first new unit. */
  sourceQuantities?: { lineNo: number; quantity: number }[];
}
function authorizeCommand(actor: Actor, action: FloorAction, ownerId: string | null) {
  switch (action) {
    case "move": case "split": authorize(actor, "production", "update", { ownerId }); break;
    case "hold": authorize(actor, "quality", "update"); break;
    case "release": case "rework": authorize(actor, "quality", "approve"); break;
    case "ship": authorize(actor, "shipments", "update"); break;
    case "reconfirm": authorize(actor, "production", "update", { ownerId }); break;
    default: throw badRequest("INVALID_INPUT");
  }
}

/** One explicit confirmation, one append-only event. Replays return the original result. */
export async function applyFloorAction(actor: Actor, c: FloorCommand) {
  checkRequest(c.requestId);
  const payloadHash = hash({ actor: actor.id, ...c });
  return db.$transaction(async (tx) => {
    await requestLock(tx, c.requestId);
    const u = await getLockedUnit(tx, c.unitId, actor);
    authorizeCommand(actor, c.action, u.ownerId);
    const old = await prior(tx, c.requestId, payloadHash, actor);
    if (old) return old;
    if (c.assignmentId) {
      if (!validId(c.assignmentId)) throw badRequest("INVALID_INPUT");
      await tx.$queryRaw`SELECT id FROM carrier_assignments WHERE id = ${c.assignmentId}::uuid FOR UPDATE`;
      const a = await tx.carrierAssignment.findUnique({ where: { id: c.assignmentId } });
      if (!a || a.unitId !== u.id || a.endedAt) throw conflict("STALE_ASSIGNMENT");
    }
    if (u.revision !== c.revision) throw conflict("STALE_VERSION");
    if ((CLOSED_STATES as readonly string[]).includes(u.state)) throw conflict("INVALID_TRANSITION");
    await tx.$queryRaw`SELECT id FROM floor_documents WHERE id = ${u.documentId}::uuid FOR SHARE`;
    const document = await tx.floorDocument.findUniqueOrThrow({ where: { id: u.documentId } });
    u.document = document;
    const lines = await currentSourceLines(tx, document, u.sources, u.sku);
    if (c.action !== "reconfirm" && u.sourceVersion !== u.document.version) throw conflict("SOURCE_CHANGED");
    const route = await loadRoute(tx, u.routeCode);
    if (c.action !== "reconfirm" && route.version !== u.routeVersion) throw conflict("ROUTE_CHANGED");
    let move: ReturnType<typeof classifyMove> = null;
    let state = u.state, station = u.station, coatRound = u.coatRound;
    let children: string[] | undefined;
    const reason = ["hold", "release", "rework", "reconfirm"].includes(c.action) ? reasonText(c.reason ?? "")
      : c.action === "move" && c.reason?.trim() ? reasonText(c.reason) : "";
    if (c.action === "split" || c.action === "ship") {
      const active = await tx.powderAllocation.findFirst({ where: { unitId: u.id, OR: [{ reservedGrams: { gt: 0 } }, { issuedGrams: { gt: 0 } }] } });
      if (active) throw conflict("MATERIAL_ALLOCATION_OPEN");
    }
    switch (c.action) {
      case "move":
        if (u.state !== "PENDING" || typeof c.station !== "string") throw badRequest("INVALID_INPUT");
        move = classifyMove(route, u.station, c.station);
        if (!move) throw conflict("ROUTE_FORBIDDEN");
        // A skip or a return is an exception to the route: it needs a reason, kept with the event.
        if (move.kind !== "next") reasonText(c.reason ?? "");
        station = move.to; break;
      case "hold":
        if (!["PENDING", "RELEASED"].includes(u.state)) throw conflict("INVALID_TRANSITION");
        state = "QUARANTINE"; break;
      case "release":
        if (!["PENDING", "QUARANTINE"].includes(u.state)) throw conflict("INVALID_TRANSITION");
        state = "RELEASED"; break;
      case "rework":
        if (!["RELEASED", "QUARANTINE"].includes(u.state)) throw conflict("INVALID_TRANSITION");
        // Recoating: the same unit goes round again; the round number and the reason stay in its history.
        state = "PENDING"; coatRound += 1; break;
      case "ship":
        if (u.state !== "RELEASED") throw conflict("QUALITY_RELEASE_REQUIRED");
        if (c.quantity !== undefined && c.quantity !== u.quantity) {
          // Partial shipment (doc 26 §11.1.5): the shipped pieces become their own unit; the rest stays released.
          if (!positive(c.quantity) || c.quantity > u.quantity) throw conflict("QUANTITY_EXCEEDED");
          children = await createChildren(tx, u, [{ quantity: c.quantity, state: "SHIPPED" }, { quantity: u.quantity - c.quantity, state: "RELEASED" }]);
          state = "SPLIT"; break;
        }
        state = "SHIPPED"; break;
      case "split": {
        if (!positive(c.quantity ?? 0) || c.quantity! >= u.quantity) throw conflict("QUANTITY_EXCEEDED");
        const first = splitSources(u.sources, c.quantity!, c.sourceQuantities);
        const rest = u.sources.map((src) => ({ lineNo: src.lineNo, quantity: src.quantity - (first.find((f) => f.lineNo === src.lineNo)?.quantity ?? 0) }))
          .filter((x) => x.quantity > 0);
        children = [];
        for (const part of [first, rest]) {
          const quantity = part.reduce((n, x) => n + x.quantity, 0);
          const child = await tx.floorUnit.create({ data: { label: "FU-" + randomUUID().toUpperCase(), documentId: u.documentId,
            sourceVersion: u.sourceVersion, lineNo: part[0]!.lineNo, sku: u.sku, quantity, state: u.state, station: u.station, coatRound: u.coatRound,
            routeCode: u.routeCode, routeVersion: u.routeVersion,
            ownerId: u.ownerId, parentId: u.id, sources: { create: part } } });
          await tx.floorUnitLink.create({ data: { fromId: u.id, toId: child.id, kind: "split" } });
          children.push(child.id);
        }
        state = "SPLIT"; break;
      }
      case "reconfirm": {
        if (u.sourceVersion === u.document.version && u.routeVersion === route.version) throw conflict("SOURCE_CHANGED");
        if (!route.steps.some((x) => x.station === u.station)) throw conflict("ROUTE_FORBIDDEN"); // the station left the route: needs a decision
        const counted = await countedByLine(tx, u.documentId);
        const limits = await lineLimits(tx, u.document, lines);
        if (lines.some((l) => (counted.get(l.lineNo) ?? 0) > limits.get(l.lineNo)!)) throw conflict("QUANTITY_EXCEEDED");
        break;
      }
    }
    if ((CLOSED_STATES as readonly string[]).includes(state)) await tx.carrierAssignment.updateMany({ where: { unitId: u.id, endedAt: null }, data: { endedAt: new Date() } });
    await tx.floorUnit.update({ where: { id: u.id }, data: { state, station, coatRound, revision: { increment: 1 },
      ...(c.action === "reconfirm" ? { sourceVersion: u.document.version, routeVersion: route.version } : {}) } });
    const result = { unitId: u.id, ...(children ? { children } : {}) };
    await tx.floorEvent.create({ data: { requestId: c.requestId, payloadHash, actorId: actor.id, unitId: u.id, action: c.action, result } });
    await audit(tx, { actorId: actor.id, entity: "floor_units", entityId: u.id, action: c.action,
      before: { state: u.state, station: u.station, revision: u.revision },
      after: { state, station, reason, coatRound, children: children ?? [], ...(move ? { move: move.kind, skipped: move.skipped } : {}) } });
    return result;
  });
}

/** Which pieces of each line go to the first unit of a split. One-line units need no breakdown; mixed units must say. */
function splitSources(sources: { lineNo: number; quantity: number }[], quantity: number, given?: { lineNo: number; quantity: number }[]) {
  if (sources.length === 1) return [{ lineNo: sources[0]!.lineNo, quantity }];
  if (!given?.length) throw badRequest("SOURCE_BREAKDOWN_REQUIRED");
  const seen = new Set<number>();
  const out = given.filter((g) => g.quantity !== 0).map((g) => {
    const src = sources.find((x) => x.lineNo === g.lineNo);
    if (!src || seen.has(g.lineNo) || !Number.isSafeInteger(g.quantity) || g.quantity < 0 || g.quantity > src.quantity) throw badRequest("SOURCE_BREAKDOWN_INVALID");
    seen.add(g.lineNo);
    return { lineNo: g.lineNo, quantity: g.quantity };
  });
  if (!out.length || out.reduce((n, x) => n + x.quantity, 0) !== quantity) throw badRequest("SOURCE_BREAKDOWN_INVALID");
  return out.sort((a, b) => a.lineNo - b.lineNo);
}

/**
 * LOCAL-12: put several units of one document on one carrier as one unit, e.g. 10 pieces of line 1 and 14 of line 2
 * (same SKU and finish). The new unit keeps each line's count; the old units are closed as MERGED with a link.
 */
export async function mergeUnits(actor: Actor, input: { requestId: string; units: { id: string; revision: number }[]; label: string }) {
  checkRequest(input.requestId);
  const label = input.label.trim().toUpperCase();
  const ids = input.units.map((x) => x.id);
  if (ids.length < 2 || ids.length > 20 || new Set(ids).size !== ids.length || !ids.every(validId) || !/^[A-Z0-9-]{3,60}$/.test(label)) throw badRequest("INVALID_INPUT");
  const payloadHash = hash({ actor: actor.id, units: [...input.units].sort((a, b) => a.id.localeCompare(b.id)), label, action: "merge" });
  return db.$transaction(async (tx) => {
    await requestLock(tx, input.requestId);
    const units = [];
    for (const want of [...input.units].sort((a, b) => a.id.localeCompare(b.id))) { // fixed lock order
      const u = await getLockedUnit(tx, want.id, actor);
      authorize(actor, "production", "update", { ownerId: u.ownerId });
      units.push({ u, revision: want.revision });
    }
    const old = await prior(tx, input.requestId, payloadHash, actor);
    if (old) return old;
    const [{ u: first }] = units as [typeof units[number]];
    for (const { u, revision } of units) {
      if (u.revision !== revision) throw conflict("STALE_VERSION");
      if (u.documentId !== first.documentId) throw conflict("MERGE_DIFFERENT_ORDER");
      if (u.sku !== first.sku) throw conflict("MERGE_DIFFERENT_ITEM");
      if (u.routeCode !== first.routeCode || u.routeVersion !== first.routeVersion) throw conflict("MERGE_DIFFERENT_ROUTE");
      if (!["PENDING", "RELEASED"].includes(u.state) || u.state !== first.state || u.station !== first.station || u.coatRound !== first.coatRound) throw conflict("MERGE_DIFFERENT_STATE");
    }
    await tx.$queryRaw`SELECT id FROM floor_documents WHERE id = ${first.documentId}::uuid FOR SHARE`;
    const document = await tx.floorDocument.findUniqueOrThrow({ where: { id: first.documentId } });
    if (units.some(({ u }) => u.sourceVersion !== document.version)) throw conflict("SOURCE_CHANGED");
    const allSources = units.flatMap(({ u }) => u.sources);
    const lines = await currentSourceLines(tx, document, allSources, first.sku);
    if (new Set(lines.map((l) => l.finish)).size > 1) throw conflict("MERGE_DIFFERENT_FINISH");
    if (new Set(lines.map((l) => l.uom ?? "יח'")).size > 1) throw conflict("MERGE_DIFFERENT_UOM"); // never convert set ↔ piece ↔ kg
    if (await tx.powderAllocation.findFirst({ where: { unitId: { in: ids }, OR: [{ reservedGrams: { gt: 0 } }, { issuedGrams: { gt: 0 } }] } })) throw conflict("MATERIAL_ALLOCATION_OPEN");
    if (await tx.floorUnit.findUnique({ where: { label } })) throw conflict("LABEL_EXISTS");
    const byLine = new Map<number, number>();
    for (const src of allSources) byLine.set(src.lineNo, (byLine.get(src.lineNo) ?? 0) + src.quantity);
    const sources = [...byLine].sort((a, b) => a[0] - b[0]).map(([lineNo, quantity]) => ({ lineNo, quantity }));
    const owners = new Set(units.map(({ u }) => u.ownerId));
    const merged = await tx.floorUnit.create({ data: { label, documentId: document.id, sourceVersion: document.version, lineNo: sources[0]!.lineNo,
      sku: first.sku, quantity: sources.reduce((n, x) => n + x.quantity, 0), state: first.state, station: first.station, coatRound: first.coatRound,
      routeCode: first.routeCode, routeVersion: first.routeVersion,
      ownerId: owners.size === 1 ? first.ownerId : actor.id, sources: { create: sources } } });
    for (const { u } of units) {
      await tx.floorUnit.update({ where: { id: u.id }, data: { state: "MERGED", revision: { increment: 1 } } });
      await tx.floorUnitLink.create({ data: { fromId: u.id, toId: merged.id, kind: "merge" } });
    }
    await tx.carrierAssignment.updateMany({ where: { unitId: { in: ids }, endedAt: null }, data: { endedAt: new Date() } });
    const result = { unitId: merged.id, merged: ids };
    await tx.floorEvent.create({ data: { requestId: input.requestId, payloadHash, actorId: actor.id, unitId: merged.id, action: "merge", result } });
    await audit(tx, { actorId: actor.id, entity: "floor_units", entityId: merged.id, action: "merge", after: { from: ids, sources } });
    return result;
  });
}

export async function assignCarrier(actor: Actor, unitId: string, carrierRaw: string, requestId: string) {
  authorize(actor, "production", "update");
  if (grantFor(actor.role, "production", "update") !== "all") throw forbidden();
  checkRequest(requestId);
  const carrier = carrierRaw.trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,50}$/.test(carrier)) throw badRequest("INVALID_INPUT");
  return db.$transaction(async (tx) => {
    await requestLock(tx, requestId);
    await requestLock(tx, "carrier:" + carrier);
    const u = await getLockedUnit(tx, unitId, actor);
    const payloadHash = hash({ actor: actor.id, unitId, carrier });
    const old = await prior(tx, requestId, payloadHash, actor);
    if (old) return old;
    if ((CLOSED_STATES as readonly string[]).includes(u.state)) throw conflict("INVALID_TRANSITION");
    await tx.carrierAssignment.updateMany({ where: { carrier, endedAt: null }, data: { endedAt: new Date() } });
    const a = await tx.carrierAssignment.create({ data: { carrier, unitId } });
    const result = { unitId, assignmentId: a.id };
    await tx.floorEvent.create({ data: { requestId, payloadHash, actorId: actor.id, unitId, action: "assign_carrier", result } });
    await audit(tx, { actorId: actor.id, entity: "carrier", entityId: a.id, action: "assign", after: { carrier, unitId } });
    return result;
  });
}

export async function floorUnitDetails(actor: Actor, id: string) {
  floorRead(actor);
  if (!validId(id)) throw badRequest("NOT_FOUND");
  const u = await db.floorUnit.findUnique({ where: { id }, include: {
    document: true, events: { orderBy: { createdAt: "desc" } }, children: true, sources: { orderBy: { lineNo: "asc" } },
    inspections: { orderBy: { createdAt: "desc" } },
    linksIn: { include: { from: { select: { id: true, label: true } } } }, linksOut: { include: { to: { select: { id: true, label: true } } } },
    assignments: { orderBy: { startedAt: "desc" } }, photos: { select: { id: true, createdAt: true, assignmentId: true } },
  } });
  if (!u) throw badRequest("NOT_FOUND");
  unitRead(actor, u);
  const sourceLines = await sourceLinesFor(u.documentId, [u.sourceVersion, u.document.version], u.sources.map((x) => x.lineNo));
  const routeRow = await db.floorRoute.findUnique({ where: { code: u.routeCode } });
  const route = routeRow ? parseRoute(routeRow) : null;
  return { ...u, sourceLines, route, moves: route && route.version === u.routeVersion ? allowedMoves(route, u.station) : [] };
}

type LockedUnit = Awaited<ReturnType<typeof getLockedUnit>>;
/** Split a one-line unit into parts with their own states. Mixed units are split by line first (explicit breakdown). */
async function createChildren(tx: Tx, u: LockedUnit, parts: { quantity: number; state: string }[]) {
  if (u.sources.length !== 1) throw conflict("SPLIT_BY_LINE_FIRST");
  const lineNo = u.sources[0]!.lineNo;
  const ids: string[] = [];
  for (const p of parts.filter((x) => x.quantity > 0)) {
    const child = await tx.floorUnit.create({ data: { label: "FU-" + randomUUID().toUpperCase(), documentId: u.documentId,
      sourceVersion: u.sourceVersion, lineNo, sku: u.sku, quantity: p.quantity, state: p.state, station: u.station, coatRound: u.coatRound,
      routeCode: u.routeCode, routeVersion: u.routeVersion, ownerId: u.ownerId, parentId: u.id, sources: { create: { lineNo, quantity: p.quantity } } } });
    await tx.floorUnitLink.create({ data: { fromId: u.id, toId: child.id, kind: "split" } });
    ids.push(child.id);
  }
  return ids;
}

export const CHECK_TYPES = { visual: "בדיקה חזותית (דמו)", thickness: "עובי שכבה (דמו)", adhesion: "הידבקות (דמו)" } as const;
export type QualityInput = {
  requestId: string; unitId: string; revision: number; checkType: string; procedureRef: string; sampleSize: number;
  measuredMicrons?: number | null; observation: string; passed: number; quarantined: number; pending: number;
};

/**
 * LOCAL-14: record one inspection and partition the unit by its outcome, e.g. 24 → 20 released, 3 quarantined, 1 pending.
 * The inspector states the result; the system does not judge a measurement against a standard it has not been given.
 */
export async function inspectUnit(actor: Actor, q: QualityInput) {
  checkRequest(q.requestId);
  authorize(actor, "quality", "update");
  if (q.passed > 0) authorize(actor, "quality", "approve"); // releasing is an approval, not just an observation
  const counts = [q.passed, q.quarantined, q.pending];
  if (!counts.every((n) => Number.isSafeInteger(n) && n >= 0) || !Object.hasOwn(CHECK_TYPES, q.checkType)
    || !/^[A-Z0-9-]{2,40}$/.test(q.procedureRef.trim().toUpperCase()) || !positive(q.sampleSize)
    || (q.measuredMicrons != null && !(Number.isSafeInteger(q.measuredMicrons) && q.measuredMicrons >= 1 && q.measuredMicrons <= 5000))) throw badRequest("INVALID_INPUT");
  const observation = reasonText(q.observation);
  const payloadHash = hash({ actor: actor.id, ...q, action: "inspect" });
  return db.$transaction(async (tx) => {
    await requestLock(tx, q.requestId);
    const u = await getLockedUnit(tx, q.unitId, actor);
    const old = await prior(tx, q.requestId, payloadHash, actor);
    if (old) return old;
    if (u.revision !== q.revision) throw conflict("STALE_VERSION");
    if (!["PENDING", "QUARANTINE"].includes(u.state)) throw conflict("INVALID_TRANSITION");
    const document = await tx.floorDocument.findUniqueOrThrow({ where: { id: u.documentId } });
    if (u.sourceVersion !== document.version) throw conflict("SOURCE_CHANGED");
    if (counts.reduce((a, b) => a + b, 0) !== u.quantity) throw badRequest("QUALITY_COUNTS_MISMATCH");
    if (q.sampleSize > u.quantity) throw badRequest("INVALID_INPUT");
    const buckets = [{ quantity: q.passed, state: "RELEASED" }, { quantity: q.quarantined, state: "QUARANTINE" }, { quantity: q.pending, state: "PENDING" }];
    const used = buckets.filter((b) => b.quantity > 0);
    let children: string[] | undefined, state = used[0]!.state;
    if (used.length > 1) {
      if (await tx.powderAllocation.findFirst({ where: { unitId: u.id, OR: [{ reservedGrams: { gt: 0 } }, { issuedGrams: { gt: 0 } }] } })) throw conflict("MATERIAL_ALLOCATION_OPEN");
      children = await createChildren(tx, u, buckets);
      state = "SPLIT";
      await tx.carrierAssignment.updateMany({ where: { unitId: u.id, endedAt: null }, data: { endedAt: new Date() } });
    }
    await tx.floorUnit.update({ where: { id: u.id }, data: { state, revision: { increment: 1 } } });
    const rec = await tx.qualityRecord.create({ data: { unitId: u.id, actorId: actor.id, checkType: q.checkType, procedureRef: q.procedureRef.trim().toUpperCase(),
      sampleSize: q.sampleSize, measuredMicrons: q.measuredMicrons ?? null, observation, passed: q.passed, quarantined: q.quarantined, pending: q.pending } });
    const result = { unitId: u.id, recordId: rec.id, ...(children ? { children } : {}) };
    await tx.floorEvent.create({ data: { requestId: q.requestId, payloadHash, actorId: actor.id, unitId: u.id, action: "inspect", result } });
    await audit(tx, { actorId: actor.id, entity: "quality_records", entityId: rec.id, action: "inspect",
      before: { state: u.state, quantity: u.quantity }, after: { state, passed: q.passed, quarantined: q.quarantined, pending: q.pending, children: children ?? [] } });
    return result;
  });
}

/** Operational progress of one document (doc 26 §11.1.5). Not an ERP change; "closed" only when every piece shipped. */
export async function documentProgress(actor: Actor, documentId: string) {
  floorRead(actor);
  if (actor.role === "operator") throw forbidden();
  if (!validId(documentId)) throw badRequest("NOT_FOUND");
  const d = await db.floorDocument.findUnique({ where: { id: documentId } });
  if (!d) throw badRequest("NOT_FOUND");
  docAllowed(d);
  const physical = (await linesAt(db, d.id, d.version)).filter((l) => l.physical);
  const ordered = physical.reduce((n, l) => n + l.quantity, 0);
  const gaps = await db.partCountGap.findMany({ where: { documentId: d.id, documentVersion: d.version }, orderBy: { createdAt: "asc" } });
  const limits = await lineLimits(db, d, physical);
  const rows = await db.floorUnit.groupBy({ by: ["state"], where: { documentId: d.id, state: { notIn: SUPERSEDED } }, _sum: { quantity: true } });
  const by = (st: string) => rows.find((r) => r.state === st)?._sum.quantity ?? 0;
  const received = rows.reduce((n, r) => n + (r._sum.quantity ?? 0), 0);
  const shipped = by("SHIPPED");
  return { ordered, received, pending: by("PENDING"), quarantined: by("QUARANTINE"), available: by("RELEASED"), shipped,
    notShipped: ordered - shipped, closed: ordered > 0 && shipped === ordered,
    // A count gap is shown next to the document figure, never instead of it.
    counted: [...limits.values()].reduce((n, x) => n + x, 0),
    gaps: gaps.map((g) => ({ id: g.id, lineNo: g.lineNo, uom: g.uom, expected: g.expected, counted: g.counted, status: g.status, reason: g.reason,
      evidenceRef: g.evidenceRef, requestedBy: g.requestedBy, decisionReason: g.decisionReason })) };
}

/** LOCAL-15: report that the physical count of a line differs from the document. Evidence is a reference (photo or form id). */
export async function reportCountGap(actor: Actor, input: { documentId: string; version: number; lineNo: number; counted: number; reason: string; evidenceRef: string }) {
  authorize(actor, "production", "update");
  if (grantFor(actor.role, "production", "update") !== "all") throw forbidden();
  const evidenceRef = input.evidenceRef.trim().toUpperCase();
  if (!validId(input.documentId) || !Number.isSafeInteger(input.counted) || input.counted < 0 || input.counted > 1_000_000 || !/^[A-Z0-9-]{3,60}$/.test(evidenceRef)) throw badRequest("INVALID_INPUT");
  const reason = reasonText(input.reason);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM floor_documents WHERE id = ${input.documentId}::uuid FOR UPDATE`;
    const doc = await tx.floorDocument.findUnique({ where: { id: input.documentId } });
    if (!doc) throw badRequest("NOT_FOUND");
    docAllowed(doc);
    if (doc.version !== input.version) throw conflict("SOURCE_CHANGED");
    const line = await currentLine(tx, doc, input.lineNo);
    if (input.counted === line.quantity) throw badRequest("NO_GAP");
    if (await tx.partCountGap.findFirst({ where: { documentId: doc.id, lineNo: line.lineNo, status: "PENDING" } })) throw conflict("GAP_PENDING");
    const g = await tx.partCountGap.create({ data: { documentId: doc.id, documentVersion: doc.version, lineNo: line.lineNo, uom: line.uom ?? "יח'",
      expected: line.quantity, counted: input.counted, reason, evidenceRef, requestedBy: actor.id } });
    await audit(tx, { actorId: actor.id, entity: "part_count_gaps", entityId: g.id, action: "report", after: { lineNo: g.lineNo, expected: g.expected, counted: g.counted, evidenceRef } });
    return { id: g.id };
  });
}

/** A second person decides. Approving never edits the document or the ERP mirror; it sets the local receiving limit. */
export async function decideCountGap(actor: Actor, id: string, approve: boolean, why: string) {
  authorize(actor, "quality", "approve");
  if (!validId(id)) throw badRequest("NOT_FOUND");
  const decisionReason = reasonText(why);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM part_count_gaps WHERE id = ${id}::uuid FOR UPDATE`;
    const g = await tx.partCountGap.findUnique({ where: { id }, include: { document: true } });
    if (!g) throw badRequest("NOT_FOUND");
    docAllowed(g.document);
    if (g.status !== "PENDING") throw conflict("NOT_PENDING");
    if (g.requestedBy === actor.id) throw forbidden();
    if (g.document.version !== g.documentVersion) throw conflict("SOURCE_CHANGED");
    if (approve) {
      const held = (await countedByLine(tx, g.documentId)).get(g.lineNo) ?? 0;
      if (held > g.counted) throw conflict("QUANTITY_EXCEEDED"); // more pieces already on the floor than the new count
    }
    await tx.partCountGap.update({ where: { id }, data: { status: approve ? "APPROVED" : "REJECTED", decidedBy: actor.id, decisionReason, decidedAt: new Date() } });
    await audit(tx, { actorId: actor.id, entity: "part_count_gaps", entityId: id, action: approve ? "approve" : "reject", after: { decisionReason } });
    return { id, status: approve ? "APPROVED" : "REJECTED" };
  });
}
