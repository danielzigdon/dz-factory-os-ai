import "server-only";
import { createDb, type PrismaClient } from "@yc/db";

const g = globalThis as unknown as { __ycDb?: PrismaClient };
// During `next build` no database is needed; the client never connects until a query runs.
const url = process.env.DATABASE_URL ?? (process.env.NEXT_PHASE === "phase-production-build" ? "postgresql://build-only@localhost:1/none" : undefined);
export const db: PrismaClient = g.__ycDb ?? (g.__ycDb = createDb(url));
