# Yuval Control (DZ Factory OS) — Build Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a working, protected, synthetic-data version of Yuval Control that implements the approved spec end to end (S01–S12 plus the floor screens), in the sprint order of doc 05.

**Architecture:** pnpm monorepo at `factory/`: `apps/web` (Next.js, RTL, server-side RBAC + DTO), `apps/integration` (Node worker: pg-boss jobs, SLA scheduler, **Priority mock adapter only**), `packages/domain` (pure logic: normalization, dedup, state machines, SLA, pricing; no DB/UI), `packages/db` (Prisma schema, migrations, seed). Postgres 16 locally; the existing `prototypes/design-01` stays untouched as the design reference.

**Tech Stack:** versions locked in doc 04 (Node 22, pnpm 10, Next 16.4.6, React 19.3.0, TS 5.9.3, Tailwind 4.3.3, Prisma 7.10.0 + adapter-pg, Better Auth 1.7.7, Zod 4.6.6, pg-boss 12.37.1, Vitest 5.0.4, Playwright 1.64.0, pino 10.4.0). Any version bump must clear `pnpm audit --prod` High/Critical.

**Spec:** `docs/26-factory-os-full-spec-review.md` (v0.5), `docs/00-spec-v11.md`, amendments `docs/08-approved-amendments.md` (A-01..A-09), data model `docs/03-data-model.md`, sprint ACs `docs/05-sprint-plan.md`, test cases `docs/10-test-cases.md`, customers screen `docs/25-control-customers-spec.md`, design contract `docs/12-dark-design-contract.md`.

**Authority:** Daniel, 2026-12-20: "רוצה גרסה מוכנה עם הכול לפי האפיון", Claude and ChatGPT work alone. This lifts "do not start Sprint 1". It does **not** lift: Priority connection, real data, Production, Vercel protection, secrets in repo.

## Global Constraints

- Synthetic data only; every seeded name ends with `(דמו)`; no real customer, price, business ID or contact.
- Priority: **mock adapter only** (`PRIORITY_MODE=mock`, the only accepted value). No code path issues POST/PATCH/DELETE to a Priority host (AC4.5, enforced by a test that greps the built bundle).
- Every state change and permission change writes one `audit_events` row (doc 05 DoD).
- Every Server Action / Route Handler starts with `authorize(user, resource, action, record?)`; responses pass through a DTO that strips `cost`, `margin`, `estimated_cost`, `supplier_price` for roles without `cost:read`/`margin:read` (A-02, TC-AUTH-11).
- Defaults marked `[ברירת מחדל]` in A-02/A-09 are used as-is and stored in `settings` so Daniel can change them later: invitation 72h, reset 30m, lock 5 fails/15m → 15m, session idle 8h / max 12h, SLA L1 30m / L2 60m, `sla_auto_transfer=false`.
- Open business questions (Q-02/03/18, Q-04/07/09, Q-05/06/12/15) are **not guessed**: features that depend on them ship behind a setting with a neutral default and a visible "ממתין להחלטה" label.
- RTL Hebrew UI; dark design contract (doc 12); responsive at 320/390/768/1440; axe 0 serious violations.
- Definition of Done per task: `pnpm -r lint`, `pnpm -r typecheck`, `pnpm -r test` pass; domain coverage ≥ 90%; `pnpm audit --prod` no High/Critical.
- Work only on branch `claude/new-session-31hftf`; no force-push; no merge to main.

## Review Focus

- Concurrent intake of the same channel message (TC-DUP-11): exactly one lead; covered by a DB unique on `source_event_id` + test in Task 4.
- Deactivated user mid-session (TC-AUTH-08): next request 401, leads move to "ללא אחראי"; test in Task 3.
- Field leakage through nested JSON (TC-AUTH-11): recursive key scan over every GET route for sales/deputy; test in Task 3.
- Hebrew/RTL input with mixed digits, dashes and spaces in phone/business ID; normalization tests in Task 2.
- Clock/timezone: SLA counted in business hours in `Asia/Jerusalem` across DST change; test in Phase 2.

## Collaboration (Claude ↔ ChatGPT)

- Claude implements tasks in order and marks each `READY_FOR_REVIEW` in CLAUDE.md with SHA and check output.
- ChatGPT, in parallel and only in its own paths: (a) reviews each task's diff against the ACs and marks `VERIFIED` or files findings; (b) writes acceptance E2E specs from doc 10 under `factory/apps/web/e2e/acceptance/` (one file per TC group), which Claude's implementation must turn green; (c) checks Vercel status for each pushed SHA.
- Neither agent edits the other's in-progress files. Conflicts in CLAUDE.md are resolved by keeping both entries.

---

## Phase 1 — Sprint 1: foundation, auth, RBAC, intake, dedup, assignment (AC1.1–AC1.7)

### Task 1: Monorepo scaffold + local Postgres + CI scripts

**Files:**
- Create: `factory/package.json`, `factory/pnpm-workspace.yaml`, `factory/tsconfig.base.json`, `factory/eslint.config.mjs`, `factory/.env.example`, `factory/scripts/db-local.sh`
- Create: `factory/apps/web` (Next 16.4.6 app router, Tailwind 4, `lang="he" dir="rtl"`), `factory/apps/integration/src/index.ts`, `factory/packages/domain/src/index.ts`, `factory/packages/db/prisma/schema.prisma`

**Interfaces:**
- Produces: workspace names `@yc/web`, `@yc/integration`, `@yc/domain`, `@yc/db`; root scripts `lint`, `typecheck`, `test`, `build`, `db:up`, `db:migrate`, `db:seed`.

- [ ] Step 1: Scaffold workspace with exact versions from doc 04; `DATABASE_URL` only from env.
- [ ] Step 2: `scripts/db-local.sh` starts a local Postgres 16 cluster on port 5433 under `factory/.pgdata` (gitignored).
- [ ] Step 3: Verify `pnpm install && pnpm -r build && pnpm -r typecheck && pnpm -r lint` exit 0 (AC1.1).
- [ ] Step 4: Commit `feat(factory): scaffold monorepo (Sprint 1 T1)`.

### Task 2: Domain — normalization and dedup rules (A-01)

**Files:** `factory/packages/domain/src/normalize.ts`, `dedup.ts`, tests `*.test.ts`

**Interfaces:**
- Produces: `normalizeBusinessId(raw: string): { valid: string | null; raw: string }`, `normalizePhone(raw: string): string | null` (E.164 +972), `normalizeEmail(raw: string): string | null`, `matchLead(input: NormalizedLead, existing: MatchIndex): MatchResult` where `MatchResult = { customerMatch: 'exact'|'suspected'|'none'; customerId: string|null; duplicates: {rule:'business_id'|'phone'|'email'; leadId?: string; customerId?: string}[] }`.

- [ ] Step 1: Tests with doc 10 values: `51-612345-2` → `516123452` valid; `516123453` → valid null, raw kept; `050-123-4567` → `+972501234567`; ` Info@Acme.co.il ` → `info@acme.co.il`; M1 exact never sets `customerId` automatically (stays null until a human links); M3 suspected leaves `customerId` null; M4 none.
- [ ] Step 2: Implement; run `pnpm --filter @yc/domain test --coverage` ≥ 90%.
- [ ] Step 3: Commit.

### Task 3: Schema, auth and RBAC (A-02, A-07)

**Files:** `factory/packages/db/prisma/schema.prisma` (tables of doc 03 needed for Sprint 1: users, Better Auth tables, user_invitations, login_attempts, roles_permissions, customers, customer_contacts, leads, lead_duplicates, interactions, activities_tasks, audit_events, settings), `factory/packages/db/src/seed.ts`, `factory/apps/web/src/server/auth.ts`, `authorize.ts`, `dto.ts`, `audit.ts`; tests in `factory/apps/web/src/server/__tests__/`.

**Interfaces:**
- Produces: `authorize(user: SessionUser, resource: Resource, action: Action, record?: { ownerId?: string; teamId?: string }): void` (throws `ForbiddenError` → 403), `toDto<T>(entity: T, perms: PermissionSet): Dto<T>`, `audit(tx, { actorId, entity, entityId, action, before?, after? })`.

- [ ] Step 1: Tests: TC-AUTH-01 (sign-up 4xx), 02/13 (no session without TOTP for MFA roles), 03 (expired/used invite rejected), 07 (6th attempt blocked), 08 (deactivation → 401, sessions 0, leads unassigned), 10 (full role×resource×action matrix 403 via direct server call), 11 (recursive key scan), 12 (deputy denials).
- [ ] Step 2: `prisma migrate dev` on empty local DB; `migrate reset` repeatable (AC1.2).
- [ ] Step 3: Implement Better Auth (`disableSignUp: true`, twoFactor plugin), roles from A-02/A-07, settings defaults above.
- [ ] Step 4: Tests green; commit.

### Task 4: Intake API + dedup persistence (AC1.3, AC1.6)

**Files:** `factory/apps/web/src/app/api/intake/route.ts`, `factory/apps/web/src/server/intake.ts`, tests.

- [ ] Step 1: Tests: missing/invalid HMAC → 401; >N req/min per source → 429; TC-DUP-01..06, 09, 11 against the DB (11: two parallel identical requests → one lead).
- [ ] Step 2: Implement HMAC-SHA256 over raw body with `INTAKE_HMAC_SECRET` (env, never committed); idempotency on `(source, source_event_id)` unique.
- [ ] Step 3: Green; commit.

### Task 5: Inbox, assignment, merge UI (S02, AC1.7, TC-DUP-07/08/10)

**Files:** `factory/apps/web/src/app/(app)/leads/**`, server actions `assignLead`, `mergeLeads`, `qualifyLead`.

- [ ] Step 1: Tests: assignment sets `original_owner_id`, status `ASSIGNED`, one audit row; Playwright ≤ 3 clicks from inbox; merge moves all 6 child records in one transaction, A → MERGED; merge without `leads:merge` → 403; QUALIFIED blocked until manual customer search logged.
- [ ] Step 2: Implement screens following design-01 S02 layout and doc 12 tokens.
- [ ] Step 3: Green; commit; mark Phase 1 `READY_FOR_REVIEW`.

## Phase 2 — Sprint 2: tasks, absence/delegation, SLA, notifications, CRM dashboard (AC2.1–AC2.6)
Detailed into tasks when Phase 1 is VERIFIED. Domain: `sla.ts` (business-hours clock from `business_calendar`, Asia/Jerusalem), worker jobs with `UNIQUE(lead_id,level,cycle)` so 2 workers never double-fire; dashboard p95 < 1.5 s with 10,000 seeded leads. Q-02/03/18 use stored defaults with a "ממתין להחלטה" label.

## Phase 3 — Sprint 3: opportunities, internal quotes, versions, approvals (AC3.1–AC3.6)
`quote_versions` locked by DB trigger; state machines property-tested; pricing engine deterministic with synthetic price table only (Q-04/07/09 pending → table marked synthetic); `SYNCED` impossible without `link_verified_at` (DB CHECK).

## Phase 4 — Sprint 4: read mirror via mock Priority, S03–S12 screens, reports (AC4.1–AC4.8)
Mock adapter serves deterministic synthetic customers/orders/work orders/shipments/invoices; sync idempotent by hash; S12 sync center; bundle scan test proves no write path.

## Phase 5 — Floor and stock screens from doc 26 §5–6 (scan station, stock, quality, TV board)
Synthetic only; scanning per SCAN-01 worksheet (doc 27) with TC-SCAN-01..15 and TC-RCV-01..06.

## Phase 6 — Hardening and delivery
Full Playwright + axe at 320/390/768/1440, `pnpm audit --prod` clean, Lighthouse, protected Vercel Preview for the new app (needs a hosted Postgres; provisioning a database is an account action and is raised with Daniel at that point), handoff doc.
