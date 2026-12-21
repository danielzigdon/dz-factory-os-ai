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

// LOCAL-10 (A-03, AC3.3–AC3.5, doc 26 §5): units, sides, masking, primer, finish, urgency, delivery and table version.
// Expected values worked by hand from SYNTHETIC_PRICE_TABLE; rounding is half-up once per component.
describe("LOCAL-10 synthetic pricing rules", () => {
  const piece: LineInput = { itemRef: "סוגר (דמו)", qty: 40, sqmPerPart: null, complexity: "medium", unit: "piece", sides: 2, primer: true, maskingPoints: 2, finish: "texture", discountPct: 5 };
  it("prices per part with two sides, primer, masking and texture, itemised", () => {
    const l = priceLine(piece);
    expect(l.breakdown).toEqual({ coating: 176_000, primer: 32_000, masking: 24_000, extras: 0 });
    expect(l).toMatchObject({ listPrice: 232_000, net: 220_400, estimatedCost: 133_280, costConfidence: "high" });
  });
  it("urgency applies to the goods total and delivery is added outside it", () => {
    const r = calcQuote([piece], SYNTHETIC_PRICE_TABLE, { urgent: true, delivery: true });
    expect(r).toMatchObject({ subtotal: 220_400, urgencyFee: 44_080, deliveryFee: 15_000, net: 279_480, vat: 50_306, total: 329_786, estimatedCost: 143_280, marginPct: 48.73, tableVersion: "SYN-2026-12" });
  });
  it("area basis with a metallic finish rounds half-up to the agora", () => {
    const r = calcQuote([{ itemRef: "פרופיל (דמו)", qty: 10, sqmPerPart: 0.35, complexity: "complex", finish: "metallic" }]);
    expect(r.lines[0]!.breakdown.coating).toBe(41_563); // 3.5 m² × 95 ₪ × 1.25 = 415.625 ₪
    expect(r).toMatchObject({ net: 41_563, vat: 7_481, total: 49_044 });
  });
  it("the minimum covers goods only; urgency is computed on the minimum", () => {
    const r = calcQuote([{ itemRef: "חלק (דמו)", qty: 1, sqmPerPart: null, complexity: "simple", unit: "piece" }], SYNTHETIC_PRICE_TABLE, { urgent: true });
    expect(r).toMatchObject({ subtotal: 1_500, minimumApplied: true, urgencyFee: 5_000, net: 30_000 });
  });
  it("a line flagged for review is an estimate and needs approval", () => {
    const r = calcQuote([{ ...piece, needsReview: true, discountPct: 0 }]);
    expect(r.costConfidence).toBe("low");
    expect(r.needsApproval).toContain("cost_confidence");
  });
  it("a new table version changes new results and is recorded; the old version recomputes unchanged", () => {
    const next = { ...SYNTHETIC_PRICE_TABLE, version: "SYN-2027-01", pricePerPiece: { ...SYNTHETIC_PRICE_TABLE.pricePerPiece, medium: 2600 } };
    expect(calcQuote([piece], next).tableVersion).toBe("SYN-2027-01");
    expect(priceLine(piece, next).breakdown.coating).toBe(183_040);
    expect(priceLine(piece).breakdown.coating).toBe(176_000);
  });
  it("defaults reproduce the earlier area-only result exactly", () => {
    const base = { itemRef: "X", qty: 12, sqmPerPart: 0.8, complexity: "medium" as const, extras: 1_000, discountPct: 3 };
    expect(priceLine({ ...base, unit: "sqm", sides: 1, primer: false, maskingPoints: 0, finish: "standard" })).toEqual({ ...priceLine(base), unit: "sqm", sides: 1, primer: false, maskingPoints: 0, finish: "standard" });
  });
  it("rejects unknown units, sides, finishes and negative masking", () => {
    expect(() => priceLine({ ...piece, unit: "kg" as never })).toThrow("INVALID_UNIT");
    expect(() => priceLine({ ...piece, sides: 3 as never })).toThrow("INVALID_SIDES");
    expect(() => priceLine({ ...piece, finish: "gold" as never })).toThrow("INVALID_FINISH");
    expect(() => priceLine({ ...piece, finish: "toString" as never })).toThrow("INVALID_FINISH");
    expect(() => priceLine({ ...piece, maskingPoints: -1 })).toThrow("INVALID_MASKING");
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
