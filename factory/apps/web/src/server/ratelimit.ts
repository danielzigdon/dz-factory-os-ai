import "server-only";
import { db } from "./db";

/** Fixed-window limiter stored in Postgres, so it holds across server instances. */
export async function hitRateLimit(key: string, limit: number, windowMs = 60_000, now = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - windowMs);
  const count = await db.rateLimitHit.count({ where: { key, at: { gte: since } } });
  if (count >= limit) return false;
  await db.rateLimitHit.create({ data: { key, at: now } });
  return true;
}
