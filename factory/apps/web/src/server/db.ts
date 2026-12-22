import "server-only";
import { createDb, type PrismaClient } from "@yc/db";
import { webDatabaseUrl } from "./db-url";

const g = globalThis as unknown as { __ycDb?: PrismaClient };
// During `next build` no database is needed; the client never connects until a query runs.
export const db: PrismaClient = g.__ycDb ?? (g.__ycDb = createDb(webDatabaseUrl(process.env)));
