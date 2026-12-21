import { beforeEach, describe, expect, it } from "vitest";
import type { LineInput } from "@yc/domain";
import { buildMockData, createMockAdapter } from "@yc/integration/mock";
import { runSync } from "@yc/integration/sync";
import { db } from "./db";
import { addInteraction, assignLead, changeStatus, linkCustomer, logCustomerSearch, qualifyLead } from "./leads";
import { createQuote, customerDecision, markSent, saveQuote, setExternalDocument, submitQuote } from "./quotes";
import { integrationOverview, requestRetry, requestSync, runIntegrationTick } from "./integration";
import { makeUser, resetDb } from "@/test/helpers";

beforeEach(resetDb);
const asOf = new Date("2026-12-20T10:00:00Z");
const act = (u: { id: string; role: string; teamId: string | null }) => ({ id: u.id, role: u.role, teamId: u.teamId, active: true });
const sync = (opts: Parameters<typeof createMockAdapter>[0] = {}, now = asOf) => runSync(db, createMockAdapter({ asOf, ...opts }), { trigger: "manual", now });

describe("AC4.1 read mirror", () => {
  it("mirrors every valid record with zero deviation", async () => {
    const r = await sync();
    const m = buildMockData({ asOf });
    expect(r.status).toBe("partial"); // the two seeded bad records
    expect(await db.customer.count()).toBe(m.customers.length);
    expect(await db.item.count()).toBe(m.items.length);
    expect(await db.order.count()).toBe(m.orders.length - 1);
    expect(await db.workOrder.count()).toBe(m.workOrders.length - 1);
    expect(await db.shipment.count()).toBe(m.shipments.length);
    expect(await db.invoice.count()).toBe(m.invoices.length);
    for (const o of m.orders.filter((x) => x.orderId !== "SO26BAD1")) {
      const row = await db.order.findUniqueOrThrow({ where: { priorityOrderId: o.orderId }, include: { customer: true, lines: { orderBy: { lineNo: "asc" } } } });
      expect({ cust: row.customer?.priorityCustomerId, total: row.total, status: row.status, due: row.dueAt?.toISOString() ?? null })
        .toEqual({ cust: o.custId, total: o.total, status: o.status, due: o.dueAt });
      expect(row.lines.map((l) => [l.lineNo, l.qty, l.shippedQty, l.invoicedQty, l.ral])).toEqual(o.lines.map((l) => [l.lineNo, l.qty, l.shippedQty, l.invoicedQty, l.ral]));
    }
  });
});

describe("AC4.2 idempotent by hash", () => {
  it("a second run with the same source writes nothing", async () => {
    await sync();
    const before = await db.order.findMany({ select: { id: true, lastSyncedAt: true, payloadHash: true }, orderBy: { id: "asc" } });
    const r = await sync({}, new Date(asOf.getTime() + 60_000));
    for (const [k, s] of Object.entries(r.stats)) if (k !== "quote_links") expect({ k, created: s.created, updated: s.updated }).toEqual({ k, created: 0, updated: 0 });
    expect(await db.order.findMany({ select: { id: true, lastSyncedAt: true, payloadHash: true }, orderBy: { id: "asc" } })).toEqual(before);
    expect(await db.quoteVersion.count()).toBe(buildMockData({ asOf }).quotes.length);
  });

  it("a change in Priority updates exactly the changed records", async () => {
    await sync();
    const r = await sync({ revision: 1 });
    expect(r.stats.orders.updated).toBe(1);
    expect(r.stats.quotes.updated).toBe(1);
    expect(r.stats.customers.updated + r.stats.work_orders.updated + r.stats.shipments.updated).toBe(0);
  });
});

describe("AC4.3 UAT 6: produced, good, shipped, invoiced and balance ≥ 0", () => {
  it("holds for every mirrored order line", async () => {
    await sync();
    const orders = await db.order.findMany({ include: { lines: { orderBy: { lineNo: "asc" } }, workOrders: true } });
    for (const o of orders) {
      for (const l of o.lines) {
        expect(l.qty - l.shippedQty).toBeGreaterThanOrEqual(0);
        expect(l.invoicedQty).toBeLessThanOrEqual(l.shippedQty);
      }
      expect(o.workOrders.reduce((s, w) => s + w.goodQty, 0)).toBeGreaterThanOrEqual(o.lines.reduce((s, l) => s + l.shippedQty, 0));
    }
  });
});

describe("AC4.4 failures, limited and audited manual retry", () => {
  it("reports bad records without storing them, and caps retries", async () => {
    const manager = await makeUser("manager", { twoFactorEnabled: true });
    const sales = await makeUser("sales");
    await sync();
    const errs = await db.syncError.findMany({ where: { resolvedAt: null }, orderBy: { entity: "asc" } });
    expect(errs.map((e) => [e.entity, e.externalId])).toEqual([["orders", "SO26BAD1"], ["work_orders", "WO26BAD2"]]);
    expect(errs[0]!.message).toMatch(/סופק 9 מתוך 5/);
    expect(await db.order.findUnique({ where: { priorityOrderId: "SO26BAD1" } })).toBeNull();
    await expect(requestRetry(act(sales), errs[0]!.id)).rejects.toMatchObject({ status: 403 });
    for (let i = 1; i <= 3; i++) {
      await requestRetry(act(manager), errs[0]!.id);
      await expect(requestRetry(act(manager), errs[0]!.id)).rejects.toMatchObject({ code: "RETRY_PENDING" });
      const t = await runIntegrationTick(new Date(asOf.getTime() + i * 60_000));
      expect(t.ran).toBe(true);
      expect((await db.syncError.findUniqueOrThrow({ where: { id: errs[0]!.id } })).retryCount).toBe(i);
    }
    await expect(requestRetry(act(manager), errs[0]!.id)).rejects.toMatchObject({ code: "RETRY_LIMIT" });
    expect(await db.auditEvent.count({ where: { entity: "integration", action: "retry_requested" } })).toBe(3);
    expect(await db.syncError.count({ where: { resolvedAt: null } })).toBe(2); // still one row per record
    const ov = await integrationOverview(act(manager), new Date(asOf.getTime() + 5 * 60_000));
    expect(ov.errors).toHaveLength(2);
    await expect(integrationOverview(act(sales))).rejects.toMatchObject({ status: 403 });
  });

  it("a fixed record resolves its open error", async () => {
    await sync();
    await sync({ faults: "fixed" });
    expect(await db.syncError.count({ where: { resolvedAt: null } })).toBe(0);
    expect(await db.order.findUnique({ where: { priorityOrderId: "SO26BAD1" } })).not.toBeNull();
  });

  it("the tick runs on schedule or on request only", async () => {
    const manager = await makeUser("manager", { twoFactorEnabled: true });
    expect((await runIntegrationTick(asOf)).ran).toBe(true);
    expect((await runIntegrationTick(new Date(asOf.getTime() + 5 * 60_000))).ran).toBe(false);
    await requestSync(act(manager));
    expect((await runIntegrationTick(new Date(asOf.getTime() + 6 * 60_000))).ran).toBe(true);
    expect((await runIntegrationTick(new Date(asOf.getTime() + 16 * 60_000 + 6 * 60_000))).ran).toBe(true);
  });
});

describe("AC4.6 Priority quotes are read-only, versioned, never duplicated", () => {
  it("imports, versions on change, and links orders", async () => {
    const manager = await makeUser("manager", { twoFactorEnabled: true });
    await sync();
    const m = buildMockData({ asOf });
    expect(await db.quote.count({ where: { origin: "priority" } })).toBe(m.quotes.length);
    const q = await db.quote.findUniqueOrThrow({ where: { priorityQuoteId: "PQ26901" } });
    expect(q).toMatchObject({ origin: "priority", status: "SYNCED", opportunityId: null });
    expect(q.linkVerifiedAt).not.toBeNull();
    await expect(saveQuote(act(manager), q.id, [{ itemRef: "x", qty: 1, sqmPerPart: 1, complexity: "simple" }])).rejects.toMatchObject({ code: "READ_ONLY_PRIORITY_QUOTE" });
    await sync({ revision: 1 });
    await sync({ revision: 1 });
    const vs = await db.quoteVersion.findMany({ where: { quoteId: q.id }, orderBy: { version: "asc" } });
    expect(vs.map((v) => [v.version, v.source, (v.snapshot as { net: number }).net, !!v.lockedAt])).toEqual([[1, "priority", 118_000, true], [2, "priority", 124_000, true]]);
    expect(await db.quote.count({ where: { priorityQuoteId: "PQ26901" } })).toBe(1);
    const linked = await db.order.findUniqueOrThrow({ where: { priorityOrderId: "SO261000" }, include: { quote: true } });
    expect(linked.quote).toMatchObject({ priorityQuoteId: "PQ26500", status: "ORDER_LINKED" });
  });
});

describe("AC4.7 link verification", () => {
  const LINES: LineInput[] = [{ itemRef: "קורות (דמו)", qty: 1, sqmPerPart: 30, complexity: "medium", extras: 57_000 }]; // net 252,000 = PQ26900

  async function acceptedQuote(lines: LineInput[], custId: string) {
    const manager = await makeUser("manager", { twoFactorEnabled: true, teamId: "sales" });
    const sales = await makeUser("sales", { teamId: "sales" });
    const customer = await db.customer.findUniqueOrThrow({ where: { priorityCustomerId: custId } });
    const l = await db.lead.create({ data: { source: "email", sourceEventId: `L-${custId}-${Math.random()}`, contactName: "דמו", companyName: customer.legalName } });
    await assignLead(act(manager), l.id, sales.id);
    await addInteraction(act(sales), l.id, "שיחה (דמו)");
    await changeStatus(act(sales), l.id, "CONTACTED");
    await logCustomerSearch(act(sales), l.id, "דמו");
    await linkCustomer(act(manager), l.id, customer.id);
    await qualifyLead(act(sales), l.id);
    const opp = await db.opportunity.findUniqueOrThrow({ where: { leadId: l.id } });
    const q = await createQuote(act(sales), opp.id, lines, null);
    await submitQuote(act(sales), q.id);
    await markSent(act(sales), q.id);
    await customerDecision(act(sales), q.id, true);
    return { sales, q };
  }

  it("SYNC_PENDING → SYNCED only after a matching read, and the import does not duplicate it", async () => {
    await sync(); // PQ26900 is imported on its own first: the claim must still work
    const imported = await db.quote.findUniqueOrThrow({ where: { priorityQuoteId: "PQ26900" } });
    const { sales, q } = await acceptedQuote(LINES, "C1001");
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("SYNC_PENDING");
    await setExternalDocument(act(sales), q.id, "pq26900");
    const pending = await db.quote.findUniqueOrThrow({ where: { id: q.id } });
    expect(pending).toMatchObject({ status: "SYNC_PENDING", externalDocumentId: "PQ26900", linkVerifiedAt: null });
    await sync({}, new Date(asOf.getTime() + 60_000));
    const done = await db.quote.findUniqueOrThrow({ where: { id: q.id } });
    expect(done).toMatchObject({ status: "SYNCED", priorityQuoteId: "PQ26900", origin: "internal" });
    expect(done.linkVerifiedAt).not.toBeNull();
    expect(await db.quote.count({ where: { priorityQuoteId: "PQ26900" } })).toBe(1);
    expect(await db.quote.findUniqueOrThrow({ where: { id: imported.id } })).toMatchObject({ priorityQuoteId: null, syncState: `superseded:${q.id}` });
    await sync({}, new Date(asOf.getTime() + 120_000));
    expect(await db.quote.count({ where: { origin: "priority", priorityQuoteId: { not: null } } })).toBe(buildMockData({ asOf }).quotes.length - 1);
  });

  it("a wrong amount keeps the quote pending and reports it; the document is not imported twice", async () => {
    await sync();
    const { sales, q } = await acceptedQuote(LINES, "C1002");
    await setExternalDocument(act(sales), q.id, "PQ26901");
    await sync({}, new Date(asOf.getTime() + 60_000));
    expect(await db.quote.findUniqueOrThrow({ where: { id: q.id } })).toMatchObject({ status: "SYNC_PENDING", linkVerifiedAt: null });
    const err = await db.syncError.findFirstOrThrow({ where: { entity: "quote_links", resolvedAt: null } });
    expect(err.message).toMatch(/סכום לא תואם/);
    expect(await db.quote.count({ where: { priorityQuoteId: "PQ26901" } })).toBe(1); // the original import only
    await expect(db.quote.update({ where: { id: q.id }, data: { status: "SYNCED" } })).rejects.toThrow(/quotes_synced_requires_link/);
  });
  it("LOCAL-11: same customer and net but a different VAT amount keeps the quote pending", async () => {
    await sync();
    const { sales, q } = await acceptedQuote(LINES, "C1003");
    await setExternalDocument(act(sales), q.id, "PQ26902");
    await sync({}, new Date(asOf.getTime() + 60_000));
    expect(await db.quote.findUniqueOrThrow({ where: { id: q.id } })).toMatchObject({ status: "SYNC_PENDING", linkVerifiedAt: null, priorityQuoteId: null });
    const err = await db.syncError.findFirstOrThrow({ where: { entity: "quote_links", resolvedAt: null } });
    expect(err.message).toMatch(/מע״מ לא תואם: 45000 ב-Priority, 45360 בהצעה/);
  });
});

describe("integration worker lease", () => {
  it("prevents a second worker from running during a source read", async () => {
    const adapter = createMockAdapter({ asOf });
    let release!: () => void, entered!: () => void;
    const ready = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<void>((r) => { release = r; });
    const slow = { ...adapter, async listItems() { entered(); await gate; return adapter.listItems(); } };
    const first = runSync(db, slow, { trigger: "manual", now: asOf });
    await ready;
    try {
      await expect(runSync(db, adapter, { trigger: "manual", now: asOf })).rejects.toThrow("SYNC_BUSY");
    } finally { release(); await first; }
    expect(await db.syncRun.count()).toBe(1);
  });
});

// The configured mirror has one company. Identical identifiers from a different
// synthetic company must never be merged into it.
it("rejects a different company before writing any mirror records", async () => {
  const a = createMockAdapter({ asOf, company: "DEMO-A" });
  const b = createMockAdapter({ asOf, company: "DEMO-B" });
  expect((await a.listOrders())[0]!.orderId).toBe((await b.listOrders())[0]!.orderId);
  await expect(runSync(db, b, { trigger: "manual", now: asOf })).rejects.toThrow("DEMO-A");
  expect(await db.order.count()).toBe(0);
});

describe("LOCAL-23 recovery after a stop", () => {
  it("a run left 'running' by a stopped worker is closed as failed; failures stay queued and a rerun adds no duplicates", async () => {
    const stuck = await db.syncRun.create({ data: { trigger: "schedule", startedAt: new Date(asOf.getTime() - 3_600_000) } });
    const first = await sync();
    expect(await db.syncRun.findUniqueOrThrow({ where: { id: stuck.id } })).toMatchObject({ status: "failed", stats: { error: "Worker interrupted" } });
    const errorsAfterFirst = await db.syncError.count({ where: { resolvedAt: null } });
    expect(errorsAfterFirst).toBeGreaterThan(0); // the seeded bad records wait in the failure queue
    const counts = async () => [await db.customer.count(), await db.order.count(), await db.orderLine.count(), await db.shipment.count(), await db.invoice.count()];
    const before = await counts();
    const second = await sync();
    expect(await counts()).toEqual(before);
    expect(await db.syncError.count({ where: { resolvedAt: null } })).toBe(errorsAfterFirst);
    expect([first.status, second.status]).toEqual(["partial", "partial"]);
  });
});
