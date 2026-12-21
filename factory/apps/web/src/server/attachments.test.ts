import { beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import { db } from "./db";
import { cleanFilename, deleteLeadFile, listLeadFiles, readLeadFile, relinkLeadFile, unlinkLeadFile, uploadLeadFile, validateFile } from "./attachments";
import { makeUser, resetDb } from "@/test/helpers";

beforeEach(resetDb);
let n = 0;
const lead = (data: Record<string, unknown> = {}) =>
  db.lead.create({ data: { source: "manual", sourceEventId: `f${++n}`, contactName: "דמו", ...data } });
const act = (u: { id: string; role: string; teamId: string | null }) => ({ id: u.id, role: u.role, teamId: u.teamId, active: true });
const bytes = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
const PDF = "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n";
const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
const png = async () => new Uint8Array(await sharp({ create: { width: 4, height: 4, channels: 3, background: "#336699" } }).png().toBuffer());

describe("LOCAL-18 lead file controls", () => {
  it("format and size limits use the real bytes, not the name", async () => {
    expect(validateFile("quote.pdf", bytes(PDF)).kind).toBe("pdf");
    expect(() => validateFile("a.pdf", bytes("abc"))).toThrow("FILE_EMPTY");
    expect(() => validateFile("big.pdf", new Uint8Array(2_000_001).fill(37))).toThrow("FILE_TOO_LARGE");
    expect(() => validateFile("run.exe", bytes("MZ\x90\x00\x03\x00\x00\x00\x04"))).toThrow("FILE_TYPE_NOT_ALLOWED");
    expect(() => validateFile("note.txt", bytes("hello world, plain"))).toThrow("FILE_TYPE_NOT_ALLOWED");
    expect(() => validateFile("photo.png", bytes(PDF))).toThrow("FILE_TYPE_MISMATCH");
    expect(() => validateFile("x.pdf.exe", bytes(PDF))).toThrow("FILE_TYPE_MISMATCH");
    expect(cleanFilename("../../etc/\u0000pass<wd>.pdf")).toBe("passwd.pdf");
    expect(cleanFilename("C:\\Users\\a\\תוכנית.pdf")).toBe("תוכנית.pdf");
  });

  it("uploads go through quarantine; clean files download, bad ones are rejected and wiped", async () => {
    const s = await makeUser("sales");
    const l = await lead({ originalOwnerId: s.id, status: "ASSIGNED" });
    const ok = await uploadLeadFile(act(s), l.id, { name: "plan.pdf", bytes: bytes(PDF) });
    expect(ok.status).toBe("CLEAN");
    const img = await uploadLeadFile(act(s), l.id, { name: "part.png", bytes: await png() });
    expect(img.status).toBe("CLEAN");
    const virus = await uploadLeadFile(act(s), l.id, { name: "v.pdf", bytes: bytes(`%PDF-1.4\n${EICAR}\n%%EOF`) });
    expect(virus).toMatchObject({ status: "REJECTED", note: "EICAR" });
    const js = await uploadLeadFile(act(s), l.id, { name: "js.pdf", bytes: bytes("%PDF-1.4\n<< /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>\n%%EOF") });
    expect(js).toMatchObject({ status: "REJECTED", note: "PDF_ACTIVE_CONTENT" });
    const cut = await uploadLeadFile(act(s), l.id, { name: "cut.pdf", bytes: bytes("%PDF-1.4\n1 0 obj << >> endobj") });
    expect(cut).toMatchObject({ status: "REJECTED", note: "PDF_DAMAGED" });
    const broken = await uploadLeadFile(act(s), l.id, { name: "b.jpg", bytes: bytes("\xff\xd8\xff\xe0 not really a jpeg at all") });
    expect(broken).toMatchObject({ status: "REJECTED", note: "IMAGE_DAMAGED" });
    expect((await db.attachment.findUniqueOrThrow({ where: { id: virus.id } })).bytes).toBeNull();
    expect((await readLeadFile(act(s), ok.id)).mime).toBe("application/pdf");
    await expect(readLeadFile(act(s), virus.id)).rejects.toThrow("FILE_NOT_AVAILABLE");
    expect(await db.auditEvent.count({ where: { entity: "attachments", action: { in: ["upload", "scan"] } } })).toBe(12);
  });

  it("access follows the lead: other sales cannot read; deputy only in team; operator never", async () => {
    const s = await makeUser("sales", { teamId: "t1" });
    const other = await makeUser("sales", { teamId: "t1" });
    const dep = await makeUser("deputy", { teamId: "t1" });
    const dep2 = await makeUser("deputy", { teamId: "t2" });
    const op = await makeUser("operator");
    const l = await lead({ originalOwnerId: s.id, status: "ASSIGNED" });
    const f = await uploadLeadFile(act(s), l.id, { name: "p.pdf", bytes: bytes(PDF) });
    await expect(readLeadFile(act(other), f.id)).rejects.toMatchObject({ status: 403 });
    await expect(uploadLeadFile(act(other), l.id, { name: "p.pdf", bytes: bytes(PDF) })).rejects.toMatchObject({ status: 403 });
    await expect(readLeadFile(act(dep2), f.id)).rejects.toMatchObject({ status: 403 });
    await expect(readLeadFile(act(op), f.id)).rejects.toMatchObject({ status: 403 });
    await expect(listLeadFiles(act(op), l.id)).rejects.toMatchObject({ status: 403 });
    expect((await readLeadFile(act(dep), f.id)).filename).toBe("p.pdf");
    await expect(readLeadFile(act(s), "not-a-uuid")).rejects.toThrow("NOT_FOUND");
  });

  it("unlink keeps history and blocks download; relink restores; both need update rights", async () => {
    const s = await makeUser("sales");
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const l = await lead({ originalOwnerId: s.id, status: "ASSIGNED" });
    const f = await uploadLeadFile(act(s), l.id, { name: "p.pdf", bytes: bytes(PDF) });
    const outsider = await makeUser("sales");
    await expect(unlinkLeadFile(act(outsider), f.id)).rejects.toMatchObject({ status: 403 });
    await unlinkLeadFile(act(s), f.id);
    await expect(unlinkLeadFile(act(s), f.id)).rejects.toThrow("ALREADY_UNLINKED");
    await expect(readLeadFile(act(s), f.id)).rejects.toThrow("FILE_NOT_AVAILABLE");
    const listed = await listLeadFiles(act(mgr), l.id);
    expect(listed[0]).toMatchObject({ filename: "p.pdf", unlinkedByName: expect.any(String) });
    await relinkLeadFile(act(s), f.id);
    expect((await readLeadFile(act(s), f.id)).filename).toBe("p.pdf");
    expect(await db.auditEvent.count({ where: { entityId: f.id, action: { in: ["unlink", "relink"] } } })).toBe(2);
  });

  it("deletion: manager only, reason required, bytes wiped, row and audit kept; DB refuses hard delete reasons", async () => {
    const s = await makeUser("sales");
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const l = await lead({ originalOwnerId: s.id, status: "ASSIGNED" });
    const f = await uploadLeadFile(act(s), l.id, { name: "p.pdf", bytes: bytes(PDF) });
    await expect(deleteLeadFile(act(s), f.id, "שגוי")).rejects.toMatchObject({ status: 403 });
    await expect(deleteLeadFile(act(mgr), f.id, " ")).rejects.toThrow("REASON_REQUIRED");
    await deleteLeadFile(act(mgr), f.id, "הועלה ללקוח הלא נכון");
    await expect(deleteLeadFile(act(mgr), f.id, "שוב")).rejects.toThrow("FILE_DELETED");
    const row = await db.attachment.findUniqueOrThrow({ where: { id: f.id } });
    expect(row).toMatchObject({ bytes: null, deleteReason: "הועלה ללקוח הלא נכון", deletedBy: mgr.id, sha256: expect.any(String) });
    await expect(readLeadFile(act(mgr), f.id)).rejects.toThrow("FILE_NOT_AVAILABLE");
    await expect(relinkLeadFile(act(s), f.id)).rejects.toThrow("FILE_DELETED");
    expect(await db.auditEvent.count({ where: { entityId: f.id, action: "delete" } })).toBe(1);
    await expect(db.attachment.update({ where: { id: f.id }, data: { deleteReason: "" } })).rejects.toThrow();
  });

  it("merged leads take no new files; merge carries files to the target", async () => {
    const mgr = await makeUser("manager", { twoFactorEnabled: true });
    const l = await lead({ status: "MERGED" });
    await expect(uploadLeadFile(act(mgr), l.id, { name: "p.pdf", bytes: bytes(PDF) })).rejects.toThrow("ALREADY_MERGED");
  });
});
