import "server-only";
import sharp from "sharp";
import type { Actor } from "@yc/domain";
import { grantFor } from "@yc/domain";
import { db } from "./db";
import { floorUnitDetails } from "./floor";
import { audit } from "./audit";
import { badRequest, forbidden } from "./errors";

export async function saveFloorPhoto(actor: Actor, unitId: string, assignmentId: string | null, file: File) {
  if (!grantFor(actor.role, "production", "update")) throw forbidden();
  const unit = await floorUnitDetails(actor, unitId);
  if (assignmentId && !unit.assignments.some((a) => a.id === assignmentId)) throw badRequest("STALE_ASSIGNMENT");
  if (file.size < 8 || file.size > 512_000 || !["image/png", "image/jpeg"].includes(file.type)) throw badRequest("INVALID_IMAGE");
  const raw = Buffer.from(await file.arrayBuffer());
  let png: Buffer;
  try {
    const image = sharp(raw, { limitInputPixels: 16_000_000, failOn: "error" });
    const meta = await image.metadata();
    if (!["png", "jpeg"].includes(meta.format ?? "")) throw new Error("format");
    // Decode and re-encode, removing metadata and limiting stored dimensions.
    png = await image.resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).png().toBuffer();
    if (png.length > 2_000_000) throw new Error("size");
  } catch { throw badRequest("INVALID_IMAGE"); }
  return db.$transaction(async (tx) => {
    const photo = await tx.floorPhoto.create({ data: { unitId, assignmentId, actorId: actor.id, bytes: new Uint8Array(png) } });
    await audit(tx, { actorId: actor.id, entity: "floor_photos", entityId: photo.id, action: "attach", after: { unitId, assignmentId } });
    return photo.id;
  });
}
export async function readFloorPhoto(actor: Actor, id: string) {
  if (!actor.active || !["production", "stock", "quality"].some((r) => grantFor(actor.role, r as "production", "read"))) throw forbidden();
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw badRequest("NOT_FOUND");
  const photo = await db.floorPhoto.findUnique({ where: { id } });
  if (!photo) throw badRequest("NOT_FOUND");
  await floorUnitDetails(actor, photo.unitId);
  return photo.bytes;
}
