// Preview demo content, run by scripts/vercel-build.sh after the Preview database setup. Synthetic only (every name
// is marked דמו), runs once (skips when any lead exists), and refuses anything but a Vercel Preview build.
import { createDb } from "@yc/db";
import { createMockAdapter } from "./mock";
import { runSync } from "./sync";

async function main() {
  if (process.env.VERCEL_ENV !== "preview") return console.log("[preview-demo] skipped: not a Preview build");
  const db = createDb(process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL);
  try {
    if (!(await db.sparePart.count())) {
      await db.sparePart.createMany({ data: [
        { sku: "DEMO-SP-01", name: "מנוע מסוע (דמו)", category: "מסוע ותמסורת", condition: "חדש", quantity: 2, unitPriceMinor: 250000 },
        { sku: "DEMO-SP-02", name: "פילטר יניקה (דמו)", category: "יניקת אבק ופילטרים", condition: "חדש", quantity: 6, unitPriceMinor: 18000 },
        { sku: "DEMO-SP-03", name: "פיית אקדח צביעה (דמו)", category: "קו צביעה באבקה", condition: "משומש", quantity: 4, unitPriceMinor: 9000 },
      ] });
      console.log("[preview-demo] demo spare parts loaded");
    }
    if (await db.lead.count()) return console.log("[preview-demo] demo content already present");
    const users = Object.fromEntries((await db.user.findMany({ where: { email: { endsWith: "@demo.test" } } })).map((u) => [u.email, u.id]));
    const manager = users["manager@demo.test"]!, noa = users["noa@demo.test"]!, yoav = users["yoav@demo.test"]!;
    const t = Date.now(), h = 3_600_000;
    const lead = (i: number, data: Record<string, unknown>) => db.lead.create({ data: {
      source: "website", sourceEventId: `demo-${i}`, phoneNormalized: `+97250222${String(i).padStart(4, "0")}`, status: "NEW", ...data,
    } as never });
    const first = await lead(1, { contactName: "אבי (דמו)", companyName: "מסגריית הגליל (דמו)", message: "צביעה באבקה ל-40 מעקות, גוון אנתרציט (דמו)", createdAt: new Date(t - 0.3 * h) });
    await lead(2, { contactName: "שירה (דמו)", companyName: "מעקות הכרמל (דמו)", source: "phone", createdAt: new Date(t - 2 * h), originalOwnerId: noa });
    const old = await lead(3, { contactName: "רון (דמו)", companyName: "פרגולות השרון (דמו)", createdAt: new Date(t - 26 * h) });
    const dup = await lead(4, { contactName: "רון (דמו)", companyName: "פרגולות השרון בע״מ (דמו)", phoneNormalized: "+972502220003", createdAt: new Date(t - 1 * h) });
    await db.leadDuplicate.create({ data: { leadId: dup.id, candidateLeadId: old.id, matchRule: "phone" } });
    for (const [i, company, owner] of [[5, "שערי הנגב (דמו)", manager], [6, "קונסטרוקציות עמק (דמו)", noa], [7, "ריהוט חוץ מודיעין (דמו)", yoav]] as const) {
      const l = await lead(i, { contactName: "יעל (דמו)", companyName: company, source: "email", status: "QUALIFIED", originalOwnerId: owner, customerSearchAt: new Date(t - 30 * h), createdAt: new Date(t - 30 * h) });
      await db.opportunity.create({ data: { leadId: l.id, source: "email", ownerId: owner } });
    }
    await db.activityTask.create({ data: { leadId: first.id, title: "להתקשר לאבי ממסגריית הגליל (דמו)", assignedToId: manager, dueAt: new Date(t + 2 * h) } });
    await db.notification.create({ data: { userId: manager, eventId: "demo-welcome", channel: "in_app", body: "פנייה חדשה ממסגריית הגליל ממתינה לטיפול (דמו)" } });
    await runSync(db, createMockAdapter({ asOf: new Date() }), { trigger: "schedule" });
    const sup = await Promise.all(["אבקות הדרום (דמו)", "צבעי השפלה (דמו)"].map((name) => db.supplier.create({ data: { name } })));
    const from = new Date(t - 30 * 24 * h);
    await db.supplierPrice.createMany({ data: [
      { supplierId: sup[0]!.id, powderSku: "PE-7016-MAT", description: "פוליאסטר אפור אנתרציט מט (דמו)", priceKg: 3450, pricePerUnit: 3450, freightMinor: 0, taxIncluded: false, taxRateBps: 1800, sourceRef: "DEMO-PRICE", moqKg: 25, leadTimeDays: 7, validFrom: from, createdById: manager },
      { supplierId: sup[1]!.id, powderSku: "PE-7016-MAT", description: null, priceKg: 3290, pricePerUnit: 3290, freightMinor: 0, taxIncluded: false, taxRateBps: 1800, sourceRef: "DEMO-PRICE", moqKg: 50, leadTimeDays: 12, validFrom: from, createdById: manager },
      { supplierId: sup[1]!.id, powderSku: "PE-9005-GL", description: "פוליאסטר שחור מבריק (דמו)", priceKg: 3100, pricePerUnit: 3100, freightMinor: 0, taxIncluded: false, taxRateBps: 1800, sourceRef: "DEMO-PRICE", moqKg: 25, leadTimeDays: 10, validFrom: from, createdById: manager },
    ] });
    console.log("[preview-demo] demo content loaded");
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error("[preview-demo] failed:", e instanceof Error ? e.message : e); process.exit(1); });
