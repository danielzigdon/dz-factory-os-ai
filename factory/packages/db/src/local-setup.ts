// LOCAL-RUN-01: database setup for a single-user install on the owner's own computer (real data, no demo content).
// Runs migrations, role permissions and default settings, and creates the one owner account. Idempotent.
// Refuses to run on Vercel or without YC_LOCAL_MODE=1, and never prints the owner password.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "better-auth/crypto";
import { applyBaseData } from "./base-data";
import { createDb } from "./index";

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function localGuard(env: NodeJS.ProcessEnv): string | null {
  if (env.VERCEL || env.VERCEL_ENV) return "refusing: local setup never runs on Vercel";
  if (env.YC_LOCAL_MODE !== "1") return "refusing: YC_LOCAL_MODE=1 is required";
  if (!env.DATABASE_URL) return "refusing: DATABASE_URL is required";
  const host = new URL(env.DATABASE_URL).hostname;
  if (!["localhost", "127.0.0.1", "::1", ""].includes(host)) return "refusing: the local database must be on this computer";
  if (!env.LOCAL_OWNER_EMAIL || !/^[^@\s]+@[^@\s]+$/.test(env.LOCAL_OWNER_EMAIL)) return "refusing: LOCAL_OWNER_EMAIL is required";
  if (!env.LOCAL_OWNER_PASSWORD || env.LOCAL_OWNER_PASSWORD.length < 24) return "refusing: LOCAL_OWNER_PASSWORD missing or shorter than 24";
  return null;
}

async function main() {
  const why = localGuard(process.env);
  if (why) { console.error(`[local-setup] ${why}`); process.exit(1); }
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], { cwd: pkg, stdio: "inherit", env: process.env });
  const db = createDb();
  try {
    await applyBaseData(db);
    const email = process.env.LOCAL_OWNER_EMAIL!.toLowerCase();
    const user = await db.user.upsert({ where: { email }, update: {},
      create: { email, name: process.env.LOCAL_OWNER_NAME ?? "בעלים", role: "manager", teamId: "sales", emailVerified: true } });
    if (!(await db.account.findFirst({ where: { userId: user.id, providerId: "credential" } }))) {
      await db.account.create({ data: { userId: user.id, accountId: user.id, providerId: "credential", password: await hashPassword(process.env.LOCAL_OWNER_PASSWORD!) } });
    }
    console.log("[local-setup] done");
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => { console.error("[local-setup] failed:", e instanceof Error ? e.message : e); process.exit(1); });
}
