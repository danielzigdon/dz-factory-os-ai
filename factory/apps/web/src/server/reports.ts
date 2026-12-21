import "server-only";
import { grantFor, type Actor } from "@yc/domain";
import { authorize } from "./actor";
import { actualMargin } from "./costs";
import { db } from "./db";
import { badRequest } from "./errors";

export const REPORT_PERIODS = [30, 90, 365] as const;
/** LOCAL-20: every figure says its period, what it divides by, how much of the data it covers, and where it comes from. */
export interface Metric {
  key: string; label: string; value: number | null; unit: "%" | "days" | "min";
  numerator: number | null; denominator: number; counted: number; eligible: number; source: string; basis: string;
}
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
const MIRROR = "מראת Priority (הדמיה, קריאה בלבד)";

/** S10: sales funnel, win rate, handling time, production and delivery, quality, expected vs actual margin. */
export async function getReports(actor: Actor, now = new Date(), days = 90) {
  authorize(actor, "reports", "read");
  if (!(REPORT_PERIODS as readonly number[]).includes(days)) throw badRequest("INVALID_INPUT");
  const since = new Date(now.getTime() - days * 86_400_000);
  const showMargin = actor.active && !!grantFor(actor.role, "margin", "read");
  const [leads, qualified, opps, quoted, won, lost, handled, orders, wonQuotes, quality] = await Promise.all([
    db.lead.count({ where: { createdAt: { gte: since }, status: { not: "MERGED" } } }),
    db.lead.count({ where: { createdAt: { gte: since }, status: "QUALIFIED" } }),
    db.opportunity.count({ where: { createdAt: { gte: since } } }),
    db.opportunity.count({ where: { createdAt: { gte: since }, quotes: { some: {} } } }),
    db.opportunity.count({ where: { createdAt: { gte: since }, stage: "WON" } }),
    db.opportunity.count({ where: { createdAt: { gte: since }, stage: "LOST" } }),
    db.lead.findMany({ where: { createdAt: { gte: since }, handledAt: { not: null } }, select: { createdAt: true, handledAt: true } }),
    db.order.findMany({ where: { orderedAt: { gte: since } }, orderBy: { orderedAt: "desc" }, select: {
      id: true, priorityOrderId: true, orderedAt: true, dueAt: true, payloadHash: true,
      customer: { select: { legalName: true } },
      lines: { select: { qty: true, shippedQty: true, invoicedQty: true } },
      shipments: { select: { shippedAt: true } }, invoices: { select: { total: true } },
      costSheets: { select: { id: true, version: true, status: true, sourceHash: true, total: true } },
      quote: { select: { versions: { orderBy: { version: "desc" }, take: 1, select: { snapshot: true } } } },
    } }),
    db.quote.findMany({ where: { origin: "internal", opportunity: { stage: "WON", closedAt: { gte: since } } }, select: { versions: { orderBy: { version: "desc" }, take: 1, select: { snapshot: true } } } }),
    db.qualityRecord.findMany({ where: { createdAt: { gte: since } }, select: { passed: true, quarantined: true, pending: true } }),
  ]);
  const handleMinutes = handled.map((l) => Math.round((l.handledAt!.getTime() - l.createdAt.getTime()) / 60_000));
  const delivered = orders.filter((o) => o.lines.length > 0 && o.lines.every((l) => l.shippedQty >= l.qty) && o.shipments.some((s) => s.shippedAt));
  const lastShip = (o: (typeof orders)[number]) => Math.max(...o.shipments.map((s) => s.shippedAt?.getTime() ?? 0));
  const leadDays = delivered.map((o) => Math.round((lastShip(o) - o.orderedAt.getTime()) / 86_400_000));
  const withDue = delivered.filter((o) => o.dueAt);
  const onTime = withDue.filter((o) => lastShip(o) <= o.dueAt!.getTime()).length;
  const decided = quality.filter((q) => q.pending === 0);
  const passed = decided.reduce((s, q) => s + q.passed, 0), judged = decided.reduce((s, q) => s + q.passed + q.quarantined, 0);
  const margins = wonQuotes.map((q) => (q.versions[0]?.snapshot as { marginPct?: number } | undefined)?.marginPct).filter((x): x is number => typeof x === "number");
  const expectedMarginPct = showMargin && margins.length ? Math.round((margins.reduce((s, x) => s + x, 0) / margins.length) * 10) / 10 : null;

  const metrics: Metric[] = [
    { key: "winRate", label: "שיעור סגירה", unit: "%", value: pct(won, won + lost), numerator: won, denominator: won + lost,
      counted: won + lost, eligible: opps, source: "הזדמנויות מקומיות", basis: "נסגרו בהצלחה מתוך ההזדמנויות שנסגרו (הצלחה או הפסד)" },
    { key: "handle", label: "זמן טיפול חציוני בפנייה", unit: "min", value: median(handleMinutes), numerator: null, denominator: handleMinutes.length,
      counted: handleMinutes.length, eligible: leads, source: "פניות מקומיות", basis: "חציון מקליטה ועד טיפול ראשון, רק בפניות שטופלו" },
    { key: "leadTime", label: "זמן חציוני מהזמנה עד אספקה מלאה", unit: "days", value: median(leadDays), numerator: null, denominator: leadDays.length,
      counted: delivered.length, eligible: orders.length, source: MIRROR, basis: "חציון מתאריך ההזמנה ועד המשלוח האחרון, רק בהזמנות שסופקו במלואן" },
    { key: "onTime", label: "אספקה בזמן", unit: "%", value: pct(onTime, withDue.length), numerator: onTime, denominator: withDue.length,
      counted: withDue.length, eligible: delivered.length, source: MIRROR, basis: "המשלוח האחרון עד תאריך היעד, מתוך הזמנות שסופקו ויש להן תאריך יעד" },
    { key: "firstPass", label: "עברו בדיקת איכות", unit: "%", value: pct(passed, judged), numerator: passed, denominator: judged,
      counted: decided.length, eligible: quality.length, source: "רישומי איכות מקומיים", basis: "יחידות שעברו מתוך שעברו או הוסגרו; בדיקות עם יחידות ממתינות לא נספרות" },
  ];

  let marginCompare: { orderNo: string; customer: string | null; expectedPct: number | null; actualPct: number | null; gap: string | null; pendingCost: boolean; partialBilled: number | null }[] = [];
  if (showMargin) {
    marginCompare = orders.filter((o) => o.quote).map((o) => {
      const a = actualMargin(o);
      const expectedPct = (o.quote!.versions[0]?.snapshot as { marginPct?: number } | undefined)?.marginPct;
      return { orderNo: o.priorityOrderId, customer: o.customer?.legalName ?? null, expectedPct: typeof expectedPct === "number" ? expectedPct : null,
        actualPct: a.margin, gap: a.gap, pendingCost: a.pending, partialBilled: a.gap === "PARTIAL_BILLING" ? a.billedRevenue : null };
    });
    const actual = marginCompare.filter((m) => m.actualPct !== null);
    metrics.push({ key: "actualMargin", label: "רווחיות בפועל", unit: "%",
      value: actual.length ? Math.round((actual.reduce((s, m) => s + m.actualPct!, 0) / actual.length) * 10) / 10 : null,
      numerator: null, denominator: actual.length, counted: actual.length, eligible: marginCompare.length, source: "עלויות מאושרות + חשבוניות מהמראה",
      basis: "ממוצע הזמנות שחויבו במלואן ויש להן עלות מאושרת לגרסה הנוכחית; חיוב חלקי אינו נספר" });
  }

  return {
    days, since,
    funnel: [
      { key: "leads", label: "פניות", value: leads },
      { key: "qualified", label: "הוסמכו", value: qualified },
      { key: "opportunities", label: "הזדמנויות", value: opps },
      { key: "quoted", label: "עם הצעת מחיר", value: quoted },
      { key: "won", label: "נסגרו בהצלחה", value: won },
    ],
    metrics, marginCompare,
    winRate: won + lost ? Math.round((won / (won + lost)) * 100) : null,
    medianHandleMinutes: median(handleMinutes), handledCount: handleMinutes.length,
    medianLeadDays: median(leadDays), deliveredOrders: leadDays.length,
    expectedMarginPct, expectedCounted: showMargin ? margins.length : 0, expectedEligible: showMargin ? wonQuotes.length : 0,
    marginVisible: showMargin,
  };
}
