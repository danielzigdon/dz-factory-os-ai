import { describe, expect, it } from "vitest";
import { buildMockData, createMockAdapter } from "./mock";
import { payloadHash } from "./sync";

const asOf = new Date("2026-12-20T10:00:00Z");

describe("mock Priority data", () => {
  it("is deterministic for the same options (AC4.2 precondition)", () => {
    expect(payloadHash(buildMockData({ asOf }))).toBe(payloadHash(buildMockData({ asOf })));
    expect(payloadHash(buildMockData({ asOf, revision: 1 }))).not.toBe(payloadHash(buildMockData({ asOf })));
  });

  it("UAT 6 invariants hold for every valid order: produced ≥ good ≥ shipped ≥ invoiced, balance ≥ 0", () => {
    const m = buildMockData({ asOf, faults: false });
    for (const o of m.orders) {
      const wos = m.workOrders.filter((w) => w.orderId === o.orderId);
      expect(wos.length).toBe(o.lines.length);
      o.lines.forEach((l, i) => {
        const w = wos[i]!;
        expect(w.producedQty).toBeLessThanOrEqual(l.qty);
        expect(w.goodQty).toBeLessThanOrEqual(w.producedQty);
        expect(l.shippedQty).toBeLessThanOrEqual(w.goodQty);
        expect(l.invoicedQty).toBeLessThanOrEqual(l.shippedQty);
        expect(l.qty - l.shippedQty).toBeGreaterThanOrEqual(0);
      });
      const shipped = m.shipments.filter((s) => s.orderId === o.orderId).reduce((s, x) => s + x.shippedQty, 0);
      expect(shipped).toBe(o.lines.reduce((s, l) => s + l.shippedQty, 0));
    }
  });

  it("contains only synthetic markers, never a real-looking company name", () => {
    for (const c of buildMockData({ asOf }).customers) expect(c.name).toMatch(/\(דמו\)$/);
  });

  it("adds exactly two bad records when faults are on", () => {
    const a = buildMockData({ asOf });
    const b = buildMockData({ asOf, faults: false });
    expect(a.orders.length - b.orders.length).toBe(1);
    expect(a.workOrders.length - b.workOrders.length).toBe(1);
  });

  it("adapter returns copies, so callers cannot change the source", async () => {
    const ad = createMockAdapter({ asOf });
    const first = await ad.listOrders();
    first[0]!.status = "x";
    expect((await ad.listOrders())[0]!.status).not.toBe("x");
    expect(await ad.getQuote("nope")).toBeNull();
  });
});
