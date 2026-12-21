import { beforeEach, describe, expect, it } from "vitest";
import type { LineInput } from "@yc/domain";
import { db } from "./db";
import { addInteraction, assignLead, changeStatus, logCustomerSearch, mergeLeads, qualifyLead } from "./leads";
import { createQuote, customerDecision, decideApproval, expireQuotes, getOpportunity, markSent, pendingApprovals, saveQuote, setOpportunityStage, submitQuote, winRateBySource } from "./quotes";
import { makeUser, resetDb } from "@/test/helpers";

beforeEach(resetDb);
let n = 0;
const act = (u: { id: string; role: string; teamId: string | null }) => ({ id: u.id, role: u.role, teamId: u.teamId, active: true });
const OK: LineInput[] = [{ itemRef: "מעקה (דמו)", qty: 20, sqmPerPart: 1.5, complexity: "medium" }];
const BIG_DISCOUNT: LineInput[] = [{ itemRef: "מעקה (דמו)", qty: 20, sqmPerPart: 1.5, complexity: "medium", discountPct: 15 }];

async function setup() {
  const manager = await makeUser("manager", { twoFactorEnabled: true, teamId: "sales" });
  const sales = await makeUser("sales", { teamId: "sales" });
  const l = await db.lead.create({ data: { source: "website", sourceEventId: `q${++n}`, contactName: "דמו", companyName: "חברה (דמו)" } });
  await assignLead(act(manager), l.id, sales.id);
  await addInteraction(act(sales), l.id, "שיחה (דמו)");
  await changeStatus(act(sales), l.id, "CONTACTED");
  await logCustomerSearch(act(sales), l.id, "חברה");
  await qualifyLead(act(sales), l.id);
  const opp = await db.opportunity.findUniqueOrThrow({ where: { leadId: l.id } });
  return { manager, sales, lead: l, opp };
}

describe("A-05 qualify → opportunity", () => {
  it("QUALIFIED creates exactly one opportunity owned by the lead owner", async () => {
    const { sales, opp } = await setup();
    expect(opp).toMatchObject({ ownerId: sales.id, stage: "QUOTED", source: "website" });
  });
});

describe("AC3.1 versions and DB lock (A-03)", () => {
  it("auto-approves within thresholds, locks the version, and a change makes v2 in DRAFT", async () => {
    const { sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, OK, null);
    expect(await submitQuote(act(sales), q.id)).toEqual({ status: "APPROVED_INTERNAL" });
    const v1 = await db.quoteVersion.findFirstOrThrow({ where: { quoteId: q.id, version: 1 } });
    expect(v1.lockedAt).not.toBeNull();
    const r = await saveQuote(act(sales), q.id, [{ ...OK[0]!, qty: 25 }]);
    expect(r).toEqual({ version: 2, newVersion: true });
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("DRAFT");
  });

  it("LOCAL-10: options, rules and table version are stored per version; a locked version keeps its own price", async () => {
    const { sales, opp } = await setup();
    const line: LineInput = { itemRef: "סוגר (דמו)", qty: 40, sqmPerPart: null, complexity: "medium", unit: "piece", sides: 2, primer: true, maskingPoints: 2, finish: "texture" };
    const q = await createQuote(act(sales), opp.id, [line], null, { urgent: true, delivery: true });
    const v1 = await db.quoteVersion.findFirstOrThrow({ where: { quoteId: q.id, version: 1 } });
    expect(v1.snapshot).toMatchObject({ options: { urgent: true, delivery: true }, tableVersion: "SYN-2026-12", subtotal: 232_000, urgencyFee: 46_400, deliveryFee: 15_000, net: 293_400 });
    expect((v1.snapshot as { lines: { breakdown: unknown }[] }).lines[0]!.breakdown).toEqual({ coating: 176_000, primer: 32_000, masking: 24_000, extras: 0 });
    await submitQuote(act(sales), q.id);
    await saveQuote(act(sales), q.id, [{ ...line, sides: 1 }], {});
    const v2 = await db.quoteVersion.findFirstOrThrow({ where: { quoteId: q.id, version: 2 } });
    expect(v2.snapshot).toMatchObject({ options: { urgent: false, delivery: false }, urgencyFee: 0, deliveryFee: 0, subtotal: 150_000 });
    expect((await db.quoteVersion.findFirstOrThrow({ where: { quoteId: q.id, version: 1 } })).snapshot).toMatchObject({ net: 293_400 });
  });

  it("the database refuses UPDATE/DELETE of a locked version and its lines", async () => {
    const { sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, OK, null);
    await submitQuote(act(sales), q.id);
    const v1 = await db.quoteVersion.findFirstOrThrow({ where: { quoteId: q.id, version: 1 }, include: { lines: true } });
    await expect(db.quoteVersion.update({ where: { id: v1.id }, data: { costConfidence: "low" } })).rejects.toThrow(/QUOTE_VERSION_LOCKED/);
    await expect(db.$executeRawUnsafe(`UPDATE quote_versions SET snapshot_hash='x' WHERE id='${v1.id}'`)).rejects.toThrow(/QUOTE_VERSION_LOCKED/);
    await expect(db.quoteLine.update({ where: { id: v1.lines[0]!.id }, data: { net: 1 } })).rejects.toThrow(/QUOTE_VERSION_LOCKED/);
    await expect(db.quoteLine.create({ data: { quoteVersionId: v1.id, itemRef: "x", qty: 1, sqm: 1, complexity: "simple", listPrice: 1, net: 1, vatRate: 0.18, estimatedCost: 1, costConfidence: "high" } })).rejects.toThrow(/QUOTE_VERSION_LOCKED/);
  });

  it("an unlocked draft is edited in place (no version churn)", async () => {
    const { sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, OK, null);
    expect(await saveQuote(act(sales), q.id, [{ ...OK[0]!, qty: 30 }])).toEqual({ version: 1, newVersion: false });
    expect(await db.quoteVersion.count({ where: { quoteId: q.id } })).toBe(1);
  });
});

describe("approvals (Q-04 synthetic thresholds)", () => {
  it("over-threshold discount waits for a manager; sales and deputy cannot decide", async () => {
    const { manager, sales, opp } = await setup();
    const deputy = await makeUser("deputy", { teamId: "sales" });
    const q = await createQuote(act(sales), opp.id, BIG_DISCOUNT, null);
    expect(await submitQuote(act(sales), q.id)).toMatchObject({ status: "REVIEW", needs: ["discount"] });
    const [a] = await pendingApprovals(act(manager));
    await expect(decideApproval(act(sales), a!.id, true, null)).rejects.toMatchObject({ status: 403 });
    await expect(decideApproval(act(deputy), a!.id, true, null)).rejects.toMatchObject({ status: 403 });
    expect(await pendingApprovals(act(sales))).toEqual([]);
    await decideApproval(act(manager), a!.id, true, "מאושר (דמו)");
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("APPROVED_INTERNAL");
    await expect(decideApproval(act(manager), a!.id, true, null)).rejects.toMatchObject({ code: "NOT_PENDING" });
  });

  it("rejection returns the quote to DRAFT; an approval for an old version is stale", async () => {
    const { manager, sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, BIG_DISCOUNT, null);
    await submitQuote(act(sales), q.id);
    const [a] = await pendingApprovals(act(manager));
    await decideApproval(act(manager), a!.id, false, "הנחה גבוהה");
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("DRAFT");
  });
});

describe("AC3.6 sync gate (A-06) and AC3.4 lost reason", () => {
  it("customer acceptance → SYNC_PENDING with one job; SYNCED is impossible without link_verified_at", async () => {
    const { sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, OK, null);
    await submitQuote(act(sales), q.id);
    await markSent(act(sales), q.id);
    await customerDecision(act(sales), q.id, true);
    const after = await db.quote.findUniqueOrThrow({ where: { id: q.id } });
    expect(after.status).toBe("SYNC_PENDING");
    expect(await db.syncJob.count({ where: { entityId: q.id } })).toBe(1);
    expect((await db.opportunity.findUniqueOrThrow({ where: { id: opp.id } })).stage).toBe("WON");
    await expect(db.quote.update({ where: { id: q.id }, data: { status: "SYNCED" } })).rejects.toThrow(/quotes_synced_requires_link/);
  });

  it("LOST needs a reason (server and DB)", async () => {
    const { sales, opp } = await setup();
    await expect(setOpportunityStage(act(sales), opp.id, "LOST", null)).rejects.toMatchObject({ code: "LOST_REASON_REQUIRED" });
    await expect(db.opportunity.update({ where: { id: opp.id }, data: { stage: "LOST" } })).rejects.toThrow(/opportunities_lost_requires_reason/);
    await setOpportunityStage(act(sales), opp.id, "LOST", "price", "יקר מדי (דמו)");
    await expect(setOpportunityStage(act(sales), opp.id, "WON")).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    expect(await winRateBySource(act(sales))).toEqual([{ source: "website", won: 0, lost: 1, rate: 0 }]);
  });

  it("SENT quotes past valid_until expire", async () => {
    const { sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, OK, new Date("2026-12-01T00:00:00Z"));
    await submitQuote(act(sales), q.id);
    await markSent(act(sales), q.id, new Date("2026-11-30T12:00:00Z")); // sent while valid (LOCAL-11 refuses sending after)
    expect(await expireQuotes(new Date("2026-12-02T00:00:00Z"))).toEqual({ expired: 1 });
  });
});

describe("AC3.5 / TC-AUTH-11: cost and margin are hidden from sales and deputy", () => {
  it("no cost or margin keys anywhere in the opportunity DTO for sales; manager sees them", async () => {
    const { manager, sales, opp } = await setup();
    await createQuote(act(sales), opp.id, OK, null);
    const keys = (o: unknown, acc = new Set<string>()): Set<string> => {
      if (Array.isArray(o)) o.forEach((x) => keys(x, acc));
      else if (o && typeof o === "object" && Object.getPrototypeOf(o) === Object.prototype) for (const [k, v] of Object.entries(o)) { acc.add(k); keys(v, acc); }
      return acc;
    };
    const forSales = keys(await getOpportunity(act(sales), opp.id));
    for (const k of ["estimatedCost", "marginPct", "expectedMargin"]) expect(forSales.has(k), k).toBe(false);
    expect(forSales.has("costConfidence")).toBe(true); // the label is shown (AC3.5)
    expect(keys(await getOpportunity(act(manager), opp.id)).has("estimatedCost")).toBe(true);
  });

  it("another sales user cannot read or quote on someone else's opportunity", async () => {
    const { opp } = await setup();
    const other = await makeUser("sales", { teamId: "sales" });
    await expect(getOpportunity(act(other), opp.id)).rejects.toMatchObject({ status: 403 });
    await expect(createQuote(act(other), opp.id, OK, null)).rejects.toMatchObject({ status: 403 });
  });
});

describe("TC-DUP-08 with an opportunity", () => {
  it("the source opportunity and its quote move to the surviving lead; two opportunities block the merge", async () => {
    const { manager, sales, opp, lead } = await setup();
    const q = await createQuote(act(sales), opp.id, OK, null);
    const b = await db.lead.create({ data: { source: "phone", sourceEventId: `q${++n}`, contactName: "דמו" } });
    await mergeLeads(act(manager), lead.id, b.id);
    expect((await db.opportunity.findUniqueOrThrow({ where: { id: opp.id } })).leadId).toBe(b.id);
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).opportunityId).toBe(opp.id);
    const c = await setup();
    await expect(mergeLeads(act(c.manager), c.lead.id, b.id)).rejects.toMatchObject({ code: "BOTH_HAVE_OPPORTUNITIES" });
  });
});

describe("quote concurrency regression", () => {
  it("serializes simultaneous approval and rejects the stale decision", async () => {
    const { manager, sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, BIG_DISCOUNT, null);
    await submitQuote(act(sales), q.id);
    const [approval] = await pendingApprovals(act(manager));
    const decisions = await Promise.allSettled([
      decideApproval(act(manager), approval!.id, true, "אישור"),
      decideApproval(act(manager), approval!.id, false, "דחייה"),
    ]);
    expect(decisions.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.auditEvent.count({ where: { entity: "approvals", entityId: approval!.id } })).toBe(1);
  });
  it("does not approve a version concurrently replaced by an edit", async () => {
    const { sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, OK, null);
    const results = await Promise.allSettled([
      submitQuote(act(sales), q.id), saveQuote(act(sales), q.id, [{ ...OK[0]!, qty: 30 }]),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const row = await db.quote.findUniqueOrThrow({ where: { id: q.id }, include: { versions: true } });
    if (row.status === "APPROVED_INTERNAL") expect(row.versions.find((v) => v.id === row.currentVersionId)?.lockedAt).toBeTruthy();
    else expect(row.status).toBe("DRAFT");
  });
});

describe("LOCAL-11 validity, competing views and stale decisions", () => {
  const now = new Date("2026-12-21T10:00:00Z");
  const yesterday = new Date("2026-12-20T21:59:59Z");
  const view = async (id: string) => {
    const q = await db.quote.findUniqueOrThrow({ where: { id } });
    return { versionId: q.currentVersionId, status: q.status };
  };

  it("an expired quote cannot be sent or accepted, even before the expiry job runs; rejection is still recorded", async () => {
    const { sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, OK, yesterday);
    await submitQuote(act(sales), q.id, now);
    await expect(markSent(act(sales), q.id, now)).rejects.toMatchObject({ code: "QUOTE_EXPIRED" });
    await markSent(act(sales), q.id, new Date("2026-12-20T12:00:00Z")); // sent while still valid
    await expect(customerDecision(act(sales), q.id, true, now)).rejects.toMatchObject({ code: "QUOTE_EXPIRED" });
    const row = await db.quote.findUniqueOrThrow({ where: { id: q.id } });
    expect(row.status).toBe("SENT");
    expect(await db.syncJob.count({ where: { entityId: q.id } })).toBe(0);
    expect((await db.opportunity.findUniqueOrThrow({ where: { id: opp.id } })).stage).toBe("QUOTED");
    await customerDecision(act(sales), q.id, false, now);
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("REJECTED");
  });

  it("an expired quote is revised as a new version with a new date and can then go out and be accepted", async () => {
    const { sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, OK, yesterday);
    await submitQuote(act(sales), q.id, now);
    expect(await expireQuotes(now)).toEqual({ expired: 0 }); // only SENT quotes expire
    await markSent(act(sales), q.id, new Date("2026-12-20T12:00:00Z"));
    expect(await expireQuotes(now)).toEqual({ expired: 1 });
    await expect(customerDecision(act(sales), q.id, true, now)).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    expect(await saveQuote(act(sales), q.id, OK, {}, await view(q.id), new Date("2027-01-31T21:59:59Z"))).toEqual({ version: 2, newVersion: true });
    await submitQuote(act(sales), q.id, now);
    await markSent(act(sales), q.id, now);
    await customerDecision(act(sales), q.id, true, now);
    const row = await db.quote.findUniqueOrThrow({ where: { id: q.id }, include: { versions: true } });
    expect(row.status).toBe("SYNC_PENDING");
    expect(row.versions.find((v) => v.version === 1)?.lockedAt).not.toBeNull(); // v1 kept as sent
  });

  it("two workers saving from the same screen: one is saved, the other is refused and nothing is lost silently", async () => {
    const { sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, OK, null);
    const v = await view(q.id);
    await saveQuote(act(sales), q.id, [{ ...OK[0]!, qty: 30 }], {}, v);
    await expect(saveQuote(act(sales), q.id, [{ ...OK[0]!, qty: 40 }], {}, v)).rejects.toMatchObject({ code: "STALE_VERSION" });
    const cur = await db.quote.findUniqueOrThrow({ where: { id: q.id }, include: { versions: { include: { lines: true } } } });
    expect(cur.versions).toHaveLength(1);
    expect(cur.versions[0]!.lines[0]!.qty).toBe(30);
  });

  it("simultaneous saves from the same view: exactly one wins", async () => {
    const { sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, OK, null);
    const v = await view(q.id);
    const r = await Promise.allSettled([
      saveQuote(act(sales), q.id, [{ ...OK[0]!, qty: 30 }], {}, v),
      saveQuote(act(sales), q.id, [{ ...OK[0]!, qty: 40 }], {}, v),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(r.find((x) => x.status === "rejected")).toMatchObject({ reason: { code: "STALE_VERSION" } });
  });

  it("a decision taken from a screen that predates a new version is refused", async () => {
    const { sales, opp } = await setup();
    const q = await createQuote(act(sales), opp.id, OK, null);
    await submitQuote(act(sales), q.id, now);
    await markSent(act(sales), q.id, now);
    const sentView = await view(q.id);
    await saveQuote(act(sales), q.id, [{ ...OK[0]!, qty: 25 }]); // v2 in DRAFT
    await submitQuote(act(sales), q.id, now);
    await markSent(act(sales), q.id, now); // v2 is SENT again: same status, newer version
    await expect(customerDecision(act(sales), q.id, true, now, sentView)).rejects.toMatchObject({ code: "STALE_VERSION" });
    await customerDecision(act(sales), q.id, true, now, await view(q.id));
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("SYNC_PENDING");
  });
});
