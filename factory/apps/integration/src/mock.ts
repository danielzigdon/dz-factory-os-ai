import type { PCustomer, PInvoice, PItem, POrder, PQuote, PShipment, PWorkOrder, PriorityReadAdapter } from "./types";

// Deterministic synthetic Priority data. No real customer, order or factory value appears here.
// Same options → byte-identical data, which is what makes the hash-based idempotency testable (AC4.2).

export interface MockOptions {
  /** Synthetic source company. Both fixtures deliberately reuse external identifiers. */
  company?: "DEMO-A" | "DEMO-B";
  /** Day the data is anchored to; due dates and shipments are relative to it. */
  asOf?: Date;
  /** 0 = baseline. Each higher revision changes a few records the way Priority edits would. */
  revision?: number;
  /** Two records with bad source data, so S12 has failures to show (AC4.4). Default true; "fixed" = corrected in Priority. */
  faults?: boolean | "fixed";
  customers?: number;
  orders?: number;
}

function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CITIES = ["שדרות", "אשקלון", "באר שבע", "נתיבות", "קריית גת", "אופקים", "אשדוד"];
const KINDS = ["מבני פלדה", "מעקות", "פרגולות", "שערים", "ריהוט מתכת", "תעלות", "מסגרות"];
const PARTS = [
  { partName: "PNT-SIMPLE", description: "צביעה אלקטרוסטטית, חלק פשוט", type: "service" },
  { partName: "PNT-MEDIUM", description: "צביעה אלקטרוסטטית, חלק בינוני", type: "service" },
  { partName: "PNT-COMPLEX", description: "צביעה אלקטרוסטטית, חלק מורכב", type: "service" },
  { partName: "PRE-WASH", description: "שטיפה כימית והכנת שטח", type: "service" },
  { partName: "MASKING", description: "מיסוך ופקקים", type: "service" },
];
const RALS = ["RAL 9005", "RAL 9016", "RAL 7016", "RAL 7035", "RAL 6005", "RAL 3000", null];
const STATIONS = ["שטיפה", "תלייה", "צביעה", "תנור", "ביקורת", "אריזה"];
const vat18 = (net: number) => Math.round(net * 0.18);
const UNIT = { "PNT-SIMPLE": 1800, "PNT-MEDIUM": 3200, "PNT-COMPLEX": 5600, "PRE-WASH": 900, "MASKING": 400 } as Record<string, number>;

export interface MockData {
  items: PItem[]; customers: PCustomer[]; orders: POrder[]; workOrders: PWorkOrder[];
  shipments: PShipment[]; invoices: PInvoice[]; quotes: PQuote[];
}

export function buildMockData(opts: MockOptions = {}): MockData {
  const rnd = prng(20261220);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const day = new Date(opts.asOf ?? new Date());
  day.setUTCHours(6, 0, 0, 0);
  const at = (days: number) => new Date(day.getTime() + days * 86_400_000).toISOString();
  const rev = opts.revision ?? 0;
  const faults = opts.faults ?? true;

  const items: PItem[] = PARTS.map((p) => ({ ...p, uom: p.type === "service" ? "יח'" : "ק\"ג" }));
  const customers: PCustomer[] = Array.from({ length: opts.customers ?? 24 }, (_, i) => ({
    custId: `C${String(1001 + i)}`,
    name: `${pick(KINDS)} ${["אופק", "הנגב", "דרום", "גליל", "השרון", "כרמל", "ירדן", "תבור"][i % 8]} ${i + 1} (דמו)`,
    phone: `08-66${String(10000 + i * 37).slice(-5)}`,
    city: pick(CITIES),
  }));

  const orders: POrder[] = [];
  const workOrders: PWorkOrder[] = [];
  const shipments: PShipment[] = [];
  const invoices: PInvoice[] = [];
  const quotes: PQuote[] = [];
  const nOrders = opts.orders ?? 48;
  for (let i = 0; i < nOrders; i++) {
    const cust = customers[i % customers.length]!;
    const orderId = `SO26${String(1000 + i)}`;
    const age = int(1, 40);
    const stage = rnd(); // how far along the order is
    const lines = Array.from({ length: int(1, 3) }, (_, k) => {
      const qty = int(10, 240);
      const produced = stage < 0.25 ? 0 : stage < 0.5 ? Math.floor(qty * 0.6) : qty;
      const shipped = stage < 0.5 ? 0 : stage < 0.75 ? Math.floor(produced * 0.5) : produced;
      const invoiced = stage < 0.75 ? Math.floor(shipped * 0.5) : shipped;
      return { lineNo: k + 1, partName: pick(PARTS).partName, qty, shippedQty: shipped, invoicedQty: invoiced, ral: pick(RALS), produced };
    });
    const total = lines.reduce((s, l) => s + l.qty * UNIT[l.partName]!, 0);
    const shippedAll = lines.every((l) => l.shippedQty === l.qty);
    const quoteRef = i % 4 === 0 ? `PQ26${String(500 + i)}` : null;
    orders.push({
      orderId, custId: cust.custId, quoteRef,
      status: shippedAll ? "סופקה" : stage < 0.25 ? "מאושרת" : "בייצור",
      orderedAt: at(-age), dueAt: at(-age + int(10, 30)), total,
      lines: lines.map(({ produced: _p, ...l }) => l),
    });
    lines.forEach((l, k) => {
      workOrders.push({
        woId: `WO26${String(1000 + i)}-${k + 1}`, orderId, partName: l.partName, plannedQty: l.qty, producedQty: l.produced,
        goodQty: Math.max(0, l.produced - (l.produced > 50 && k === 0 && stage >= 0.5 && stage < 0.75 ? 2 : 0)),
        status: l.produced === 0 ? "מתוכננת" : l.produced < l.qty ? "בביצוע" : "הסתיימה",
        ral: l.ral, station: l.produced === 0 ? null : l.produced < l.qty ? pick(STATIONS) : "אריזה",
        plannedStart: at(-age + 2), plannedEnd: at(-age + 8),
      });
    });
    const shippedQty = lines.reduce((s, l) => s + l.shippedQty, 0);
    if (shippedQty > 0) shipments.push({ deliveryId: `DN26${String(1000 + i)}`, orderId, shippedQty, status: "נשלחה", shippedAt: at(-Math.max(0, age - 9)) });
    const invoicedQty = lines.reduce((s, l) => s + l.invoicedQty, 0);
    if (invoicedQty > 0) {
      const inv = lines.reduce((s, l) => s + l.invoicedQty * UNIT[l.partName]!, 0);
      invoices.push({ invoiceId: `IN26${String(1000 + i)}`, orderId, invoicedQty, total: inv, issuedAt: at(-Math.max(0, age - 10)) });
    }
    if (quoteRef) {
      quotes.push({
        quoteId: quoteRef, custId: cust.custId, version: "1", status: "אושרה", net: total, vat: vat18(total), issuedAt: at(-age - 3),
        lines: lines.map((l) => ({ partName: l.partName, qty: l.qty, sqm: Math.round(l.qty * 0.5 * 100) / 100, ral: l.ral, net: l.qty * UNIT[l.partName]! })),
      });
    }
  }
  // Two open Priority quotes with no order yet (one is the target of the link-verification demo).
  quotes.push({ quoteId: "PQ26900", custId: customers[0]!.custId, version: "1", status: "פתוחה", net: 252_000, vat: vat18(252_000), issuedAt: at(-2), lines: [{ partName: "PNT-MEDIUM", qty: 60, sqm: 30, ral: "RAL 7016", net: 252_000 }] });
  quotes.push({ quoteId: "PQ26901", custId: customers[1]!.custId, version: "1", status: "פתוחה", net: 118_000, vat: vat18(118_000), issuedAt: at(-1), lines: [{ partName: "PNT-SIMPLE", qty: 40, sqm: 20, ral: "RAL 9016", net: 118_000 }] });
  // Same customer and net as an internal quote could have, but the tax was rounded per line: a link to it must not verify.
  quotes.push({ quoteId: "PQ26902", custId: customers[2]!.custId, version: "1", status: "פתוחה", net: 252_000, vat: 45_000, issuedAt: at(-1), lines: [{ partName: "PNT-MEDIUM", qty: 60, sqm: 30, ral: "RAL 7016", net: 252_000 }] });

  if (rev >= 1) {
    // Edits seen in Priority after the first sync: an order ships in full, a quote is revised.
    const o = orders[1]!;
    o.status = "סופקה";
    o.lines.forEach((l) => { l.shippedQty = l.qty; });
    const q = quotes.find((x) => x.quoteId === "PQ26901")!;
    q.version = "2"; q.net = 124_000; q.lines[0]!.net = 124_000; q.lines[0]!.qty = 42;
  }
  if (faults === "fixed") {
    orders.push({ orderId: "SO26BAD1", custId: customers[2]!.custId, quoteRef: null, status: "בייצור", orderedAt: at(-3), dueAt: at(7), total: 10_000,
      lines: [{ lineNo: 1, partName: "PNT-SIMPLE", qty: 9, shippedQty: 9, invoicedQty: 0, ral: null }] });
    workOrders.push({ woId: "WO26BAD2", orderId: "SO26BAD1", partName: "PNT-SIMPLE", plannedQty: 9, producedQty: 9, goodQty: 9, status: "הסתיימה", ral: null, station: "אריזה", plannedStart: null, plannedEnd: null });
  } else if (faults) {
    // Bad source data that sync must reject and report, never store (AC4.4).
    orders.push({ orderId: "SO26BAD1", custId: customers[2]!.custId, quoteRef: null, status: "בייצור", orderedAt: at(-3), dueAt: at(7), total: 10_000,
      lines: [{ lineNo: 1, partName: "PNT-SIMPLE", qty: 5, shippedQty: 9, invoicedQty: 0, ral: null }] });
    workOrders.push({ woId: "WO26BAD2", orderId: "SO26MISSING", partName: "PNT-SIMPLE", plannedQty: 5, producedQty: 0, goodQty: 0, status: "מתוכננת", ral: null, station: null, plannedStart: null, plannedEnd: null });
  }
  return { items, customers, orders, workOrders, shipments, invoices, quotes };
}

export function createMockAdapter(opts: MockOptions = {}): PriorityReadAdapter {
  const data = buildMockData(opts);
  const copy = <T,>(x: T): T => structuredClone(x);
  return {
    mode: "mock",
    company: opts.company ?? "DEMO-A",
    listItems: async () => copy(data.items),
    listCustomers: async () => copy(data.customers),
    listOrders: async () => copy(data.orders),
    listWorkOrders: async () => copy(data.workOrders),
    listShipments: async () => copy(data.shipments),
    listInvoices: async () => copy(data.invoices),
    listQuotes: async () => copy(data.quotes),
    getQuote: async (id) => copy(data.quotes.find((q) => q.quoteId === id) ?? null),
  };
}
