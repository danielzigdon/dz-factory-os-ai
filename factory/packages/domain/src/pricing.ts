// Quote calculator. Q-04/Q-07/Q-09 are open: every number below is a SYNTHETIC default, shown as such in the UI.
// Money is integer agorot throughout; rounding is half-up at each line total.
export type Complexity = "simple" | "medium" | "complex";
export interface PriceTable {
  synthetic: true;
  pricePerSqm: Record<Complexity, number>; // agorot per m²
  costPerSqm: Record<Complexity, number>; // agorot per m²
  minQuote: number; // agorot, before VAT
  vatRate: number; // e.g. 0.18
  approval: { maxDiscountPct: number; minMarginPct: number; maxTotal: number }; // above any → manager approval
}
export const SYNTHETIC_PRICE_TABLE: PriceTable = {
  synthetic: true,
  pricePerSqm: { simple: 4500, medium: 6500, complex: 9500 },
  costPerSqm: { simple: 2600, medium: 3700, complex: 5600 },
  minQuote: 25000,
  vatRate: 0.18,
  approval: { maxDiscountPct: 10, minMarginPct: 25, maxTotal: 5_000_000 },
};

export interface LineInput {
  itemRef: string;
  qty: number; // parts
  sqmPerPart: number | null; // null → estimated from partsCount fallback
  complexity: Complexity;
  ral?: string | null;
  extras?: number; // agorot, per line (masking, special prep)
  discountPct?: number; // 0..100
}
export interface LineResult extends LineInput {
  sqm: number; listPrice: number; net: number; estimatedCost: number; costConfidence: "high" | "low";
}
export interface QuoteCalc {
  lines: LineResult[]; subtotal: number; minimumApplied: boolean; net: number; vat: number; total: number;
  estimatedCost: number; marginPct: number; costConfidence: "high" | "medium" | "low"; needsApproval: string[];
}

const ESTIMATED_SQM_PER_PART = 0.5; // used when sqmPerPart is unknown; marks cost confidence low
const round = (x: number) => Math.floor(x + 0.5 + 1e-9);

export function priceLine(l: LineInput, t: PriceTable = SYNTHETIC_PRICE_TABLE): LineResult {
  if (!(l.qty > 0) || !Number.isFinite(l.qty)) throw new Error("INVALID_QTY");
  if (l.sqmPerPart !== null && !(l.sqmPerPart > 0)) throw new Error("INVALID_SQM");
  const d = l.discountPct ?? 0;
  if (d < 0 || d > 100) throw new Error("INVALID_DISCOUNT");
  const known = l.sqmPerPart !== null;
  const sqm = Math.round(l.qty * (known ? l.sqmPerPart! : ESTIMATED_SQM_PER_PART) * 10_000) / 10_000;
  const listPrice = round(sqm * t.pricePerSqm[l.complexity]) + (l.extras ?? 0);
  const net = round(listPrice * (1 - d / 100));
  const estimatedCost = round(sqm * t.costPerSqm[l.complexity]);
  return { ...l, sqm, listPrice, net, estimatedCost, costConfidence: known ? "high" : "low" };
}

export function calcQuote(lines: LineInput[], t: PriceTable = SYNTHETIC_PRICE_TABLE): QuoteCalc {
  if (!lines.length) throw new Error("NO_LINES");
  const r = lines.map((l) => priceLine(l, t));
  const subtotal = r.reduce((s, l) => s + l.net, 0);
  const minimumApplied = subtotal < t.minQuote;
  const net = Math.max(subtotal, t.minQuote);
  const vat = round(net * t.vatRate);
  const estimatedCost = r.reduce((s, l) => s + l.estimatedCost, 0);
  const marginPct = net ? Math.round(((net - estimatedCost) / net) * 10_000) / 100 : 0;
  const low = r.filter((l) => l.costConfidence === "low").length;
  const costConfidence = low === 0 ? "high" : low === r.length ? "low" : "medium";
  const needsApproval: string[] = [];
  if (r.some((l) => (l.discountPct ?? 0) > t.approval.maxDiscountPct)) needsApproval.push("discount");
  if (marginPct < t.approval.minMarginPct) needsApproval.push("margin");
  if (net > t.approval.maxTotal) needsApproval.push("total");
  if (costConfidence !== "high") needsApproval.push("cost_confidence");
  return { lines: r, subtotal, minimumApplied, net, vat, total: net + vat, estimatedCost, marginPct, costConfidence, needsApproval };
}
