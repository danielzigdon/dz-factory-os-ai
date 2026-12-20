import { describe, expect, it } from "vitest";
import { calcQuote, priceLine, SYNTHETIC_PRICE_TABLE, type LineInput } from "./pricing";
import { GOLDEN } from "./pricing.golden";
import { canMoveOpportunity, canMoveQuote, canRevise, OPP_STAGES, QUOTE_STATUSES } from "./deal-state";
import { canTransition, LEAD_STATUSES } from "./lead-state";

describe("AC3.3 calculator (synthetic table)", () => {
  it.each(GOLDEN.map((g, i) => [i, g] as const))("golden case %i matches to the agora", (_, g) => {
    const r = calcQuote(g.lines as unknown as LineInput[]);
    expect({ subtotal: r.subtotal, net: r.net, vat: r.vat, total: r.total }).toEqual(g.expected);
  });
  it("has at least 20 golden cases", () => expect(GOLDEN.length).toBeGreaterThanOrEqual(20));
  it("enforces the minimum quote", () => {
    const r = calcQuote([{ itemRef: "X", qty: 1, sqmPerPart: 0.1, complexity: "simple" }]);
    expect(r.minimumApplied).toBe(true);
    expect(r.net).toBe(SYNTHETIC_PRICE_TABLE.minQuote);
  });
  it("unknown area lowers cost confidence and requires approval", () => {
    const r = calcQuote([{ itemRef: "X", qty: 100, sqmPerPart: null, complexity: "medium" }, { itemRef: "Y", qty: 10, sqmPerPart: 1, complexity: "medium" }]);
    expect(r.costConfidence).toBe("medium");
    expect(r.needsApproval).toContain("cost_confidence");
  });
  it("discount above the threshold needs approval; within it does not", () => {
    expect(calcQuote([{ itemRef: "X", qty: 100, sqmPerPart: 1, complexity: "simple", discountPct: 12 }]).needsApproval).toContain("discount");
    expect(calcQuote([{ itemRef: "X", qty: 100, sqmPerPart: 1, complexity: "simple", discountPct: 5 }]).needsApproval).toEqual([]);
  });
  it("rejects invalid input", () => {
    expect(() => priceLine({ itemRef: "X", qty: 0, sqmPerPart: 1, complexity: "simple" })).toThrow("INVALID_QTY");
    expect(() => priceLine({ itemRef: "X", qty: 1, sqmPerPart: -1, complexity: "simple" })).toThrow("INVALID_SQM");
    expect(() => priceLine({ itemRef: "X", qty: 1, sqmPerPart: 1, complexity: "simple", discountPct: 101 })).toThrow("INVALID_DISCOUNT");
    expect(() => calcQuote([])).toThrow("NO_LINES");
  });
});

describe("AC3.2 state machines: every pair checked exhaustively", () => {
  const leadAllowed = new Set(["NEW>TRIAGE", "NEW>ASSIGNED", "NEW>MERGED", "NEW>DISQUALIFIED", "TRIAGE>ASSIGNED", "TRIAGE>DISQUALIFIED", "TRIAGE>MERGED", "ASSIGNED>ASSIGNED", "ASSIGNED>CONTACTED", "ASSIGNED>DISQUALIFIED", "ASSIGNED>MERGED", "CONTACTED>QUALIFIED", "CONTACTED>DISQUALIFIED", "CONTACTED>ASSIGNED"]);
  it("lead: only listed transitions; never QUOTED/WON", () => {
    for (const a of [...LEAD_STATUSES, "QUOTED", "WON"]) for (const b of [...LEAD_STATUSES, "QUOTED", "WON"]) expect(canTransition(a, b), `${a}>${b}`).toBe(leadAllowed.has(`${a}>${b}`));
  });
  const oppAllowed = new Set(["QUOTED>NEGOTIATION", "QUOTED>WON", "QUOTED>LOST", "NEGOTIATION>WON", "NEGOTIATION>LOST"]);
  it("opportunity", () => {
    for (const a of OPP_STAGES) for (const b of [...OPP_STAGES, "X"]) expect(canMoveOpportunity(a, b), `${a}>${b}`).toBe(oppAllowed.has(`${a}>${b}`));
  });
  const qAllowed = new Set(["DRAFT>REVIEW", "REVIEW>APPROVED_INTERNAL", "REVIEW>DRAFT", "APPROVED_INTERNAL>SENT", "SENT>ACCEPTED_CUSTOMER", "SENT>REJECTED", "SENT>EXPIRED", "ACCEPTED_CUSTOMER>SYNC_PENDING", "SYNC_PENDING>SYNCED", "SYNCED>ORDER_LINKED"]);
  it("quote; revise allowed everywhere except ORDER_LINKED", () => {
    for (const a of QUOTE_STATUSES) for (const b of QUOTE_STATUSES) expect(canMoveQuote(a, b), `${a}>${b}`).toBe(qAllowed.has(`${a}>${b}`));
    for (const s of QUOTE_STATUSES) expect(canRevise(s)).toBe(s !== "ORDER_LINKED");
    expect(canMoveQuote("BOGUS", "DRAFT")).toBe(false);
  });
});
