import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "./db";
import { resetDb } from "@/test/helpers";
import { actualMargin } from "./costs";
import { getReports } from "./reports";

beforeEach(resetDb);
const manager = { id: randomUUID(), role: "manager", active: true };
const now = new Date("2026-12-20T12:00:00Z");
const day = (n: number) => new Date(now.getTime() + n * 86_400_000);
let k = 0;
async function order(o: { orderedAt: Date; dueAt?: Date | null; qty: number; shipped: number; shippedAt?: Date | null }) {
  k++;
  return db.order.create({ data: { priorityOrderId: `SO-R${k}`, status: "open", orderedAt: o.orderedAt, dueAt: o.dueAt ?? null, total: 1000,
    payloadHash: "v1", lastSyncedAt: now, lines: { create: { lineNo: 1, qty: o.qty, shippedQty: o.shipped, invoicedQty: 0 } },
    ...(o.shippedAt !== undefined ? { shipments: { create: { priorityDeliveryId: `DL-R${k}`, shippedQty: o.shipped, status: "shipped", shippedAt: o.shippedAt, payloadHash: "v1", lastSyncedAt: now } } } : {}) } });
}

describe("LOCAL-20 metrics", () => {
  it("missing data reads as null with zero coverage, never as 0", async () => {
    const r = await getReports(manager, now, 90);
    for (const m of r.metrics) { expect(m.value).toBeNull(); expect(m.counted).toBe(0); expect(m.source.length).toBeGreaterThan(3); }
    await expect(getReports(manager, now, 7)).rejects.toThrow("INVALID_INPUT");
  });

  it("delivery: lead time and on-time count only fully shipped orders, with denominator and coverage", async () => {
    await order({ orderedAt: day(-20), dueAt: day(-5), qty: 10, shipped: 10, shippedAt: day(-10) }); // on time, 10 days
    await order({ orderedAt: day(-30), dueAt: day(-25), qty: 10, shipped: 10, shippedAt: day(-10) }); // late, 20 days
    await order({ orderedAt: day(-15), dueAt: null, qty: 5, shipped: 5, shippedAt: day(-1) });        // no due date, 14 days
    await order({ orderedAt: day(-8), dueAt: day(2), qty: 10, shipped: 4, shippedAt: day(-2) });      // partial, not delivered
    await order({ orderedAt: day(-200), dueAt: day(-190), qty: 1, shipped: 1, shippedAt: day(-195) }); // outside 90 days
    const r = await getReports(manager, now, 90);
    const m = Object.fromEntries(r.metrics.map((x) => [x.key, x]));
    expect(m.leadTime).toMatchObject({ value: 14, counted: 3, eligible: 4 });
    expect(m.onTime).toMatchObject({ value: 50, numerator: 1, denominator: 2, counted: 2, eligible: 3 });
    const year = await getReports(manager, now, 365);
    expect(year.metrics.find((x) => x.key === "leadTime")).toMatchObject({ counted: 4, eligible: 5 });
  });

  it("actual margin: partial billing, missing cost and cost for an old version are named gaps; newest approved version counts", () => {
    const lines = [{ qty: 10, invoicedQty: 10 }];
    const sheet = (version: number, status: string, sourceHash = "v1", total = 700) => ({ id: `s${version}`, version, status, sourceHash, total });
    expect(actualMargin({ payloadHash: "v1", lines: [{ qty: 10, invoicedQty: 4 }], invoices: [{ total: 400 }], costSheets: [sheet(1, "APPROVED")] }))
      .toMatchObject({ margin: null, gap: "PARTIAL_BILLING", billedRevenue: 400 });
    expect(actualMargin({ payloadHash: "v1", lines, invoices: [], costSheets: [] }).gap).toBe("NOT_BILLED");
    expect(actualMargin({ payloadHash: "v1", lines, invoices: [{ total: 1000 }], costSheets: [sheet(1, "REVIEW")] }).gap).toBe("NO_APPROVED_COST");
    expect(actualMargin({ payloadHash: "v2", lines, invoices: [{ total: 1000 }], costSheets: [sheet(1, "APPROVED")] }).gap).toBe("COST_FOR_OLD_VERSION");
    const a = actualMargin({ payloadHash: "v1", lines, invoices: [{ total: 1000 }], costSheets: [sheet(1, "APPROVED", "v1", 900), sheet(2, "APPROVED", "v1", 600), sheet(3, "REVIEW", "v1", 100)] });
    expect(a).toMatchObject({ margin: 40, gap: null, pending: true });
    expect(a.approved?.version).toBe(2);
  });
});
