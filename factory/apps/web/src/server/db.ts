import "server-only";
import { createDb, type PrismaClient } from "@yc/db";

const g = globalThis as unknown as { __ycDb?: PrismaClient };
export const db: PrismaClient = g.__ycDb ?? (g.__ycDb = createDb());
