import "server-only";
import { db } from "./db";

/**
 * Fixed-window limiter stored in Postgres, so it holds across server instances.
 * Count and insert run in one transaction under a per-key advisory lock, so concurrent
 * requests cannot all pass the count before any of them inserts (BUILD-P1-REVIEW, AC1.6).
 */
export async function hitRateLimit(key: string, limit: number, windowMs = 60_000, now = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - windowMs);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    const count = await tx.rateLimitHit.count({ where: { key, at: { gte: since } } });
    if (count >= limit) return false;
    await tx.rateLimitHit.create({ data: { key, at: now } });
    return true;
  });
}
