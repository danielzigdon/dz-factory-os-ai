import "server-only";
import { createMockAdapter } from "@yc/integration/mock";
import { runSync, SyncBusyError } from "@yc/integration/sync";
import type { Actor } from "@yc/domain";
import { audit } from "./audit";
import { authorize } from "./actor";
import { db } from "./db";
import { badRequest, conflict } from "./errors";
import { getSetting } from "./settings";

/**
 * S12 (AC4.4). The web app never writes mirror rows itself: it records a request, and the integration
 * service (`runSync`, run from the protected job tick) does the work. Mock Priority only.
 */
async function syncLease(tx: import("@yc/db").Prisma.TransactionClient) {
  const rows = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('yc:integration:sync', 0)) AS locked`;
  return !!rows[0]?.locked;
}

export async function requestSync(actor: Actor) {
  authorize(actor, "integration", "update");
  return db.$transaction(async (tx) => {
    const locked = await syncLease(tx);
    const open = await tx.syncRun.findFirst({ where: { status: { in: ["requested", "running"] } } });
    if (open) return open;
    if (!locked) throw conflict("SYNC_BUSY");
    const r = await tx.syncRun.create({ data: { trigger: "manual", status: "requested", actorId: actor.id } });
    await audit(tx, { actorId: actor.id, entity: "integration", entityId: r.id, action: "sync_requested" });
    return r;
  });
}

/** Manual retry of one failed record, under the same queue lease as the worker. */
export async function requestRetry(actor: Actor, errorId: string, now = new Date()) {
  authorize(actor, "integration", "update");
  return db.$transaction(async (tx) => {
    if (!await syncLease(tx)) throw conflict("SYNC_BUSY");
    const e = await tx.syncError.findUnique({ where: { id: errorId } });
    if (!e || e.resolvedAt) throw badRequest("NOT_FOUND");
    if (e.retryRequestedAt) throw conflict("RETRY_PENDING");
    if (e.retryCount >= (await getSetting("integration.retry_limit"))) throw conflict("RETRY_LIMIT");
    await tx.syncError.update({ where: { id: e.id }, data: { retryRequestedAt: now, retryRequestedById: actor.id } });
    const open = await tx.syncRun.findFirst({ where: { status: "requested" } });
    if (!open) await tx.syncRun.create({ data: { trigger: "retry", status: "requested", actorId: actor.id } });
    await audit(tx, { actorId: actor.id, entity: "integration", entityId: e.id, action: "retry_requested", after: { entity: e.entity, externalId: e.externalId, attempt: e.retryCount + 1 } });
  });
}

/** Called by the job tick: runs a requested sync, or a scheduled one when the interval has passed. */
export async function runIntegrationTick(now = new Date()) {
  const requested = await db.syncRun.findFirst({ where: { status: "requested" }, orderBy: { startedAt: "asc" } });
  if (!requested) {
    const last = await db.syncRun.findFirst({ where: { status: { in: ["ok", "partial", "failed"] } }, orderBy: { startedAt: "desc" } });
    const interval = (await getSetting("integration.sync_interval_minutes")) * 60_000;
    if (last && now.getTime() - last.startedAt.getTime() < interval) return { ran: false as const };
  }
  try {
    const r = await runSync(db, createMockAdapter({ asOf: now }), {
      trigger: (requested?.trigger as "manual" | "retry" | undefined) ?? "schedule", actorId: requested?.actorId ?? null, now, runId: requested?.id,
    });
    return { ran: true as const, ...r };
  } catch (e) {
    if (e instanceof SyncBusyError) return { ran: false as const };
    throw e;
  }
}

export async function integrationOverview(actor: Actor, now = new Date()) {
  authorize(actor, "integration", "read");
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const [runs, errors, recent, limit] = await Promise.all([
    db.syncRun.findMany({ orderBy: { startedAt: "desc" }, take: 20 }),
    db.syncError.findMany({ where: { resolvedAt: null }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.syncRun.findMany({ where: { startedAt: { gte: since }, status: { in: ["ok", "partial", "failed"] } }, select: { status: true } }),
    getSetting("integration.retry_limit"),
  ]);
  const ok = recent.filter((r) => r.status === "ok").length;
  return { runs, errors, retryLimit: limit, successRate: recent.length ? Math.round((ok / recent.length) * 100) : null, runs24h: recent.length };
}
