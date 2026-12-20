// A-09 / TC-DEL-01..12. Run with a local PostgreSQL URL that can create databases.
// Each worker creates and drops its own database. The supplied database is never reset.
import { test as base, expect } from "@playwright/test";
import { createRequire, registerHooks } from "node:module";
import { randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import type { Actor } from "@yc/domain";

type App = {
  db: typeof import("../../src/server/db")["db"];
  delegation: typeof import("../../src/server/delegation");
  sla: typeof import("../../src/server/sla");
  tasks: typeof import("../../src/server/tasks");
  leads: typeof import("../../src/server/leads");
  actor: typeof import("../../src/server/actor");
  quotes: typeof import("../../src/server/quotes");
  domain: typeof import("@yc/domain");
  databaseName: string;
};
type Pg = {
  connect(): Promise<void>;
  query(sql: string): Promise<unknown>;
  end(): Promise<void>;
};
const requireFromDb = createRequire(new URL("../../../../packages/db/package.json", import.meta.url));
const { Client } = requireFromDb("pg") as { Client: new (options: { connectionString: string }) => Pg };
const test = base.extend<{}, { delApp: App }>({
  delApp: [async ({}, use) => {
    const baseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
    if (!baseUrl) throw new Error("Set TEST_DATABASE_URL to local PostgreSQL with CREATEDB permission");
    const url = new URL(baseUrl);
    if (!["postgres:", "postgresql:"].includes(url.protocol) ||
        !["localhost", "127.0.0.1"].includes(url.hostname) || url.search) {
      throw new Error("Acceptance tests require a local PostgreSQL URL without query overrides");
    }
    const name = "yc_accept_del_" + randomUUID().replaceAll("-", "");
    const admin = new Client({ connectionString: baseUrl });
    const keys = ["DATABASE_URL", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL"] as const;
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const hooks = registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "next/server") return nextResolve("next/server.js", context);
        if (specifier === "server-only") return { url: "data:text/javascript,export{}", shortCircuit: true };
        return nextResolve(specifier, context);
      },
    });
    let created = false;
    let db: App["db"] | undefined;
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
      process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("hex");
      process.env.BETTER_AUTH_URL = "http://localhost:3200";
      const [database, delegation, sla, tasks, leads, actor, quotes, domain] = await Promise.all([
        import("../../src/server/db"), import("../../src/server/delegation"), import("../../src/server/sla"),
        import("../../src/server/tasks"), import("../../src/server/leads"), import("../../src/server/actor"),
        import("../../src/server/quotes"), import("@yc/domain"),
      ]);
      db = database.db;
      const current = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
      if (current[0]?.name !== name) throw new Error("Refusing to use a non-isolated database");
      await use({ db, delegation, sla, tasks, leads, actor, quotes, domain, databaseName: name });
    } finally {
      if (db) await db.$disconnect();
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

test.beforeEach(async ({ delApp: app }) => {
  const current = await app.db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  if (current[0]?.name !== app.databaseName || !app.databaseName.startsWith("yc_accept_del_")) {
    throw new Error("Refusing to reset a database not created by this suite");
  }
  const tables = await app.db.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) await app.db.$executeRawUnsafe("TRUNCATE " + tables.map((t) => '"' + t.tablename.replaceAll('"', '""') + '"').join(", ") + " CASCADE");
});

const il = (local: string) => new Date(local + "+02:00"); // December fixtures
const ten = il("2026-12-22T10:00:00");
const l1 = il("2026-12-22T10:30:00");
const l2 = il("2026-12-22T11:00:00");
const act = (u: { id: string; role: string; teamId: string | null }): Actor =>
  ({ id: u.id, role: u.role, teamId: u.teamId, active: true });
async function people(app: App) {
  const make = (role: string) => app.db.user.create({ data: {
    name: role + " (דמו)", email: randomUUID() + "@demo.invalid", role, teamId: "sales", active: true,
  } });
  return { manager: await make("manager"), deputy: await make("deputy"), sales: await make("sales") };
}
async function lead(app: App, ownerId: string | null, createdAt = ten, status = "ASSIGNED") {
  return app.db.lead.create({ data: {
    source: "website", sourceEventId: randomUUID(), contactName: "פנייה (דמו)",
    originalOwnerId: ownerId, status, createdAt,
  } });
}
async function autoTransfer(app: App, enabled: boolean) {
  await app.db.setting.upsert({
    where: { key: "sla.auto_transfer" },
    create: { key: "sla.auto_transfer", value: enabled }, update: { value: enabled },
  });
}

test("TC-DEL-01 · manual absence transfers the four open leads once", async ({ delApp: app }) => {
  const { manager, deputy } = await people(app);
  const open = [];
  for (let i = 0; i < 4; i++) open.push(await lead(app, manager.id));
  const closed = await lead(app, manager.id, ten, "DISQUALIFIED");
  const result = await app.delegation.startAbsence(act(manager), deputy.id, null, ten);
  expect(result.transferred).toBe(4);
  expect(await app.db.lead.count({ where: { id: { in: open.map((l) => l.id) }, originalOwnerId: manager.id, actingOwnerId: deputy.id } })).toBe(4);
  expect((await app.db.lead.findUniqueOrThrow({ where: { id: closed.id } })).actingOwnerId).toBeNull();
  expect(await app.db.ownershipTransfer.count({ where: { delegationId: result.delegationId, reason: "manual_absence" } })).toBe(4);
});

test("TC-DEL-01 · concurrent starts do not create two active absences", async ({ delApp: app }) => {
  const { manager, deputy } = await people(app);
  await lead(app, manager.id);
  const results = await Promise.allSettled([
    app.delegation.startAbsence(act(manager), deputy.id, null, ten),
    app.delegation.startAbsence(act(manager), deputy.id, null, ten),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await app.db.delegation.count({ where: { managerId: manager.id, endedAt: null } })).toBe(1);
  expect(await app.db.ownershipTransfer.count({ where: { reason: "manual_absence" } })).toBe(1);
});

test("TC-DEL-02 · delegation grants no quote approval or margin access", async ({ delApp: app }) => {
  const { manager, deputy } = await people(app);
  await app.delegation.startAbsence(act(manager), deputy.id, null, ten);
  await expect(app.quotes.decideApproval(act(deputy), randomUUID(), true, null)).rejects.toMatchObject({ status: 403 });
  for (const [resource, action] of [["quotes", "approve"], ["margin", "read"]] as const) {
    expect(() => app.actor.authorize(act(deputy), resource, action)).toThrow(expect.objectContaining({ status: 403 }));
  }
  expect(app.domain.redactSensitive({ margin: 10, name: "דמו" }, deputy.role)).toEqual({ name: "דמו" });
});

test("TC-DEL-03 · L1 sends one alert to the manager and deputy at 10:30", async ({ delApp: app }) => {
  const { manager, deputy } = await people(app);
  const l = await lead(app, manager.id);
  expect((await app.sla.runSlaTick(il("2026-12-22T10:29:00"))).fired).toBe(0);
  expect((await app.sla.runSlaTick(l1)).fired).toBe(1);
  const notes = await app.db.notification.findMany({ where: { eventId: app.sla.eventIdFor(l.id, "L1") } });
  expect(notes.map((n) => n.userId).sort()).toEqual([manager.id, deputy.id].sort());
  expect(notes.every((n) => n.channel === "in_app")).toBe(true);
});

test("TC-DEL-04 · L2 transfers once when auto-transfer is enabled", async ({ delApp: app }) => {
  const { manager, deputy } = await people(app);
  await autoTransfer(app, true);
  const l = await lead(app, manager.id);
  expect((await app.sla.runSlaTick(l2)).fired).toBe(2);
  expect(await app.db.ownershipTransfer.count({ where: { leadId: l.id, reason: "sla_auto" } })).toBe(1);
  expect(await app.db.lead.findUniqueOrThrow({ where: { id: l.id } })).toMatchObject({ originalOwnerId: manager.id, actingOwnerId: deputy.id });
  expect(await app.db.notification.count({ where: { eventId: app.sla.eventIdFor(l.id, "L2"), userId: manager.id } })).toBe(1);
});

test("TC-DEL-05 · disabled auto-transfer escalates once without moving the lead", async ({ delApp: app }) => {
  const { manager } = await people(app);
  await autoTransfer(app, false);
  const l = await lead(app, manager.id);
  await app.sla.runSlaTick(l2);
  expect(await app.db.ownershipTransfer.count({ where: { leadId: l.id } })).toBe(0);
  expect((await app.db.lead.findUniqueOrThrow({ where: { id: l.id } })).actingOwnerId).toBeNull();
  const notes = await app.db.notification.findMany({ where: { eventId: app.sla.eventIdFor(l.id, "L2"), channel: "escalation" } });
  expect(notes).toHaveLength(1);
});

test("TC-DEL-06 · advancing 24 hours does not repeat the same SLA event", async ({ delApp: app }) => {
  const { manager } = await people(app);
  await autoTransfer(app, true);
  await lead(app, manager.id);
  await app.sla.runSlaTick(l2);
  const count = await app.db.notification.count();
  expect((await app.sla.runSlaTick(il("2026-12-23T11:00:00"))).fired).toBe(0);
  expect(await app.db.notification.count()).toBe(count);
});

test("TC-DEL-07 · parallel workers deliver each L1 notification once", async ({ delApp: app }) => {
  const { manager, deputy } = await people(app);
  const l = await lead(app, manager.id);
  const runs = await Promise.all([app.sla.runSlaTick(l1), app.sla.runSlaTick(l1)]);
  expect(runs.reduce((n, r) => n + r.fired, 0)).toBe(1);
  expect(await app.db.slaTimer.count({ where: { leadId: l.id, level: "L1", cycle: 1 } })).toBe(1);
  const notes = await app.db.notification.findMany({ where: { eventId: app.sla.eventIdFor(l.id, "L1") } });
  // A single event has one delivery per recipient and channel (doc 03).
  expect(notes).toHaveLength(2);
  expect(notes.map((n) => n.userId).sort()).toEqual([manager.id, deputy.id].sort());
  expect(new Set(notes.map((n) => `${n.userId}:${n.channel}`)).size).toBe(2);
  expect(new Set(notes.map((n) => n.channel)).size).toBe(1);
});

test("TC-DEL-08 · Thursday 16:50 reaches L1 on Sunday 08:20", async ({ delApp: app }) => {
  const { manager } = await people(app);
  await lead(app, manager.id, il("2026-12-24T16:50:00"));
  expect((await app.sla.runSlaTick(il("2026-12-27T08:19:00"))).fired).toBe(0);
  expect((await app.sla.runSlaTick(il("2026-12-27T08:20:00"))).fired).toBe(1);
});

test("TC-DEL-09 · opening a lead card does not stop its SLA", async ({ delApp: app }) => {
  const { manager } = await people(app);
  const l = await lead(app, manager.id);
  await app.leads.getLead(act(manager), l.id);
  expect((await app.db.lead.findUniqueOrThrow({ where: { id: l.id } })).handledAt).toBeNull();
  expect((await app.sla.runSlaTick(l1)).fired).toBe(1);
});

test("TC-DEL-10 · assignment and a call by the responsible person stop both levels", async ({ delApp: app }) => {
  const { manager, sales } = await people(app);
  const l = await lead(app, null, ten, "NEW");
  await app.leads.assignLead(act(manager), l.id, sales.id);
  await app.leads.addInteraction(act(sales), l.id, "שיחה (דמו)");
  expect((await app.sla.runSlaTick(l2)).fired).toBe(0);
  expect(await app.db.notification.count()).toBe(0);
  // A task created by someone other than the responsible owner does not stop the clock.
  const other = await lead(app, sales.id);
  await app.tasks.createTask(act(manager), other.id, "משימה (דמו)", null, ten);
  expect((await app.sla.runSlaTick(l1)).fired).toBe(1);
});

test("TC-DEL-10 · handling during a tick prevents a stale alert", async ({ delApp: app }) => {
  const { manager } = await people(app);
  const l = await lead(app, manager.id);
  // Pause the timer insert after the worker has selected the lead, using only this suite's database.
  await app.db.$executeRawUnsafe("CREATE FUNCTION acceptance_pause_sla() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(987654321::bigint); RETURN NEW; END $$");
  await app.db.$executeRawUnsafe('CREATE TRIGGER acceptance_pause_sla BEFORE INSERT ON "sla_timers" FOR EACH ROW EXECUTE FUNCTION acceptance_pause_sla()');
  let release!: () => void;
  let acquired!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<void>((resolve) => { acquired = resolve; });
  const lock = app.db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(987654321::bigint)`;
    acquired();
    await gate;
  }, { timeout: 20_000 });
  await ready;
  const tick = app.sla.runSlaTick(l1);
  let handling: Promise<void> | undefined;
  let handledBeforeRelease = false;
  try {
    const deadline = Date.now() + 5000;
    let waiting = false;
    while (Date.now() < deadline && !waiting) {
      const rows = await app.db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory'`;
      waiting = (rows[0]?.n ?? 0) > 0;
      if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (!waiting) throw new Error("The SLA insert did not reach the test barrier");
    handling = app.leads.addInteraction(act(manager), l.id, "שיחה (דמו)");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      handledBeforeRelease = await Promise.race([
        handling.then(() => true),
        new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 2000); }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  } finally {
    release();
    await lock;
    await tick;
    if (handling) await handling;
    await app.db.$executeRawUnsafe('DROP TRIGGER acceptance_pause_sla ON "sla_timers"');
    await app.db.$executeRawUnsafe("DROP FUNCTION acceptance_pause_sla()");
  }
  // A worker that locks the lead first may legitimately serialize handling after the tick.
  if (handledBeforeRelease) {
    expect(await app.db.notification.count({ where: { eventId: app.sla.eventIdFor(l.id, "L1") } })).toBe(0);
  }
});

test("TC-DEL-11 · return keeps completed tasks and the opportunity with the permanent owner", async ({ delApp: app }) => {
  const { manager, deputy } = await people(app);
  const l = await lead(app, manager.id);
  const forOpportunity = await lead(app, manager.id, ten, "CONTACTED");
  await app.db.lead.update({ where: { id: forOpportunity.id }, data: { customerSearchAt: ten } });
  const { delegationId } = await app.delegation.startAbsence(act(manager), deputy.id, null, ten);
  const done = await app.tasks.createTask(act(deputy), l.id, "בוצעה (דמו)", null, ten);
  await app.tasks.completeTask(act(deputy), done.id, "בוצע", l1);
  const open = await app.tasks.createTask(act(deputy), l.id, "פתוחה (דמו)", null, ten);
  await app.leads.qualifyLead(act(deputy), forOpportunity.id);
  const counts = { tasks: await app.db.activityTask.count(), transfers: await app.db.ownershipTransfer.count(), opportunities: await app.db.opportunity.count() };
  await app.delegation.endAbsence(delegationId, l2);
  expect(await app.db.lead.findUniqueOrThrow({ where: { id: l.id } })).toMatchObject({ originalOwnerId: manager.id, actingOwnerId: null });
  expect(await app.db.ownershipTransfer.findFirstOrThrow({ where: { leadId: l.id } })).toMatchObject({ returnedAt: l2 });
  expect(await app.db.activityTask.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({ assignedToId: manager.id, completedAt: null });
  expect(await app.db.activityTask.findUniqueOrThrow({ where: { id: done.id } })).toMatchObject({ completedById: deputy.id, assignedToId: deputy.id });
  expect(await app.db.opportunity.findUniqueOrThrow({ where: { leadId: forOpportunity.id } })).toMatchObject({ ownerId: manager.id });
  expect({ tasks: await app.db.activityTask.count(), transfers: await app.db.ownershipTransfer.count(), opportunities: await app.db.opportunity.count() }).toEqual(counts);
});

test("TC-DEL-12 · two return jobs end an expired absence only once", async ({ delApp: app }) => {
  const { manager, deputy } = await people(app);
  await lead(app, manager.id);
  const { delegationId } = await app.delegation.startAbsence(act(manager), deputy.id, l1, ten);
  const runs = await Promise.all([app.delegation.runAbsenceTick(l2), app.delegation.runAbsenceTick(l2)]);
  expect(runs.reduce((n, r) => n + r.returned, 0)).toBe(1);
  expect((await app.delegation.runAbsenceTick(l2)).ended).toBe(0);
  expect(await app.db.auditEvent.count({ where: { entity: "delegations", entityId: delegationId, action: "end" } })).toBe(1);
});

test("AC2.6 · source win rates respect the dashboard actor's scope", async ({ delApp: app }) => {
  const { manager, deputy } = await people(app);
  const other = await app.db.user.create({ data: { name: "איש צוות (דמו)", email: randomUUID() + "@demo.invalid", role: "sales", teamId: "other" } });
  const ownLead = await lead(app, manager.id);
  const otherLead = await lead(app, other.id);
  await app.db.opportunity.create({ data: { leadId: ownLead.id, ownerId: manager.id, source: "website", stage: "WON" } });
  await app.db.opportunity.create({ data: { leadId: otherLead.id, ownerId: other.id, source: "website", stage: "LOST", lostReasonCode: "price" } });
  expect(await app.quotes.winRateBySource(act(deputy))).toEqual([{ source: "website", won: 1, lost: 0, rate: 100 }]);
});
