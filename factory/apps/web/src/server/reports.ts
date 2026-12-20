import "server-only";
import { grantFor, type Actor } from "@yc/domain";
import { authorize } from "./actor";
import { db } from "./db";

/** S10: sales funnel, win rate, handling time, production lead time, expected margin (A-08 / spec S10). */
export async function getReports(actor: Actor, now = new Date(), days = 90) {
  authorize(actor, "reports", "read");
  const since = new Date(now.getTime() - days * 86_400_000);
  const [leads, qualified, opps, quoted, won, lost, handled, shippedOrders, wonQuotes] = await Promise.all([
    db.lead.count({ where: { createdAt: { gte: since }, status: { not: "MERGED" } } }),
    db.lead.count({ where: { createdAt: { gte: since }, status: "QUALIFIED" } }),
    db.opportunity.count({ where: { createdAt: { gte: since } } }),
    db.opportunity.count({ where: { createdAt: { gte: since }, quotes: { some: {} } } }),
    db.opportunity.count({ where: { createdAt: { gte: since }, stage: "WON" } }),
    db.opportunity.count({ where: { createdAt: { gte: since }, stage: "LOST" } }),
    db.lead.findMany({ where: { createdAt: { gte: since }, handledAt: { not: null } }, select: { createdAt: true, handledAt: true } }),
    db.order.findMany({ where: { orderedAt: { gte: since }, shipments: { some: {} } }, select: { orderedAt: true, lines: { select: { qty: true, shippedQty: true } }, shipments: { select: { shippedAt: true } } } }),
    db.quote.findMany({ where: { origin: "internal", opportunity: { stage: "WON", closedAt: { gte: since } } }, select: { versions: { orderBy: { version: "desc" }, take: 1, select: { snapshot: true } } } }),
  ]);
  const median = (xs: number[]) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
  };
  const handleMinutes = handled.map((l) => Math.round((l.handledAt!.getTime() - l.createdAt.getTime()) / 60_000));
  const leadDays = shippedOrders
    .filter((o) => o.lines.every((l) => l.shippedQty >= l.qty))
    .map((o) => {
      const last = Math.max(...o.shipments.map((s) => s.shippedAt?.getTime() ?? 0));
      return last ? Math.round((last - o.orderedAt.getTime()) / 86_400_000) : null;
    })
    .filter((x): x is number => x !== null);
  const margins = wonQuotes.map((q) => (q.versions[0]?.snapshot as { marginPct?: number } | undefined)?.marginPct).filter((x): x is number => typeof x === "number");
  const showMargin = !!grantFor(actor.role, "margin", "read");
  return {
    days,
    funnel: [
      { key: "leads", label: "פניות", value: leads },
      { key: "qualified", label: "הוסמכו", value: qualified },
      { key: "opportunities", label: "הזדמנויות", value: opps },
      { key: "quoted", label: "עם הצעת מחיר", value: quoted },
      { key: "won", label: "נסגרו בהצלחה", value: won },
    ],
    winRate: won + lost ? Math.round((won / (won + lost)) * 100) : null,
    medianHandleMinutes: median(handleMinutes),
    handledCount: handleMinutes.length,
    medianLeadDays: median(leadDays),
    deliveredOrders: leadDays.length,
    expectedMarginPct: showMargin && margins.length ? Math.round((margins.reduce((s, x) => s + x, 0) / margins.length) * 10) / 10 : null,
    marginVisible: showMargin,
  };
}
