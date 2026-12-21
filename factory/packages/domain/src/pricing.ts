// Quote calculator. Q-04/Q-07/Q-09 are open: every number below is a SYNTHETIC default, shown as such in the UI.
// Money is integer agorot throughout; rounding is half-up at each line total.
export type Complexity = "simple" | "medium" | "complex";
export type PriceUnit = "sqm" | "piece"; // area basis, or price per part/set (doc 26 §5)
export type Finish = "standard" | "texture" | "metallic";
export interface PriceTable {
  synthetic: true;
  version: string; // recorded on every calculation so a historical version can be recomputed
  pricePerSqm: Record<Complexity, number>; // agorot per m²
  costPerSqm: Record<Complexity, number>; // agorot per m²
  pricePerPiece: Record<Complexity, number>; // agorot per part/set
  costPerPiece: Record<Complexity, number>;
  secondSidePct: number; // the second side adds this % of the coating price (and cost)
  primer: { pricePerSqm: number; costPerSqm: number; pricePerPiece: number; costPerPiece: number }; // per side
  masking: { pricePerPoint: number; costPerPoint: number }; // per masked point per part
  finishPct: Record<Finish, number>; // % added to coating price and cost
  urgencyPct: number; // % of the goods total (after minimum), quote level
  delivery: { price: number; cost: number }; // flat, quote level, outside the minimum
  minQuote: number; // agorot, before VAT, goods only
  vatRate: number; // e.g. 0.18
  approval: { maxDiscountPct: number; minMarginPct: number; maxTotal: number }; // above any → manager approval
}
export const SYNTHETIC_PRICE_TABLE: PriceTable = {
  synthetic: true,
  version: "SYN-2026-12",
  pricePerSqm: { simple: 4500, medium: 6500, complex: 9500 },
  costPerSqm: { simple: 2600, medium: 3700, complex: 5600 },
  pricePerPiece: { simple: 1500, medium: 2500, complex: 4000 },
  costPerPiece: { simple: 850, medium: 1450, complex: 2350 },
  secondSidePct: 60,
  primer: { pricePerSqm: 1500, costPerSqm: 900, pricePerPiece: 400, costPerPiece: 240 },
  masking: { pricePerPoint: 300, costPerPoint: 150 },
  finishPct: { standard: 0, texture: 10, metallic: 25 },
  urgencyPct: 20,
  delivery: { price: 15000, cost: 10000 },
  minQuote: 25000,
  vatRate: 0.18,
  approval: { maxDiscountPct: 10, minMarginPct: 25, maxTotal: 5_000_000 },
};

export interface LineInput {
  itemRef: string;
  qty: number; // parts
  sqmPerPart: number | null; // null → estimated from partsCount fallback (area basis only)
  complexity: Complexity;
  ral?: string | null;
  extras?: number; // agorot, per line (special prep entered by hand)
  discountPct?: number; // 0..100
  unit?: PriceUnit; // default "sqm"
  sides?: 1 | 2; // default 1
  primer?: boolean; // default false
  maskingPoints?: number; // masked points per part, default 0
  finish?: Finish; // default "standard"
  needsReview?: boolean; // missing drawing / open or 3D surface: an estimate, never a stated fact
}
export interface LineBreakdown { coating: number; primer: number; masking: number; extras: number }
export interface LineResult extends LineInput {
  sqm: number; listPrice: number; net: number; estimatedCost: number; costConfidence: "high" | "low"; breakdown: LineBreakdown;
}
export interface QuoteOptions { urgent?: boolean; delivery?: boolean }
export interface QuoteCalc {
  lines: LineResult[]; subtotal: number; minimumApplied: boolean; urgencyFee: number; deliveryFee: number; net: number; vat: number; total: number;
  estimatedCost: number; marginPct: number; costConfidence: "high" | "medium" | "low"; needsApproval: string[]; tableVersion: string;
}

const ESTIMATED_SQM_PER_PART = 0.5; // used when sqmPerPart is unknown; marks cost confidence low
const round = (x: number) => Math.floor(x + 0.5 + 1e-9);

export function priceLine(l: LineInput, t: PriceTable = SYNTHETIC_PRICE_TABLE): LineResult {
  if (!(l.qty > 0) || !Number.isFinite(l.qty)) throw new Error("INVALID_QTY");
  if (l.sqmPerPart !== null && !(l.sqmPerPart > 0)) throw new Error("INVALID_SQM");
  const d = l.discountPct ?? 0;
  if (d < 0 || d > 100) throw new Error("INVALID_DISCOUNT");
  const unit = l.unit ?? "sqm", sides = l.sides ?? 1, finish = l.finish ?? "standard", points = l.maskingPoints ?? 0;
  if (unit !== "sqm" && unit !== "piece") throw new Error("INVALID_UNIT");
  if (sides !== 1 && sides !== 2) throw new Error("INVALID_SIDES");
  if (!Object.hasOwn(t.finishPct, finish)) throw new Error("INVALID_FINISH");
  if (!Number.isInteger(points) || points < 0 || points > 1000) throw new Error("INVALID_MASKING");
  const known = l.sqmPerPart !== null;
  const sqm = Math.round(l.qty * (known ? l.sqmPerPart! : unit === "piece" ? 0 : ESTIMATED_SQM_PER_PART) * 10_000) / 10_000;
  const basis = unit === "piece" ? l.qty : sqm;
  // Percentages are applied as one integer factor, so rounding happens once per component.
  const factor = (100 + t.finishPct[finish]) * (100 + (sides === 2 ? t.secondSidePct : 0)) / 10_000;
  const rate = unit === "piece" ? t.pricePerPiece[l.complexity] : t.pricePerSqm[l.complexity];
  const costRate = unit === "piece" ? t.costPerPiece[l.complexity] : t.costPerSqm[l.complexity];
  const primerRate = unit === "piece" ? t.primer.pricePerPiece : t.primer.pricePerSqm;
  const primerCost = unit === "piece" ? t.primer.costPerPiece : t.primer.costPerSqm;
  const breakdown: LineBreakdown = {
    coating: round(basis * rate * factor),
    primer: l.primer ? round(basis * primerRate * sides) : 0,
    masking: points * l.qty * t.masking.pricePerPoint,
    extras: l.extras ?? 0,
  };
  const listPrice = breakdown.coating + breakdown.primer + breakdown.masking + breakdown.extras;
  const net = round(listPrice * (1 - d / 100));
  const estimatedCost = round(basis * costRate * factor) + (l.primer ? round(basis * primerCost * sides) : 0) + points * l.qty * t.masking.costPerPoint;
  // Area pricing with an unknown area, or any line flagged for review, is an estimate.
  const confident = (unit === "piece" || known) && !l.needsReview;
  return { ...l, sqm, listPrice, net, estimatedCost, costConfidence: confident ? "high" : "low", breakdown };
}

export function calcQuote(lines: LineInput[], t: PriceTable = SYNTHETIC_PRICE_TABLE, opts: QuoteOptions = {}): QuoteCalc {
  if (!lines.length) throw new Error("NO_LINES");
  const r = lines.map((l) => priceLine(l, t));
  const subtotal = r.reduce((s, l) => s + l.net, 0);
  const minimumApplied = subtotal < t.minQuote;
  const goods = Math.max(subtotal, t.minQuote);
  const urgencyFee = opts.urgent ? round(goods * t.urgencyPct / 100) : 0;
  const deliveryFee = opts.delivery ? t.delivery.price : 0;
  const net = goods + urgencyFee + deliveryFee;
  const vat = round(net * t.vatRate);
  const estimatedCost = r.reduce((s, l) => s + l.estimatedCost, 0) + (opts.delivery ? t.delivery.cost : 0);
  const marginPct = net ? Math.round(((net - estimatedCost) / net) * 10_000) / 100 : 0;
  const low = r.filter((l) => l.costConfidence === "low").length;
  const costConfidence = low === 0 ? "high" : low === r.length ? "low" : "medium";
  const needsApproval: string[] = [];
  if (r.some((l) => (l.discountPct ?? 0) > t.approval.maxDiscountPct)) needsApproval.push("discount");
  if (marginPct < t.approval.minMarginPct) needsApproval.push("margin");
  if (net > t.approval.maxTotal) needsApproval.push("total");
  if (costConfidence !== "high") needsApproval.push("cost_confidence");
  return { lines: r, subtotal, minimumApplied, urgencyFee, deliveryFee, net, vat, total: net + vat, estimatedCost, marginPct, costConfidence, needsApproval, tableVersion: t.version };
}
