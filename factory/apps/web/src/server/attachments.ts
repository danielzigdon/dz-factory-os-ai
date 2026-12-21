import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { grantFor, type Actor } from "@yc/domain";
import { audit } from "./audit";
import { db } from "./db";
import { badRequest, conflict, forbidden } from "./errors";
import { authorizeLead } from "./leads";

// LOCAL-18: lead file controls. Limits are stored defaults until Daniel decides (ממתין להחלטה);
// the real retention policy waits on Q-11, so nothing is purged automatically.
export const MAX_FILE_BYTES = 2_000_000;
const TYPES = {
  pdf: { mime: "application/pdf", ext: ["pdf"] },
  png: { mime: "image/png", ext: ["png"] },
  jpeg: { mime: "image/jpeg", ext: ["jpg", "jpeg"] },
} as const;
type Kind = keyof typeof TYPES;
const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
const ACTIVE_PDF = /\/(JavaScript|JS|Launch|EmbeddedFile|RichMedia|XFA)\b/;

/** Detects the real type from the first bytes, never from the browser's claim. */
export function sniff(bytes: Uint8Array): Kind | null {
  const b = Buffer.from(bytes.subarray(0, 8));
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (b.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  return null;
}

/** Keeps a display name only: no folders, control or path characters, at most 120 characters. */
export function cleanFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  return base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").replace(/\s+/g, " ").trim().slice(-120);
}

/** Format and size checks. Returns the detected type or throws a coded error. */
export function validateFile(name: string, bytes: Uint8Array): { kind: Kind; filename: string } {
  if (bytes.length < 8) throw badRequest("FILE_EMPTY");
  if (bytes.length > MAX_FILE_BYTES) throw badRequest("FILE_TOO_LARGE");
  const filename = cleanFilename(name);
  const ext = filename.includes(".") ? filename.split(".").pop()!.toLowerCase() : "";
  const kind = sniff(bytes);
  if (!kind || !filename || filename.startsWith(".")) throw badRequest("FILE_TYPE_NOT_ALLOWED");
  if (!(TYPES[kind].ext as readonly string[]).includes(ext)) throw badRequest("FILE_TYPE_MISMATCH");
  return { kind, filename };
}

/** Synthetic quarantine scanner (no external antivirus in this phase). Returns null when clean. */
export async function scanBytes(kind: Kind, bytes: Uint8Array): Promise<string | null> {
  const text = Buffer.from(bytes).toString("latin1");
  if (text.includes(EICAR)) return "EICAR";
  if (kind === "pdf") {
    if (ACTIVE_PDF.test(text)) return "PDF_ACTIVE_CONTENT";
    if (!text.slice(-1024).includes("%%EOF")) return "PDF_DAMAGED";
    return null;
  }
  try {
    const meta = await sharp(Buffer.from(bytes), { limitInputPixels: 40_000_000, failOn: "error" }).stats();
    return meta ? null : "IMAGE_DAMAGED";
  } catch { return "IMAGE_DAMAGED"; }
}

async function loadFor(actor: Actor, id: string, resource: "read" | "update") {
  // A role with no lead access learns nothing, not even whether the file exists.
  if (!actor.active || !grantFor(actor.role, "leads", resource)) throw forbidden();
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw badRequest("NOT_FOUND");
  const row = await db.attachment.findUnique({ where: { id } });
  if (!row || row.entity !== "lead") throw badRequest("NOT_FOUND");
  const lead = await authorizeLead(actor, row.entityId, resource);
  return { row, lead };
}

/** Upload: stored in quarantine first, then scanned. Only a clean file can ever be downloaded. */
export async function uploadLeadFile(actor: Actor, leadId: string, file: { name: string; bytes: Uint8Array }) {
  const lead = await authorizeLead(actor, leadId, "update");
  if (lead.status === "MERGED") throw conflict("ALREADY_MERGED");
  const { kind, filename } = validateFile(file.name, file.bytes);
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const created = await db.$transaction(async (tx) => {
    const a = await tx.attachment.create({ data: {
      entity: "lead", entityId: leadId, storageKey: "db", mime: TYPES[kind].mime, size: file.bytes.length, sha256,
      filename, bytes: new Uint8Array(file.bytes), status: "QUARANTINE", uploadedBy: actor.id,
    } });
    await audit(tx, { actorId: actor.id, entity: "attachments", entityId: a.id, action: "upload", after: { leadId, filename, size: a.size, mime: a.mime, sha256 } });
    return a;
  });
  return scanAttachment(created.id);
}

/** Moves a quarantined file to CLEAN or REJECTED. A rejected file's bytes are wiped. */
export async function scanAttachment(id: string) {
  const row = await db.attachment.findUniqueOrThrow({ where: { id } });
  if (row.status !== "QUARANTINE" || !row.bytes) return { id, status: row.status, note: row.scanNote };
  const kind = (Object.keys(TYPES) as Kind[]).find((k) => TYPES[k].mime === row.mime)!;
  const note = await scanBytes(kind, row.bytes);
  const status = note ? "REJECTED" : "CLEAN";
  await db.$transaction(async (tx) => {
    const done = await tx.attachment.updateMany({ where: { id, status: "QUARANTINE" }, data: { status, scanNote: note, scannedAt: new Date(), ...(note ? { bytes: null } : {}) } });
    if (done.count) await audit(tx, { actorId: null, entity: "attachments", entityId: id, action: "scan", after: { status, note } });
  });
  return { id, status, note };
}

export async function listLeadFiles(actor: Actor, leadId: string) {
  await authorizeLead(actor, leadId, "read");
  const rows = await db.attachment.findMany({
    where: { entity: "lead", entityId: leadId },
    orderBy: { createdAt: "desc" },
    select: { id: true, filename: true, mime: true, size: true, status: true, scanNote: true, createdAt: true, uploadedBy: true,
      unlinkedAt: true, unlinkedBy: true, deletedAt: true, deletedBy: true, deleteReason: true },
  });
  const ids = [...new Set(rows.flatMap((r) => [r.uploadedBy, r.unlinkedBy, r.deletedBy]).filter((x): x is string => !!x))];
  const names = new Map((await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const who = (x: string | null) => (x ? names.get(x) ?? "—" : null);
  return rows.map((r) => ({ ...r, uploadedByName: who(r.uploadedBy), unlinkedByName: who(r.unlinkedBy), deletedByName: who(r.deletedBy) }));
}

/** Download: clean, linked, not deleted, and the actor may read the lead. */
export async function readLeadFile(actor: Actor, id: string) {
  const { row } = await loadFor(actor, id, "read");
  if (row.status !== "CLEAN" || row.deletedAt || row.unlinkedAt || !row.bytes) throw badRequest("FILE_NOT_AVAILABLE");
  return { bytes: row.bytes, mime: row.mime, filename: row.filename };
}

/** Unlink keeps the row and its history; relink brings it back. Both need update on the lead. */
export async function unlinkLeadFile(actor: Actor, id: string) {
  const { row } = await loadFor(actor, id, "update");
  if (row.deletedAt) throw conflict("FILE_DELETED");
  if (row.unlinkedAt) throw conflict("ALREADY_UNLINKED");
  await db.$transaction(async (tx) => {
    const done = await tx.attachment.updateMany({ where: { id, unlinkedAt: null, deletedAt: null }, data: { unlinkedAt: new Date(), unlinkedBy: actor.id } });
    if (!done.count) throw conflict("ALREADY_UNLINKED");
    await audit(tx, { actorId: actor.id, entity: "attachments", entityId: id, action: "unlink", after: { leadId: row.entityId, filename: row.filename } });
  });
}
export async function relinkLeadFile(actor: Actor, id: string) {
  const { row, lead } = await loadFor(actor, id, "update");
  if (row.deletedAt) throw conflict("FILE_DELETED");
  if (!row.unlinkedAt) throw conflict("NOT_UNLINKED");
  if (lead.status === "MERGED") throw conflict("ALREADY_MERGED");
  await db.$transaction(async (tx) => {
    const done = await tx.attachment.updateMany({ where: { id, unlinkedAt: { not: null }, deletedAt: null }, data: { unlinkedAt: null, unlinkedBy: null } });
    if (!done.count) throw conflict("NOT_UNLINKED");
    await audit(tx, { actorId: actor.id, entity: "attachments", entityId: id, action: "relink", before: { unlinkedAt: row.unlinkedAt, unlinkedBy: row.unlinkedBy }, after: { leadId: row.entityId } });
  });
}

/** Recorded deletion: manager only (default, ממתין להחלטה), reason required, bytes wiped, row and audit kept. */
export async function deleteLeadFile(actor: Actor, id: string, reason: string) {
  if (!grantFor(actor.role, "leads", "merge")) throw forbidden();
  const { row } = await loadFor(actor, id, "read");
  const why = reason.trim();
  if (why.length < 3) throw badRequest("REASON_REQUIRED");
  if (row.deletedAt) throw conflict("FILE_DELETED");
  await db.$transaction(async (tx) => {
    const done = await tx.attachment.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date(), deletedBy: actor.id, deleteReason: why.slice(0, 500), bytes: null } });
    if (!done.count) throw conflict("FILE_DELETED");
    await audit(tx, { actorId: actor.id, entity: "attachments", entityId: id, action: "delete", after: { leadId: row.entityId, filename: row.filename, sha256: row.sha256, reason: why } });
  });
}
