// Run from factory: pnpm --filter @yc/web exec playwright test e2e/acceptance --workers=2
// TEST_DATABASE_URL must point to local PostgreSQL with CREATEDB permission.
// The worker creates and drops its own database; no existing database is reset.
import { test as base, expect } from "@playwright/test";
import { createRequire, registerHooks } from "node:module";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

type App = {
  db: typeof import("../../src/server/db")["db"];
  auth: typeof import("../../src/server/auth")["auth"];
  actor: typeof import("../../src/server/actor");
  leads: typeof import("../../src/server/leads");
  users: typeof import("../../src/server/users");
  post: typeof import("../../src/app/api/intake/route")["POST"];
  domain: typeof import("@yc/domain");
  databaseName: string;
};

type Pg = {
  connect(): Promise<void>;
  query(sql: string): Promise<unknown>;
  end(): Promise<void>;
};

// Each worker uses its own local database. Never truncate or migrate the supplied database.
const requireFromDb = createRequire(new URL("../../../../packages/db/package.json", import.meta.url));
const { Client } = requireFromDb("pg") as { Client: new (options: { connectionString: string }) => Pg };
const test = base.extend<{}, { dupApp: App }>({
  dupApp: [async ({}, use) => {
    const baseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
    if (!baseUrl) throw new Error("Set TEST_DATABASE_URL to a local PostgreSQL database with CREATEDB permission");
    const url = new URL(baseUrl);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !["localhost", "127.0.0.1"].includes(url.hostname)) {
      throw new Error("Acceptance tests require local PostgreSQL");
    }
    const name = "yc_accept_dup_" + randomUUID().replaceAll("-", "");
    const admin = new Client({ connectionString: baseUrl });
    const keys = ["DATABASE_URL", "INTAKE_HMAC_SECRET", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL"] as const;
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    let created = false;
    let app: App | undefined;
    // Load server modules outside Next without changing their production imports.
    const hooks = registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "next/server") return nextResolve("next/server.js", context);
        if (specifier === "server-only") return { url: "data:text/javascript,export{}", shortCircuit: true };
        return nextResolve(specifier, context);
      },
    });
    await admin.connect();
    try {
      await admin.query('CREATE DATABASE "' + name + '"');
      created = true;
      url.pathname = "/" + name;
      const migrator = new Client({ connectionString: url.toString() });
      await migrator.connect();
      try {
        const root = new URL("../../../../packages/db/prisma/migrations/", import.meta.url);
        const dirs = (await readdir(root, { withFileTypes: true })).filter((x) => x.isDirectory()).map((x) => x.name).sort();
        for (const dir of dirs) await migrator.query(await readFile(new URL(dir + "/migration.sql", root), "utf8"));
      } finally {
        await migrator.end();
      }
      process.env.DATABASE_URL = url.toString();
      process.env.INTAKE_HMAC_SECRET = randomBytes(32).toString("hex");
      process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("hex");
      process.env.BETTER_AUTH_URL = "http://localhost:3200";
      const [{ db }, { auth }, actor, leads, users, { POST }, domain] = await Promise.all([
        import("../../src/server/db"), import("../../src/server/auth"), import("../../src/server/actor"),
        import("../../src/server/leads"), import("../../src/server/users"),
        import("../../src/app/api/intake/route"), import("@yc/domain"),
      ]);
      app = { db, auth, actor, leads, users, post: POST, domain, databaseName: name };
      const current = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
      if (current[0]?.name !== name) throw new Error("Refusing to use a non-isolated database");
      await use(app);
    } finally {
      if (app) await app.db.$disconnect();
      if (created) await admin.query('DROP DATABASE "' + name + '" WITH (FORCE)');
      await admin.end();
      hooks.deregister();
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  }, { scope: "worker", timeout: 60_000 }],
});

test.beforeEach(async ({ dupApp: app }) => {
  const current = await app.db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  if (current[0]?.name !== app.databaseName || !app.databaseName.startsWith("yc_accept_dup_")) {
    throw new Error("Refusing to reset a database not created by this suite");
  }
  const tables = await app.db.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) {
    await app.db.$executeRawUnsafe("TRUNCATE " + tables.map((t) => '"' + t.tablename.replaceAll('"', '""') + '"').join(", ") + " CASCADE");
  }
});

import type { Prisma } from "@yc/db";

function request(app: App, fields: Record<string, unknown> = {}) {
  const body = JSON.stringify({
    source: "website", eventId: randomUUID(), contactName: "איש קשר (דמו)", ...fields,
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = "sha256=" + createHmac("sha256", process.env.INTAKE_HMAC_SECRET!)
    .update(timestamp + "." + body).digest("hex");
  return app.post(new Request("http://localhost:3200/api/intake", {
    method: "POST", body, headers: { "x-yc-timestamp": timestamp, "x-yc-signature": signature },
  }));
}

async function intake(app: App, fields: Record<string, unknown> = {}) {
  const response = await request(app, fields);
  expect(response.status).toBe(201);
  return (await response.json()) as { leadId: string };
}

async function user(app: App, role: string) {
  return app.db.user.create({ data: { name: role + " (דמו)", email: randomUUID() + "@demo.invalid", role, teamId: "demo-team" } });
}

async function lead(app: App, data: Partial<Prisma.LeadUncheckedCreateInput> = {}) {
  return app.db.lead.create({ data: { source: "manual", sourceEventId: randomUUID(), contactName: "פנייה (דמו)", ...data } });
}

test("TC-DUP-01 · exact business ID requires human linking", async ({ dupApp: app }) => {
  const customer = await app.db.customer.create({ data: { legalName: "לקוח (דמו)", businessId: "516123452" } });
  const { leadId } = await intake(app, { businessId: "51-612345-2" });
  const row = await app.db.lead.findUniqueOrThrow({ where: { id: leadId } });
  expect(row).toMatchObject({ businessId: "516123452", customerMatch: "exact", customerId: null, needsLinkReview: true });
  expect(await app.db.customer.count()).toBe(1);
  expect(await app.db.leadDuplicate.count({ where: { leadId, candidateCustomerId: customer.id, matchRule: "business_id" } })).toBe(1);
});

test("TC-DUP-02 · another channel suggests one business-ID duplicate", async ({ dupApp: app }) => {
  await app.db.customer.create({ data: { legalName: "לקוח (דמו)", businessId: "516123452" } });
  const first = await intake(app, { businessId: "516123452" });
  const second = await intake(app, { source: "whatsapp", businessId: "51-612345-2" });
  expect(await app.db.leadDuplicate.count({ where: { leadId: second.leadId, candidateLeadId: first.leadId, matchRule: "business_id" } })).toBe(1);
  expect(await app.db.customer.count()).toBe(1);
  expect((await app.db.lead.findUniqueOrThrow({ where: { id: second.leadId } })).customerId).toBeNull();
});

test("TC-DUP-03 · invalid check digit is preserved without matching", async ({ dupApp: app }) => {
  await app.db.customer.create({ data: { legalName: "לקוח (דמו)", businessId: "516123452" } });
  const { leadId } = await intake(app, { businessId: "516123453" });
  expect(await app.db.lead.findUniqueOrThrow({ where: { id: leadId } }))
    .toMatchObject({ businessId: null, businessIdRaw: "516123453", customerMatch: "none", customerId: null });
  expect(await app.db.leadDuplicate.count({ where: { leadId } })).toBe(0);
});

test("TC-DUP-04 · normalized phone is a suspicion, without automatic linking", async ({ dupApp: app }) => {
  const customer = await app.db.customer.create({ data: { legalName: "לקוח (דמו)", phoneNormalized: "+972501234567" } });
  const { leadId } = await intake(app, { phone: "050-123-4567" });
  expect(await app.db.lead.findUniqueOrThrow({ where: { id: leadId } }))
    .toMatchObject({ phoneNormalized: "+972501234567", customerMatch: "suspected", customerId: null });
  expect(await app.db.leadDuplicate.count({ where: { leadId, candidateCustomerId: customer.id, matchRule: "phone" } })).toBe(1);
});

test("TC-DUP-05 · normalized email suggests a duplicate without merging", async ({ dupApp: app }) => {
  const customer = await app.db.customer.create({ data: { legalName: "לקוח (דמו)", emailNormalized: "info@example.invalid" } });
  const { leadId } = await intake(app, { email: " Info@Example.invalid " });
  expect(await app.db.lead.findUniqueOrThrow({ where: { id: leadId } }))
    .toMatchObject({ emailNormalized: "info@example.invalid", customerMatch: "suspected", customerId: null });
  expect(await app.db.leadDuplicate.count({ where: { leadId, candidateCustomerId: customer.id, matchRule: "email" } })).toBe(1);
});

test("TC-DUP-06 · unmatched intake creates an unlinked lead", async ({ dupApp: app }) => {
  const { leadId } = await intake(app, { email: "unmatched@example.invalid" });
  expect(await app.db.lead.findUniqueOrThrow({ where: { id: leadId } }))
    .toMatchObject({ customerMatch: "none", customerId: null });
  expect(await app.db.customer.count()).toBe(0);
  expect(await app.db.leadDuplicate.count({ where: { leadId } })).toBe(0);
});

test("TC-DUP-07 · qualification requires a recorded manual search", async ({ dupApp: app }) => {
  const owner = await user(app, "sales");
  const row = await lead(app, { originalOwnerId: owner.id, status: "CONTACTED", companyName: "חברה (דמו)" });
  await expect(app.leads.qualifyLead(owner, row.id)).rejects.toMatchObject({ status: 409, code: "CUSTOMER_SEARCH_REQUIRED" });
  expect(await app.db.customer.count()).toBe(0);
  await app.leads.logCustomerSearch(owner, row.id, "חברה ללא התאמה (דמו)");
  const result = await app.leads.qualifyLead(owner, row.id);
  const customer = await app.db.customer.findUniqueOrThrow({ where: { id: result.customerId } });
  expect(customer.priorityCustomerId).toBeNull();
  expect(await app.db.lead.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "QUALIFIED", customerId: customer.id });
});

test("TC-DUP-08 · merge moves related records and preserves the target owner", async ({ dupApp: app }) => {
  const manager = await user(app, "manager");
  const owner = await user(app, "sales");
  const a = await lead(app);
  const b = await lead(app, { originalOwnerId: owner.id, status: "ASSIGNED" });
  await app.db.activityTask.createMany({ data: [1, 2].map((n) => ({ leadId: a.id, title: "משימה " + n + " (דמו)" })) });
  await app.db.interaction.createMany({ data: [1, 2, 3].map((n) => ({ leadId: a.id, channel: "phone", direction: "in", summary: "שיחה " + n + " (דמו)" })) });
  await app.db.attachment.create({ data: { entity: "lead", entityId: a.id, storageKey: randomUUID(), mime: "text/plain", size: 1, sha256: "0".repeat(64) } });
  await app.leads.mergeLeads(manager, a.id, b.id);
  expect(await app.db.activityTask.count({ where: { leadId: b.id } })).toBe(2);
  expect(await app.db.interaction.count({ where: { leadId: b.id } })).toBe(3);
  expect(await app.db.attachment.count({ where: { entity: "lead", entityId: b.id } })).toBe(1);
  expect(await app.db.lead.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: "MERGED", mergedIntoId: b.id });
  expect((await app.db.lead.findUniqueOrThrow({ where: { id: b.id } })).originalOwnerId).toBe(owner.id);
  expect(await app.db.auditEvent.count({ where: { action: "merge", entityId: b.id } })).toBe(1);
  expect((await app.leads.listLeads(manager, "all")).map((x) => x.id)).not.toContain(a.id);
});

test("TC-DUP-08 · the source opportunity and its quote follow the surviving lead", async ({ dupApp: app }) => {
  // The approved case also includes a quote. Its models arrive in a later phase.
  type FutureDb = {
    opportunity: { create(args: object): Promise<{ id: string; leadId: string }>; findUniqueOrThrow(args: object): Promise<{ leadId: string }> };
    quote: { create(args: object): Promise<{ id: string; opportunityId: string }>; findUniqueOrThrow(args: object): Promise<{ opportunityId: string }> };
  };
  const future = app.db as unknown as FutureDb;
  expect(future.opportunity, "TC-DUP-08 requires the opportunity model").toBeDefined();
  expect(future.quote, "TC-DUP-08 requires the quote model").toBeDefined();
  const manager = await user(app, "manager");
  const customer = await app.db.customer.create({ data: { legalName: "לקוח (דמו)" } });
  const a = await lead(app, { customerId: customer.id });
  const b = await lead(app, { customerId: customer.id });
  const opportunity = await future.opportunity.create({ data: {
    leadId: a.id, customerId: customer.id, ownerId: manager.id, source: "manual", stage: "QUOTED",
  } });
  const quote = await future.quote.create({ data: {
    opportunityId: opportunity.id, origin: "internal", status: "DRAFT", currency: "ILS", idempotencyKey: randomUUID(),
  } });
  await app.leads.mergeLeads(manager, a.id, b.id);
  expect((await future.opportunity.findUniqueOrThrow({ where: { id: opportunity.id } })).leadId).toBe(b.id);
  expect((await future.quote.findUniqueOrThrow({ where: { id: quote.id } })).opportunityId).toBe(opportunity.id);
});

test("TC-DUP-09 · distinct Priority customer IDs block the merge and alert a manager", async ({ dupApp: app }) => {
  const manager = await user(app, "manager");
  const c1 = await app.db.customer.create({ data: { legalName: "א (דמו)", priorityCustomerId: "demo-A" } });
  const c2 = await app.db.customer.create({ data: { legalName: "ב (דמו)", priorityCustomerId: "demo-B" } });
  const a = await lead(app, { customerId: c1.id });
  const b = await lead(app, { customerId: c2.id });
  await expect(app.leads.mergeLeads(manager, a.id, b.id)).rejects.toMatchObject({ status: 409, code: "DIFFERENT_PRIORITY_CUSTOMERS" });
  expect(await app.db.lead.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: "NEW", customerId: c1.id, mergedIntoId: null });
  expect(await app.db.lead.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: "NEW", customerId: c2.id });
  expect(await app.db.notification.count({ where: { userId: manager.id, eventId: { startsWith: "merge-block:" } } })).toBe(1);
});

test("TC-DUP-10 · direct server merge denies a signed-in sales user", async ({ dupApp: app }) => {
  const sales = await user(app, "sales");
  const password = randomBytes(24).toString("base64url");
  const { hashPassword } = await import("better-auth/crypto");
  await app.db.account.create({ data: { userId: sales.id, accountId: sales.id, providerId: "credential", password: await hashPassword(password) } });
  const response = await app.auth.api.signInEmail({ body: { email: sales.email, password }, asResponse: true });
  expect(response.status).toBe(200);
  const cookies = response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const actor = await app.actor.getActor(new Headers({ cookie: cookies }));
  const a = await lead(app, { originalOwnerId: sales.id });
  const b = await lead(app, { originalOwnerId: sales.id });
  await expect(app.leads.mergeLeads(actor, a.id, b.id)).rejects.toMatchObject({ status: 403 });
  expect(await app.db.lead.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: "NEW", mergedIntoId: null });
  expect(await app.db.auditEvent.count({ where: { action: "merge" } })).toBe(0);
});

test("TC-DUP-11 · concurrent identical source events create one lead and one audit", async ({ dupApp: app }) => {
  const fields = { source: "email", eventId: randomUUID(), email: "parallel@example.invalid" };
  const responses = await Promise.all(Array.from({ length: 8 }, () => request(app, fields)));
  expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
  expect(responses.filter((r) => r.status === 200)).toHaveLength(7);
  const ids = await Promise.all(responses.map(async (r) => ((await r.json()) as { leadId: string }).leadId));
  expect(new Set(ids).size).toBe(1);
  expect(await app.db.lead.count({ where: { source: fields.source, sourceEventId: fields.eventId } })).toBe(1);
  expect(await app.db.auditEvent.count({ where: { entityId: ids[0], action: "intake" } })).toBe(1);
});

// BUILD-P1-REVIEW (33668bcee56e90bf2e7ab151d0a55625da84ffb): count-then-insert admits concurrent requests above the limit.
test("AC1.6 · concurrent intake respects the configured source rate limit", async ({ dupApp: app }) => {
  await app.db.setting.create({ data: { key: "intake.rate_limit_per_minute", value: 2 } });
  const responses = await Promise.all(Array.from({ length: 10 }, () => request(app)));
  expect(responses.filter((r) => r.status === 201)).toHaveLength(2);
  expect(responses.filter((r) => r.status === 429)).toHaveLength(8);
  expect(await app.db.lead.count()).toBe(2);
});
