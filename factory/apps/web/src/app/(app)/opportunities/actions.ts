"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { LOST_REASONS, type LineInput, type QuoteOptions } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { HttpError } from "@/server/errors";
import { authorize } from "@/server/actor";
import { requireReauthentication } from "@/server/reauth";
import * as quotes from "@/server/quotes";

export type ActionResult = { error?: string; ok?: boolean };

const Line = z.object({
  itemRef: z.string().trim().min(1).max(120),
  qty: z.number().int().positive().max(100_000),
  sqmPerPart: z.number().positive().max(1000).nullable(),
  complexity: z.enum(["simple", "medium", "complex"]),
  ral: z.string().trim().max(20).nullable().optional(),
  extras: z.number().int().min(0).max(100_000_000).optional(),
  discountPct: z.number().min(0).max(100).optional(),
  // LOCAL-10: pricing unit, sides, primer, masking, finish, and a review flag for missing drawings / 3D surfaces.
  unit: z.enum(["sqm", "piece"]).optional(),
  sides: z.union([z.literal(1), z.literal(2)]).optional(),
  primer: z.boolean().optional(),
  maskingPoints: z.number().int().min(0).max(1000).optional(),
  finish: z.enum(["standard", "texture", "metallic"]).optional(),
  needsReview: z.boolean().optional(),
}).strict();
const Lines = z.array(Line).min(1).max(100);
const Options = z.object({ urgent: z.boolean().optional(), delivery: z.boolean().optional() }).strict();

function parseOptions(raw: unknown): QuoteOptions {
  let v: unknown = raw ?? {};
  if (typeof raw === "string") { try { v = JSON.parse(raw || "{}"); } catch { throw new HttpError(400, "INVALID_OPTIONS"); } }
  const r = Options.safeParse(v);
  if (!r.success) throw new HttpError(400, "INVALID_OPTIONS");
  return r.data;
}

function parseLines(raw: unknown): LineInput[] {
  const r = Lines.safeParse(typeof raw === "string" ? JSON.parse(raw || "[]") : raw);
  if (!r.success) throw new HttpError(400, "INVALID_LINES");
  return r.data;
}
const s = (fd: FormData, k: string) => String(fd.get(k) ?? "");
/** LOCAL-11: the version and status the form was rendered with. Missing fields are not checked (older clients). */
const view = (fd: FormData): quotes.QuoteView => ({
  ...(fd.has("viewVersionId") ? { versionId: s(fd, "viewVersionId") || null } : {}),
  ...(fd.has("viewStatus") ? { status: s(fd, "viewStatus") } : {}),
});

async function run(fn: () => Promise<unknown>, path: string): Promise<ActionResult> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof HttpError) return { error: e.code };
    if (e instanceof SyntaxError) return { error: "INVALID_LINES" };
    throw e;
  }
  revalidatePath(path);
  return { ok: true };
}

export async function previewAction(lines: unknown, options?: unknown) {
  const a = await requireActor();
  try {
    return { calc: quotes.previewQuote(a, parseLines(lines), parseOptions(options)) };
  } catch (e) {
    if (e instanceof HttpError) return { error: e.code };
    throw e;
  }
}
/** End of the chosen day, Israel time. A malformed date is refused rather than stored as "no date". */
function untilDate(raw: string): Date | null {
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new HttpError(400, "INVALID_DATE");
  const d = new Date(`${raw}T23:59:59+02:00`);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, "INVALID_DATE");
  return d;
}
export async function createQuoteAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const opp = s(fd, "opportunityId");
  return run(() => quotes.createQuote(a, opp, parseLines(s(fd, "lines")), untilDate(s(fd, "validUntil")), parseOptions(s(fd, "options"))), `/opportunities/${opp}`);
}
export async function saveQuoteAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  return run(() => quotes.saveQuote(a, s(fd, "quoteId"), parseLines(s(fd, "lines")), parseOptions(s(fd, "options")), view(fd), fd.has("validUntil") ? untilDate(s(fd, "validUntil")) : undefined), `/opportunities/${s(fd, "opportunityId")}`);
}
export async function quoteStepAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const q = s(fd, "quoteId");
  const step = s(fd, "step");
  const v = view(fd);
  const now = new Date();
  const fn = {
    submit: () => quotes.submitQuote(a, q, now, v), sent: () => quotes.markSent(a, q, now, v),
    accepted: () => quotes.customerDecision(a, q, true, now, v), rejected: () => quotes.customerDecision(a, q, false, now, v),
  }[step];
  if (!fn) return { error: "INVALID_TRANSITION" };
  return run(fn, `/opportunities/${s(fd, "opportunityId")}`);
}
export async function stageAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const id = s(fd, "opportunityId");
  const stage = s(fd, "stage");
  if (stage !== "NEGOTIATION" && stage !== "LOST") return { error: "INVALID_TRANSITION" };
  const reason = s(fd, "reason");
  if (stage === "LOST" && !LOST_REASONS.includes(reason as (typeof LOST_REASONS)[number])) return { error: "LOST_REASON_REQUIRED" };
  return run(() => quotes.setOpportunityStage(a, id, stage, reason || null, s(fd, "note").trim() || null), `/opportunities/${id}`);
}
export async function decideAction(_: ActionResult, fd: FormData) {
  const a = await requireActor();
  const decision = s(fd, "decision");
  if (decision !== "approve" && decision !== "reject") return { error: "INVALID_INPUT" };
  return run(async () => {
    authorize(a, "approvals", "decide");
    authorize(a, "quotes", "approve");
    await requireReauthentication(a, s(fd, "reauthCode"), "approval.decide");
    return quotes.decideApproval(a, s(fd, "approvalId"), decision === "approve", s(fd, "note").trim() || null);
  }, "/approvals");
}
