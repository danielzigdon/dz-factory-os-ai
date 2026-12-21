"use server";
import { revalidatePath } from "next/cache";
import { zonedTime } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { HttpError } from "@/server/errors";
import * as floor from "@/server/floor";
import * as stock from "@/server/stock";
import { saveFloorPhoto } from "@/server/floor-photos";

export type MutationResult = { ok?: boolean; error?: string; unitId?: string; photoId?: string };
const str = (f: FormData, key: string) => String(f.get(key) ?? "");
const num = (f: FormData, key: string) => Number(str(f, key));
async function run(fn: () => Promise<unknown>): Promise<MutationResult> {
  try {
    const r = await fn() as { unitId?: string } | string | undefined;
    revalidatePath("/floor"); revalidatePath("/floor/unit/[id]", "page"); revalidatePath("/stock"); revalidatePath("/board");
    if (typeof r === "object" && r && "status" in r && r.status === "REVIEW") return { error: "REVIEW_REQUIRED" };
    return { ok: true, ...(typeof r === "object" && r ? { unitId: r.unitId } : {}) };
  } catch (e) {
    if (e instanceof HttpError) return { error: e.code };
    throw e;
  }
}
export async function loadExerciseAction(_: MutationResult, _f: FormData) {
  const a = await requireActor(); return run(() => floor.loadFloorExercise(a));
}
export async function receiveUnitAction(_: MutationResult, f: FormData) {
  const a = await requireActor();
  return run(() => floor.receiveUnit(a, { requestId: str(f, "requestId"), documentId: str(f, "documentId"),
    version: num(f, "version"), lineNo: num(f, "lineNo"), quantity: num(f, "quantity"), label: str(f, "label"),
    ownerId: str(f, "ownerId") || undefined }));
}
export async function floorAction(_: MutationResult, f: FormData) {
  const a = await requireActor();
  return run(() => floor.applyFloorAction(a, { requestId: str(f, "requestId"), unitId: str(f, "unitId"), revision: num(f, "revision"),
    action: str(f, "action") as floor.FloorAction, quantity: str(f, "quantity") ? num(f, "quantity") : undefined,
    station: str(f, "station") || undefined, reason: str(f, "reason") || undefined, assignmentId: str(f, "assignmentId") || undefined,
    ...sourceBreakdown(f) }));
}
/** LOCAL-12: per-line split fields src-<lineNo>; when present, the split quantity is their sum. */
function sourceBreakdown(f: FormData) {
  const parts = [...f.keys()].filter((k) => /^src-\d+$/.test(k)).map((k) => ({ lineNo: Number(k.slice(4)), quantity: str(f, k) === "" ? 0 : num(f, k) }));
  if (!parts.length) return {};
  return { sourceQuantities: parts, quantity: parts.reduce((n, p) => n + p.quantity, 0) };
}
export async function inspectAction(_: MutationResult, f: FormData) {
  const a = await requireActor();
  return run(() => floor.inspectUnit(a, { requestId: str(f, "requestId"), unitId: str(f, "unitId"), revision: num(f, "revision"),
    checkType: str(f, "checkType"), procedureRef: str(f, "procedureRef"), sampleSize: num(f, "sampleSize"),
    measuredMicrons: str(f, "microns") ? num(f, "microns") : null, observation: str(f, "observation"),
    passed: num(f, "passed"), quarantined: num(f, "quarantined"), pending: num(f, "pending") }));
}
export async function countGapAction(_: MutationResult, f: FormData) {
  const a = await requireActor();
  return run(() => floor.reportCountGap(a, { documentId: str(f, "documentId"), version: num(f, "version"), lineNo: num(f, "lineNo"),
    counted: num(f, "counted"), reason: str(f, "reason"), evidenceRef: str(f, "evidenceRef") }));
}
export async function countGapDecisionAction(_: MutationResult, f: FormData) {
  const a = await requireActor();
  return run(() => floor.decideCountGap(a, str(f, "id"), str(f, "approve") === "yes", str(f, "reason")));
}
export async function mergeAction(_: MutationResult, f: FormData) {
  const a = await requireActor();
  const units = f.getAll("unit").map(String).map((v) => { const [id, rev] = v.split(":"); return { id: id ?? "", revision: Number(rev) }; });
  return run(() => floor.mergeUnits(a, { requestId: str(f, "requestId"), units, label: str(f, "label") }));
}
export async function carrierAction(_: MutationResult, f: FormData) {
  const a = await requireActor(); return run(() => floor.assignCarrier(a, str(f, "unitId"), str(f, "carrier"), str(f, "requestId")));
}
export async function photoAction(_: MutationResult, f: FormData) {
  const a = await requireActor();
  return run(async () => {
    const file = f.get("photo");
    if (!(file instanceof File)) throw new HttpError(400, "INVALID_IMAGE");
    return saveFloorPhoto(a, str(f, "unitId"), str(f, "assignmentId") || null, file);
  });
}
export async function receiptAction(_: MutationResult, f: FormData) {
  const a = await requireActor();
  return run(() => stock.confirmReceipt(a, { receiptId: str(f, "receiptId"), actualRal: str(f, "ral"), actualFinish: str(f, "finish"),
    grossGrams: num(f, "gross"), tareGrams: str(f, "tare") ? num(f, "tare") : null,
    physicalAt: zonedTime(str(f, "physicalAt")), evidenceRef: str(f, "evidence") }));
}
export async function balanceAction(_: MutationResult, f: FormData) {
  const a = await requireActor(); return run(() => stock.confirmBalanceObservation(a, str(f, "receiptId"), zonedTime(str(f, "at")), str(f, "evidence")));
}
export async function powderAction(_: MutationResult, f: FormData) {
  const a = await requireActor();
  return run(() => stock.movePowder(a, { requestId: str(f, "requestId"), lotId: str(f, "lotId"), action: str(f, "action") as stock.PowderAction,
    grams: num(f, "grams"), unitId: str(f, "unitId") || undefined, reason: str(f, "reason") }));
}
export async function openPackageAction(_: MutationResult, f: FormData) {
  const a = await requireActor(); return run(() => stock.openPackage(a, { requestId: str(f, "requestId"), lotId: str(f, "lotId"), reason: str(f, "reason") }));
}
export async function transferAction(_: MutationResult, f: FormData) {
  const a = await requireActor();
  return run(() => stock.transferPowder(a, { requestId: str(f, "requestId"), lotId: str(f, "lotId"), grams: num(f, "grams"), toLocation: str(f, "toLocation"), reason: str(f, "reason") }));
}
export async function adjustmentAction(_: MutationResult, f: FormData) {
  const a = await requireActor(); return run(() => stock.requestAdjustment(a, str(f, "lotId"), num(f, "counted"), str(f, "reason")));
}
export async function adjustmentDecisionAction(_: MutationResult, f: FormData) {
  const a = await requireActor(); return run(() => stock.decideAdjustment(a, str(f, "id"), str(f, "approve") === "yes", str(f, "reason")));
}
