import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { matchLead, normalizeBusinessId, normalizeEmail, normalizePhone, type MatchIndex } from "@yc/domain";
import { Prisma } from "@yc/db";
import { audit } from "./audit";
import { db } from "./db";
import { badRequest, conflict, tooMany, unauthorized } from "./errors";
import { hitRateLimit } from "./ratelimit";
import { getSetting } from "./settings";

export const IntakeSchema = z.object({
  source: z.enum(["website", "email", "whatsapp", "phone"]),
  eventId: z.string().min(1).max(200),
  contactName: z.string().trim().min(1).max(200),
  companyName: z.string().trim().max(200).optional(),
  phone: z.string().max(40).optional(),
  email: z.string().max(254).optional(),
  businessId: z.string().max(40).optional(),
  message: z.string().max(5000).optional(),
});
export type IntakePayload = z.infer<typeof IntakeSchema>;

const MAX_SKEW_MS = 5 * 60_000;

export function sign(body: string, timestamp: string, secret = process.env.INTAKE_HMAC_SECRET ?? "") {
  return "sha256=" + createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** AC1.6: HMAC-SHA256 over `${timestamp}.${rawBody}` with a 5-minute window. */
export function verifySignature(rawBody: string, headers: Headers, now = Date.now()): void {
  const secret = process.env.INTAKE_HMAC_SECRET;
  const ts = headers.get("x-yc-timestamp");
  const sig = headers.get("x-yc-signature");
  if (!secret || !ts || !sig || !/^\d+$/.test(ts)) throw unauthorized("BAD_SIGNATURE");
  if (Math.abs(now - Number(ts) * 1000) > MAX_SKEW_MS) throw unauthorized("STALE_SIGNATURE");
  const expected = Buffer.from(sign(rawBody, ts, secret));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) throw unauthorized("BAD_SIGNATURE");
}

export async function handleIntake(rawBody: string, headers: Headers) {
  verifySignature(rawBody, headers);
  let parsed: IntakePayload;
  try {
    parsed = IntakeSchema.parse(JSON.parse(rawBody));
  } catch {
    throw badRequest("INVALID_PAYLOAD");
  }
  const limit = await getSetting("intake.rate_limit_per_minute");
  if (!(await hitRateLimit(`intake:${parsed.source}`, limit))) throw tooMany();
  return ingestLead(parsed);
}

const OPEN = { status: { notIn: ["QUALIFIED", "DISQUALIFIED", "MERGED"] } };

/** LOCAL-05: fingerprint of the payload as sent (raw values, fixed key order), before any normalisation. */
export function payloadHash(p: IntakePayload): string {
  const canonical = JSON.stringify([p.source, p.eventId, p.contactName, p.companyName ?? null, p.phone ?? null, p.email ?? null, p.businessId ?? null, p.message ?? null]);
  return createHash("sha256").update(canonical).digest("hex");
}

type StoredLead = { id: string; payloadHash: string | null; contactName: string; companyName: string | null; message: string | null; businessIdRaw: string | null; phoneNormalized: string | null; emailNormalized: string | null };

/**
 * IMP-05 / LOCAL-05 (doc 24 §3): a replayed (source, eventId) is idempotent only when it carries the same content.
 * Reusing the id with different content is rejected so a sender bug can never silently drop an enquiry.
 * Leads stored before the fingerprint existed fall back to comparing the stored fields.
 */
function replayOf(lead: StoredLead, p: IntakePayload) {
  const same = lead.payloadHash !== null
    ? lead.payloadHash === payloadHash(p)
    : lead.contactName === p.contactName && (lead.companyName ?? undefined) === p.companyName
      && (lead.message ?? undefined) === p.message && (lead.businessIdRaw ?? undefined) === (normalizeBusinessId(p.businessId).raw ?? undefined)
      && lead.phoneNormalized === normalizePhone(p.phone) && lead.emailNormalized === normalizeEmail(p.email);
  if (!same) throw conflict("EVENT_ID_REUSED");
  return { leadId: lead.id, created: false };
}

/** Creates exactly one lead per (source, eventId) and records A-01 duplicate suspicions. */
export async function ingestLead(p: IntakePayload): Promise<{ leadId: string; created: boolean }> {
  const existing = await db.lead.findUnique({ where: { source_sourceEventId: { source: p.source, sourceEventId: p.eventId } } });
  if (existing) return replayOf(existing, p);

  const bid = normalizeBusinessId(p.businessId);
  const phone = normalizePhone(p.phone);
  const email = normalizeEmail(p.email);
  const keyFilter = [
    ...(bid.valid ? [{ businessId: bid.valid }] : []),
    ...(phone ? [{ phoneNormalized: phone }] : []),
    ...(email ? [{ emailNormalized: email }] : []),
  ];
  const [customers, openLeads] = keyFilter.length
    ? await Promise.all([
        db.customer.findMany({ where: { OR: keyFilter, mergedIntoId: null } }),
        db.lead.findMany({ where: { OR: keyFilter, ...OPEN } }),
      ])
    : [[], []];
  const index: MatchIndex = {
    customers: customers.map((c) => ({ id: c.id, businessId: c.businessId, phone: c.phoneNormalized, email: c.emailNormalized })),
    openLeads: openLeads.map((l) => ({ id: l.id, businessId: l.businessId, phone: l.phoneNormalized, email: l.emailNormalized })),
  };
  const m = matchLead({ businessId: bid.valid, phone, email }, index);

  try {
    return await db.$transaction(async (tx) => {
      const lead = await tx.lead.create({
        data: {
          source: p.source, sourceEventId: p.eventId, payloadHash: payloadHash(p), contactName: p.contactName, companyName: p.companyName,
          message: p.message, businessId: bid.valid, businessIdRaw: bid.raw, phoneNormalized: phone,
          emailNormalized: email, customerMatch: m.customerMatch, needsLinkReview: m.needsLinkReview,
          status: "NEW",
        },
      });
      const dupRows = [
        ...(m.candidateCustomerId ? [{ leadId: lead.id, candidateCustomerId: m.candidateCustomerId, matchRule: "business_id" }] : []),
        ...m.duplicates.map((d) => ({
          leadId: lead.id,
          matchRule: d.rule,
          candidateLeadId: "leadId" in d ? d.leadId : null,
          candidateCustomerId: "customerId" in d ? d.customerId : null,
        })),
      ];
      if (dupRows.length) await tx.leadDuplicate.createMany({ data: dupRows });
      await audit(tx, { actorId: null, entity: "leads", entityId: lead.id, action: "intake", after: { source: p.source, customerMatch: m.customerMatch, duplicates: dupRows.length } });
      return { leadId: lead.id, created: true };
    });
  } catch (e) {
    // TC-DUP-11: a concurrent identical event lost the race on UNIQUE(source, source_event_id).
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const lead = await db.lead.findUniqueOrThrow({ where: { source_sourceEventId: { source: p.source, sourceEventId: p.eventId } } });
      return replayOf(lead, p);
    }
    throw e;
  }
}
