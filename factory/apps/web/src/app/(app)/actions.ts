"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { requireActor } from "@/lib/session";
import { auth } from "@/server/auth";
import { HttpError } from "@/server/errors";
import * as leads from "@/server/leads";
import * as files from "@/server/attachments";
import { completeTask, createTask } from "@/server/tasks";
import { endMyAbsence, startAbsence } from "@/server/delegation";
import { acknowledge } from "@/server/notifications";
import { zonedTime } from "@yc/domain";

export type ActionResult = { error?: string; ok?: boolean };

async function run(fn: () => Promise<unknown>, path: string): Promise<ActionResult> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof HttpError) return { error: e.code };
    throw e;
  }
  revalidatePath(path);
  return { ok: true };
}
const s = (fd: FormData, k: string) => String(fd.get(k) ?? "");

export async function assignAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  return run(() => leads.assignLead(a, s(fd, "leadId"), s(fd, "ownerId")), "/leads");
}
export async function statusAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const to = s(fd, "to");
  const id = s(fd, "leadId");
  return run(() => (to === "QUALIFIED" ? leads.qualifyLead(a, id) : leads.changeStatus(a, id, to as "CONTACTED" | "DISQUALIFIED")), `/leads/${id}`);
}
export async function linkAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const id = s(fd, "leadId");
  return run(() => leads.linkCustomer(a, id, s(fd, "customerId")), `/leads/${id}`);
}
export async function dismissAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  return run(() => leads.dismissDuplicate(a, s(fd, "duplicateId")), `/leads/${s(fd, "leadId")}`);
}
export async function mergeAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const target = s(fd, "targetId");
  const r = await run(() => leads.mergeLeads(a, s(fd, "sourceId"), target), "/leads");
  if (r.ok) redirect(`/leads/${target}`);
  return r;
}
export async function interactionAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const id = s(fd, "leadId");
  return run(() => leads.addInteraction(a, id, s(fd, "summary"), s(fd, "channel") || "phone"), `/leads/${id}`);
}
export async function searchCustomersAction(leadId: string, query: string) {
  const a = await requireActor();
  try {
    const rows = await leads.logCustomerSearch(a, leadId, query);
    revalidatePath(`/leads/${leadId}`);
    return { rows: rows.map((c) => ({ id: c.id, legalName: c.legalName, businessId: c.businessId })) };
  } catch (e) {
    if (e instanceof HttpError) return { rows: [], error: e.code };
    throw e;
  }
}
export async function logoutAction() {
  await auth.api.signOut({ headers: await headers() });
  redirect("/login");
}

export async function createTaskAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const id = s(fd, "leadId");
  const due = s(fd, "dueAt");
  return run(() => createTask(a, id, s(fd, "title"), due ? zonedTime(due) : null), `/leads/${id}`);
}
export async function completeTaskAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const r = await run(() => completeTask(a, s(fd, "taskId"), s(fd, "outcome") || null), "/tasks");
  revalidatePath(`/leads/${s(fd, "leadId")}`);
  return r;
}
export async function startAbsenceAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const end = s(fd, "endAt");
  return run(() => startAbsence(a, s(fd, "deputyId"), end ? zonedTime(end) : null), "/absence");
}
export async function endAbsenceAction(_: ActionResult) {
  const a = await requireActor();
  return run(() => endMyAbsence(a), "/absence");
}
export async function ackAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  return run(() => acknowledge(a, s(fd, "id") || "all"), "/notifications");
}

// LOCAL-18: lead files.
export async function uploadFileAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const file = fd.get("file");
  const leadId = s(fd, "leadId");
  if (!(file instanceof File) || file.size === 0) return { error: "FILE_REQUIRED" };
  if (file.size > files.MAX_FILE_BYTES) return { error: "FILE_TOO_LARGE" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  let status = "";
  const r = await run(async () => { status = (await files.uploadLeadFile(a, leadId, { name: file.name, bytes })).status; }, `/leads/${leadId}`);
  return r.ok && status === "REJECTED" ? { error: "FILE_REJECTED" } : r;
}
export async function fileLinkAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const id = s(fd, "id");
  return run(() => (s(fd, "op") === "relink" ? files.relinkLeadFile(a, id) : files.unlinkLeadFile(a, id)), `/leads/${s(fd, "leadId")}`);
}
export async function deleteFileAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  return run(() => files.deleteLeadFile(a, s(fd, "id"), s(fd, "reason")), `/leads/${s(fd, "leadId")}`);
}
