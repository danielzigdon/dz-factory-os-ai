// Run from factory: pnpm --filter @yc/web exec playwright test e2e/acceptance --workers=2
// TEST_DATABASE_URL must point to local PostgreSQL with CREATEDB permission.
// The worker creates and drops its own database; no existing database is reset.
import { test as base, expect } from "@playwright/test";
import { createRequire, registerHooks } from "node:module";
import { randomBytes, randomUUID } from "node:crypto";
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
const test = base.extend<{}, { authApp: App }>({
  authApp: [async ({}, use) => {
    const baseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
    if (!baseUrl) throw new Error("Set TEST_DATABASE_URL to a local PostgreSQL database with CREATEDB permission");
    const url = new URL(baseUrl);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !["localhost", "127.0.0.1"].includes(url.hostname)) {
      throw new Error("Acceptance tests require local PostgreSQL");
    }
    const name = "yc_accept_auth_" + randomUUID().replaceAll("-", "");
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

test.beforeEach(async ({ authApp: app }) => {
  const current = await app.db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  if (current[0]?.name !== app.databaseName || !app.databaseName.startsWith("yc_accept_auth_")) {
    throw new Error("Refusing to reset a database not created by this suite");
  }
  const tables = await app.db.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) {
    await app.db.$executeRawUnsafe("TRUNCATE " + tables.map((t) => '"' + t.tablename.replaceAll('"', '""') + '"').join(", ") + " CASCADE");
  }
});

const password = "aA1!" + randomBytes(24).toString("base64url");

async function user(app: App, role: string, twoFactorEnabled = false) {
  const { hashPassword } = await import("better-auth/crypto");
  const row = await app.db.user.create({ data: {
    name: role + " (דמו)", email: randomUUID() + "@demo.invalid", role, teamId: "demo-team",
    emailVerified: true, twoFactorEnabled,
  } });
  await app.db.account.create({ data: { userId: row.id, accountId: row.id, providerId: "credential", password: await hashPassword(password) } });
  return row;
}

async function login(app: App, email: string, supplied = password) {
  const response = await app.auth.handler(new Request("http://localhost:3200/api/auth/sign-in/email", {
    method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3200" },
    body: JSON.stringify({ email, password: supplied }),
  }));
  const cookies = response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return { status: response.status, headers: new Headers(cookies ? { cookie: cookies } : {}), body: await response.json() as Record<string, unknown> };
}

async function resetToken(app: App, userId: string, email: string) {
  await app.auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset" } });
  const note = await app.db.notification.findFirstOrThrow({ where: { userId, channel: "outbox" }, orderBy: { dueAt: "desc" } });
  const { openOutbox } = await import("../../src/server/outbox");
  expect(note.body.startsWith("enc:v1:")).toBe(true);
  const link = new URL(await openOutbox(note.body));
  return new URLSearchParams(link.hash.slice(1)).get("token") ?? link.pathname.split("/").pop()!;
}

test("TC-AUTH-01 · public sign-up is rejected", async ({ authApp: app }) => {
  const response = await app.auth.handler(new Request("http://localhost:3200/api/auth/sign-up/email", {
    method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3200" },
    body: JSON.stringify({ name: "משתמש (דמו)", email: "signup@example.invalid", password }),
  }));
  expect(response.status).toBeGreaterThanOrEqual(400);
  expect(response.status).toBeLessThan(500);
  expect(await app.db.user.count()).toBe(0);
});

test("TC-AUTH-02 · an invited manager has no session before TOTP enrolment and verification", async ({ authApp: app }) => {
  const manager = await user(app, "manager", true);
  const invitation = await app.users.createInvitation(manager, "invited@example.invalid", "manager");
  const invited = await app.users.acceptInvitation(invitation.token, "מוזמן (דמו)", password);
  const signIn = await login(app, "invited@example.invalid");
  expect(await app.db.session.count({ where: { userId: invited.userId } })).toBe(0);
  await expect(app.actor.getActor(signIn.headers)).rejects.toMatchObject({ status: 401 });
});

test("TC-AUTH-03 · expired and previously used invitations are rejected", async ({ authApp: app }) => {
  const manager = await user(app, "manager", true);
  const expired = await app.users.createInvitation(manager, "expired@example.invalid", "sales", new Date(0));
  await expect(app.users.acceptInvitation(expired.token, "דמו", password)).rejects.toMatchObject({ status: 400 });
  const invitation = await app.users.createInvitation(manager, "once@example.invalid", "sales");
  await app.users.acceptInvitation(invitation.token, "מוזמן (דמו)", password);
  await expect(app.users.acceptInvitation(invitation.token, "שוב (דמו)", password)).rejects.toMatchObject({ status: 400 });
  const stored = await app.db.userInvitation.findUniqueOrThrow({ where: { id: invitation.invitationId } });
  expect(stored.tokenHash).not.toBe(invitation.token);
  expect(await app.db.user.count({ where: { email: "once@example.invalid" } })).toBe(1);
});

test("TC-AUTH-04 · reset responses and average timing do not reveal account existence", async ({ authApp: app }) => {
  test.setTimeout(90_000);
  const known = await user(app, "sales");
  const unknown = "missing@example.invalid";
  const samples = { known: [] as number[], unknown: [] as number[] };
  for (let i = 0; i < 20; i++) {
    const responses: { status: number; body: unknown }[] = [];
    const order = i % 2 ? ["unknown", "known"] as const : ["known", "unknown"] as const;
    for (const kind of order) {
      const start = performance.now();
      const response = await app.auth.api.requestPasswordReset({ body: { email: kind === "known" ? known.email : unknown, redirectTo: "/reset" }, asResponse: true });
      const body = await response.json();
      samples[kind].push(performance.now() - start);
      responses.push({ status: response.status, body });
    }
    expect(responses[0]).toEqual(responses[1]);
  }
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  expect(Math.abs(mean(samples.known) - mean(samples.unknown))).toBeLessThanOrEqual(100);
});

test("TC-AUTH-05 · expired and used reset tokens are rejected", async ({ authApp: app }) => {
  const sales = await user(app, "sales");
  const expired = await resetToken(app, sales.id, sales.email);
  const rows = await app.db.verification.findMany({ where: { value: sales.id } });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.identifier.includes(expired)).toBe(false);
  await app.db.verification.update({ where: { id: rows[0]!.id }, data: { expiresAt: new Date(0) } });
  await expect(app.auth.api.resetPassword({ body: { token: expired, newPassword: password + "a" } })).rejects.toThrow();
  const fresh = await resetToken(app, sales.id, sales.email);
  await app.auth.api.resetPassword({ body: { token: fresh, newPassword: password + "b" } });
  await expect(app.auth.api.resetPassword({ body: { token: fresh, newPassword: password + "c" } })).rejects.toThrow();
});

test("TC-AUTH-06 · password reset revokes both sessions", async ({ authApp: app }) => {
  const sales = await user(app, "sales");
  const one = await login(app, sales.email);
  const two = await login(app, sales.email);
  expect(one.status).toBe(200);
  expect(two.status).toBe(200);
  await app.actor.getActor(one.headers);
  await app.actor.getActor(two.headers);
  expect(await app.db.session.count({ where: { userId: sales.id } })).toBe(2);
  const token = await resetToken(app, sales.id, sales.email);
  await app.auth.api.resetPassword({ body: { token, newPassword: password + "new" } });
  expect(await app.db.session.count({ where: { userId: sales.id } })).toBe(0);
  await expect(app.actor.getActor(one.headers)).rejects.toMatchObject({ status: 401 });
  await expect(app.actor.getActor(two.headers)).rejects.toMatchObject({ status: 401 });
  expect((await login(app, sales.email, password + "new")).status).toBe(200);
});

test("TC-AUTH-07 · the sixth login is locked, with audit and manager notification", async ({ authApp: app }) => {
  const manager = await user(app, "manager", true);
  const sales = await user(app, "sales");
  for (let i = 0; i < 5; i++) expect((await login(app, sales.email, password + "wrong")).status).toBe(401);
  expect((await login(app, sales.email)).status).toBe(429);
  expect(await app.db.session.count({ where: { userId: sales.id } })).toBe(0);
  expect(await app.db.auditEvent.count({ where: { action: "account_locked", entityId: sales.email } })).toBe(1);
  expect(await app.db.notification.count({ where: { userId: manager.id, eventId: { startsWith: "lock:" + sales.email } } })).toBe(1);
});

test("TC-AUTH-08 · deactivation revokes sessions and frees open leads", async ({ authApp: app }) => {
  const manager = await user(app, "manager", true);
  const sales = await user(app, "sales");
  const lead = await app.db.lead.create({ data: { source: "manual", sourceEventId: randomUUID(), contactName: "פנייה (דמו)", originalOwnerId: sales.id, status: "ASSIGNED" } });
  const session = await login(app, sales.email);
  await app.actor.getActor(session.headers);
  await app.users.deactivateUser(manager, sales.id);
  await expect(app.actor.getActor(session.headers)).rejects.toMatchObject({ status: 401 });
  expect(await app.db.session.count({ where: { userId: sales.id } })).toBe(0);
  expect(await app.db.lead.findUniqueOrThrow({ where: { id: lead.id } })).toMatchObject({ originalOwnerId: null, actingOwnerId: null });
  expect((await login(app, sales.email)).status).not.toBe(200);
});

test("TC-AUTH-09 · an idle session and a session beyond maximum age are rejected", async ({ authApp: app }) => {
  const sales = await user(app, "sales");
  const idle = await login(app, sales.email);
  await app.actor.getActor(idle.headers);
  await app.db.session.updateMany({ where: { userId: sales.id }, data: { expiresAt: new Date(0) } });
  await expect(app.actor.getActor(idle.headers)).rejects.toMatchObject({ status: 401 });
  const fresh = await login(app, sales.email);
  await expect(app.actor.getActor(fresh.headers, new Date(Date.now() + 13 * 3_600_000))).rejects.toMatchObject({ status: 401 });
});

test("TC-AUTH-10 · server authorization covers roles, resources, actions and record scopes", async ({ authApp: app }) => {
  const resources = ["leads", "customers", "tasks", "interactions", "users", "settings", "audit", "quotes", "approvals", "supplier_prices", "price_lists", "margin", "cost", "orders", "work_orders", "shipments", "production", "stock", "quality", "tv_board"] as const;
  const actions = ["read", "create", "update", "assign", "merge", "link", "write", "invite", "approve", "decide", "deactivate", "export"] as const;
  for (const role of app.domain.ROLES) {
    const actor = { id: "own", role, teamId: "team", active: true };
    for (const resource of resources) for (const action of actions) {
      const grant = app.domain.MATRIX[role].find((g) => g.resource === resource && g.action === action);
      const own = { ownerId: "own", teamId: "team" };
      if (grant) expect(() => app.actor.authorize(actor, resource, action, own)).not.toThrow();
      else expect(() => app.actor.authorize(actor, resource, action, own)).toThrow(expect.objectContaining({ status: 403 }));
      const other = { ownerId: "other", teamId: "other-team" };
      if (grant?.scope === "all") expect(() => app.actor.authorize(actor, resource, action, other)).not.toThrow();
      else expect(() => app.actor.authorize(actor, resource, action, other)).toThrow(expect.objectContaining({ status: 403 }));
    }
    expect(() => app.actor.authorize({ ...actor, active: false }, "leads", "read")).toThrow(expect.objectContaining({ status: 403 }));
  }
  expect(() => app.actor.authorize({ id: "x", role: "unknown", active: true }, "leads", "read")).toThrow(expect.objectContaining({ status: 403 }));
});

test("TC-AUTH-11 · recursive DTO redaction removes cost and margin fields for sales and deputy", async ({ authApp: app }) => {
  const payload = { name: "לקוח (דמו)", cost: 12, margin: 4, lines: [{ estimated_cost: 1, supplier_price: 2, nested: { expectedMargin: 3, priceKg: 4, quantity: 5 } }] };
  for (const role of ["sales", "deputy"]) {
    const dto = app.domain.redactSensitive(payload, role);
    expect(dto).toEqual({ name: "לקוח (דמו)", lines: [{ nested: { quantity: 5 } }] });
    expect(payload.lines[0].nested.quantity).toBe(5);
  }
  expect(app.domain.redactSensitive(payload, "manager")).toEqual(payload);
  const sales = await user(app, "sales");
  const deputy = await user(app, "deputy");
  const lead = await app.db.lead.create({ data: { source: "manual", sourceEventId: randomUUID(), contactName: "פנייה (דמו)", originalOwnerId: sales.id } });
  for (const account of [sales, deputy]) {
    const session = await login(app, account.email);
    const actor = await app.actor.getActor(session.headers);
    const json = JSON.stringify(await app.leads.getLead(actor, lead.id));
    expect(json).not.toMatch(/"(cost|margin|estimated_cost|supplier_price)"\s*:/);
  }
});

test("TC-AUTH-12 · deputy cannot approve, change prices, read margin or invite users", async ({ authApp: app }) => {
  const deputy = await user(app, "deputy");
  const session = await login(app, deputy.email);
  const actor = await app.actor.getActor(session.headers);
  for (const [resource, action] of [
    ["quotes", "approve"], ["approvals", "decide"], ["supplier_prices", "write"],
    ["price_lists", "write"], ["margin", "read"], ["cost", "read"], ["users", "invite"], ["settings", "write"],
  ] as const) {
    expect(() => app.actor.authorize(actor, resource, action)).toThrow(expect.objectContaining({ status: 403 }));
  }
});

test("TC-AUTH-13 · a role with global lead assignment requires MFA", async ({ authApp: app }) => {
  expect(app.domain.requiresMfa("manager")).toBe(true);
  const manager = await user(app, "manager");
  const session = await login(app, manager.email);
  expect(session.status).toBe(403);
  expect(await app.db.session.count({ where: { userId: manager.id } })).toBe(0);
  await expect(app.actor.getActor(session.headers)).rejects.toMatchObject({ status: 401 });
});

// BUILD-P1-REVIEW (33668bcee56e90bf2e7ab151d0a55625da84ffb): enrolment records the lock without emitting its audit or notification.
test("TC-AUTH-07 · password failures during MFA enrolment also audit and alert the lock", async ({ authApp: app }) => {
  const manager = await user(app, "manager");
  const { startEnrolment } = await import("../../src/server/mfa-enrol");
  for (let i = 0; i < 5; i++) {
    await expect(startEnrolment(manager.email, password + "wrong")).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
  }
  await expect(startEnrolment(manager.email, password)).rejects.toMatchObject({ status: 429 });
  expect(await app.db.auditEvent.count({ where: { action: "account_locked", entityId: manager.email } })).toBe(1);
  expect(await app.db.notification.count({ where: { userId: manager.id, eventId: { startsWith: "lock:" + manager.email } } })).toBe(1);
});

// LOCAL-02: these checks complement the browser journey in e2e/password-reset.spec.ts.
test("LOCAL-02 · reset token is hashed, expires after 30 minutes, and is consumed once", async ({ authApp: app }) => {
  const sales = await user(app, "sales");
  const token = await resetToken(app, sales.id, sales.email);
  const row = await app.db.verification.findFirstOrThrow({ where: { value: sales.id } });
  const note = await app.db.notification.findFirstOrThrow({ where: { userId: sales.id, channel: "outbox" } });
  expect(row.identifier.includes(token)).toBe(false);
  expect(note.body.includes(token)).toBe(false);
  const lifetime = row.expiresAt.getTime() - row.createdAt.getTime();
  expect(lifetime).toBeGreaterThanOrEqual(29 * 60 * 1000);
  expect(lifetime).toBeLessThanOrEqual(30 * 60 * 1000 + 1000);
  const results = await Promise.allSettled([
    app.auth.api.resetPassword({ body: { token, newPassword: password + "one" } }),
    app.auth.api.resetPassword({ body: { token, newPassword: password + "two" } }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
});

test("LOCAL-02 · address limit silently queues at most three messages per hour", async ({ authApp: app }) => {
  const sales = await user(app, "sales");
  const request = (email: string) => app.auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" }, asResponse: true });
  const unknown = await request("unknown@example.invalid");
  const expected = { status: unknown.status, body: await unknown.json() };
  expect(expected.status).toBe(200);
  for (let i = 0; i < 6; i++) {
    const response = await request(sales.email);
    expect({ status: response.status, body: await response.json() }).toEqual(expected);
  }
  expect(await app.db.notification.count({ where: { userId: sales.id, channel: "outbox" } })).toBe(3);
  expect(await app.db.notification.count({ where: { channel: "outbox" } })).toBe(3);
});

test("LOCAL-02 · HTTP reset requests are limited per IP", async ({ request }) => {
  const send = (ip: string) => request.post("/api/auth/request-password-reset", {
    headers: { origin: "http://localhost:3210", "x-forwarded-for": ip },
    data: { email: "missing@example.invalid", redirectTo: "/reset-password" },
  });
  for (let i = 0; i < 5; i++) expect((await send("198.51.100.42")).status()).toBe(200);
  expect((await send("198.51.100.42")).status()).toBe(429);
  expect((await send("198.51.100.43")).status()).toBe(200);
});

test("LOCAL-02 · reset links keep tokens out of HTTP URLs", async ({ authApp: app }) => {
  const sales = await user(app, "sales");
  await app.auth.api.requestPasswordReset({ body: { email: sales.email, redirectTo: "/reset-password" } });
  const note = await app.db.notification.findFirstOrThrow({ where: { userId: sales.id, channel: "outbox" } });
  const { openOutbox } = await import("../../src/server/outbox");
  const link = new URL(await openOutbox(note.body));
  const token = new URLSearchParams(link.hash.slice(1)).get("token") ?? link.pathname.split("/").pop()!;
  expect(Boolean(token)).toBe(true);
  // Paths and query strings are visible to HTTP servers and request logs.
  expect(link.pathname.includes(token)).toBe(false);
  expect(link.search.includes(token)).toBe(false);
});

// LOCAL-03: exercise the persisted role and session boundary on an isolated database.
test("LOCAL-03 · a promotion ends sessions and requires MFA before a new session", async ({ authApp: app }) => {
  const manager = await user(app, "manager", true);
  const sales = await user(app, "sales");
  const signedIn = await login(app, sales.email);
  expect(signedIn.status).toBe(200);
  const actor = { id: manager.id, role: "manager", active: true };
  const result = await app.users.changeUserRole(actor, sales.id, "manager", "sales");
  expect(result.sessionsEnded).toBe(1);
  await expect(app.actor.getActor(signedIn.headers)).rejects.toMatchObject({ status: 401 });
  expect((await login(app, sales.email)).status).not.toBe(200);
  expect(await app.db.session.count({ where: { userId: sales.id } })).toBe(0);
  await expect(app.users.changeUserRole(actor, sales.id, "quality", "sales")).rejects.toMatchObject({ status: 409, code: "STALE_ROLE" });
  const events = await app.db.auditEvent.findMany({ where: { entityId: sales.id, action: "role_change" } });
  expect(events).toHaveLength(1);
  expect(events[0]!.beforeAfter).toMatchObject({ before: { role: "sales" }, after: { role: "manager", sessionsEnded: 1 } });
});

test("LOCAL-03 · competing role changes have one winner and unauthorized changes write nothing", async ({ authApp: app }) => {
  const manager = await user(app, "manager", true);
  const sales = await user(app, "sales");
  const actor = { id: manager.id, role: "manager", active: true };
  await expect(app.users.changeUserRole({ id: sales.id, role: "sales", active: true }, manager.id, "sales", "manager")).rejects.toMatchObject({ status: 403 });
  const changes = await Promise.allSettled([
    app.users.changeUserRole(actor, sales.id, "warehouse", "sales"),
    app.users.changeUserRole(actor, sales.id, "quality", "sales"),
  ]);
  expect(changes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const rejected = changes.find((r) => r.status === "rejected") as PromiseRejectedResult;
  expect(rejected.reason).toMatchObject({ status: 409, code: "STALE_ROLE" });
  expect(await app.db.auditEvent.count({ where: { entityId: sales.id, action: "role_change" } })).toBe(1);
});

// LOCAL-04: saved settings must affect the runtime, and concurrent edits must preserve cross-setting constraints.
test("LOCAL-04 · concurrent SLA threshold changes preserve L2 greater than L1", async ({ authApp: app }) => {
  const { updateSetting, listSettings } = await import("../../src/server/settings-admin");
  const manager = await user(app, "manager", true);
  const actor = { id: manager.id, role: "manager", active: true };
  const initial = await listSettings(actor);
  expect(initial.find((r) => r.key === "sla.l1_minutes")).toMatchObject({ value: 30, isDefault: true, version: 0 });
  const changes = await Promise.allSettled([
    updateSetting(actor, "sla.l1_minutes", "55", 0),
    updateSetting(actor, "sla.l2_minutes", "35", 0),
  ]);
  const final = await listSettings(actor);
  const l1 = Number(final.find((r) => r.key === "sla.l1_minutes")!.value);
  const l2 = Number(final.find((r) => r.key === "sla.l2_minutes")!.value);
  expect(l2).toBeGreaterThan(l1);
  expect(changes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
});

test("LOCAL-04 · the configured reset lifetime applies to newly issued tokens", async ({ authApp: app }) => {
  const { updateSetting } = await import("../../src/server/settings-admin");
  const manager = await user(app, "manager", true);
  const sales = await user(app, "sales");
  await updateSetting({ id: manager.id, role: "manager", active: true }, "auth.reset_ttl_minutes", "15", 0);
  await app.auth.api.requestPasswordReset({ body: { email: sales.email, redirectTo: "/reset-password" } });
  const row = await app.db.verification.findFirstOrThrow({ where: { value: sales.id } });
  const lifetime = row.expiresAt.getTime() - row.createdAt.getTime();
  expect(lifetime).toBeGreaterThanOrEqual(14 * 60_000);
  expect(lifetime).toBeLessThanOrEqual(15 * 60_000 + 1000);
});

test("LOCAL-04 · the configured idle timeout applies to newly created sessions", async ({ authApp: app }) => {
  const { updateSetting } = await import("../../src/server/settings-admin");
  const manager = await user(app, "manager", true);
  const sales = await user(app, "sales");
  await updateSetting({ id: manager.id, role: "manager", active: true }, "auth.session_idle_hours", "2", 0);
  expect((await login(app, sales.email)).status).toBe(200);
  const session = await app.db.session.findFirstOrThrow({ where: { userId: sales.id } });
  expect(session.expiresAt.getTime() - session.createdAt.getTime()).toBeLessThanOrEqual(2 * 3_600_000 + 1000);
});

test("LOCAL-04 · unlisted setting names cannot be stored", async ({ authApp: app }) => {
  const { updateSetting } = await import("../../src/server/settings-admin");
  const manager = await user(app, "manager", true);
  const actor = { id: manager.id, role: "manager", active: true };
  const results = await Promise.allSettled(["unknown.setting", "constructor", "__proto__"].map((key) => updateSetting(actor, key, "123", 0)));
  const statuses = results.map((r) => r.status === "rejected" ? r.reason?.status : 200);
  expect(statuses).toEqual([400, 400, 400]);
  expect(await app.db.setting.count()).toBe(0);
});

test("LOCAL-01 follow-up · parallel confirmations consume one code without exhausting connections", async ({ authApp: app }) => {
  test.setTimeout(60_000);
  const { startEnrolment, completeEnrolment } = await import("../../src/server/mfa-enrol");
  const { requireReauthentication } = await import("../../src/server/reauth");
  const { totp } = await import("../totp");
  const manager = await user(app, "manager");
  const enrollment = await startEnrolment(manager.email, password);
  const secret = new URL(enrollment.totpURI).searchParams.get("secret")!;
  await completeEnrolment(enrollment.ticket, totp(secret));
  const session = await app.db.session.create({ data: { userId: manager.id, token: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000) } });
  const actor = { id: manager.id, sessionId: session.id, role: "manager", teamId: manager.teamId, active: true, email: manager.email, name: manager.name };
  const code = totp(secret);
  const results = await Promise.allSettled(Array.from({ length: 12 }, () => requireReauthentication(actor, code, "user.role")));
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const errors = results.flatMap((r) => r.status === "rejected" ? [{
    status: r.reason?.status, code: r.reason?.code, name: r.reason?.constructor?.name,
    transaction: /transaction/i.test(String(r.reason?.message)), timeout: /timeout|timed out|expired|closed/i.test(String(r.reason?.message)),
  }] : []);
  expect(errors.every((e) => e.status === 403 || e.status === 429), JSON.stringify(errors)).toBe(true);
});

test("LOCAL-04 · calendar edits move the SLA deadline and stale changes are rejected", async ({ authApp: app }) => {
  const { saveBusinessDays, addHoliday, calendarVersion } = await import("../../src/server/settings-admin");
  const { loadCalendar } = await import("../../src/server/sla");
  const { slaDue, zonedTime } = app.domain;
  const manager = await user(app, "manager", true);
  const sales = await user(app, "sales");
  const actor = { id: manager.id, role: "manager", active: true };
  const created = zonedTime("2027-01-03T16:50");
  expect(slaDue(created, await loadCalendar(), 30, 60).l1.toISOString()).toBe(zonedTime("2027-01-04T08:20").toISOString());
  const days = [0, 1, 2, 3, 4].map((weekday) => ({ weekday, start: "08:00", end: "18:00" }));
  await expect(saveBusinessDays({ id: sales.id, role: "sales", active: true }, days, 0)).rejects.toMatchObject({ status: 403 });
  await saveBusinessDays(actor, days, 0);
  expect(slaDue(created, await loadCalendar(), 30, 60).l1.toISOString()).toBe(zonedTime("2027-01-03T17:20").toISOString());
  await expect(addHoliday(actor, "2027-01-04", "חג לדוגמה", 0)).rejects.toMatchObject({ status: 409, code: "STALE_CALENDAR" });
  await addHoliday(actor, "2027-01-04", "חג לדוגמה", 1);
  expect(await calendarVersion()).toBe(2);
  const late = zonedTime("2027-01-03T17:50");
  expect(slaDue(late, await loadCalendar(), 30, 60).l1.toISOString()).toBe(zonedTime("2027-01-05T08:20").toISOString());
  expect(await app.db.auditEvent.count({ where: { entity: "business_calendar" } })).toBe(2);
});
