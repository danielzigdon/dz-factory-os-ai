// Seeds the e2e database with fixed synthetic rows. Run by global-setup only.
import { hashPassword } from "better-auth/crypto";
import { createDb } from "@yc/db";
import { LEAD, MANAGER, OPP, PASSWORD, SALES } from "./fixtures";
import { assertDisposableDb } from "./db-guard";

assertDisposableDb(process.env.DATABASE_URL ?? "");

const db = createDb();

async function main() {
  const tables = await db.$queryRawUnsafe<{ tablename: string }[]>("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'");
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
  const hash = await hashPassword(PASSWORD);
  const ids: Record<string, string> = {};
  for (const u of [{ email: MANAGER, name: "מנהלת (דמו)", role: "manager" }, { email: SALES, name: "נועה (דמו)", role: "sales" }, { email: "deputy@e2e.test", name: "ממלא מקום (דמו)", role: "deputy" }]) {
    const user = await db.user.create({ data: { ...u, teamId: "sales", emailVerified: true } });
    await db.account.create({ data: { userId: user.id, accountId: user.id, providerId: "credential", password: hash } });
    ids[u.role] = user.id;
  }
  await db.notification.create({ data: { userId: ids.manager!, eventId: "e2e-sla-l1", channel: "in_app", body: "פנייה ממתינה לטיפול 30 דקות (דמו)" } });
  await db.customer.create({ data: { legalName: "מבני פלדה אופק (דמו)", businessId: "516123452", phoneNormalized: "+972501000001" } });
  const mk = (contactName: string, companyName: string, phone: string, at: Date) =>
    db.lead.create({ data: { source: "website", sourceEventId: `e2e-${companyName}`, contactName, companyName, phoneNormalized: phone, status: "NEW", createdAt: at } });
  const t = Date.now();
  await mk("דנה (דמו)", LEAD.plain, "+972501110001", new Date(t - 4_000));
  const old = await mk("רון (דמו)", LEAD.dupOld, "+972501110002", new Date(t - 3_000));
  const dup = await mk("רון (דמו)", LEAD.dupNew, "+972501110002", new Date(t - 2_000));
  await db.leadDuplicate.create({ data: { leadId: dup.id, candidateLeadId: old.id, matchRule: "phone" } });
  await mk("גל (דמו)", LEAD.search, "+972501110003", new Date(t - 1_000));
  // Two qualified leads with open opportunities for the quote flows (Phase 3).
  for (const [company, owner, phone] of [[OPP.managed, ids.manager!, "+972501110004"], [OPP.sales, ids.sales!, "+972501110005"]] as const) {
    const l = await db.lead.create({ data: { source: "email", sourceEventId: `e2e-${company}`, contactName: "יעל (דמו)", companyName: company, phoneNormalized: phone, status: "QUALIFIED", originalOwnerId: owner, customerSearchAt: new Date(t - 10_000), createdAt: new Date(t - 10_000) } });
    await db.opportunity.create({ data: { leadId: l.id, source: "email", ownerId: owner } });
  }
  await db.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
