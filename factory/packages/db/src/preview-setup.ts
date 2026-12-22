// Preview database setup, run by the Vercel build (scripts/vercel-build.sh) before `next build`.
// Runs only for VERCEL_ENV=preview; refuses Production. Synthetic demo data only, never Priority.
// 1. prisma migrate deploy as the database owner (unpooled URL).
// 2. group roles yc_web / yc_integration and the app login role yc_web_app (password from the platform secret).
// 3. per-database grants (packages/db/sql/grants.sql).
// 4. synthetic seed (idempotent upserts), never printing a password.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, "..");

export function previewGuard(env: NodeJS.ProcessEnv): string | null {
  if (env.VERCEL_ENV === "production") return "refusing: Production is not approved";
  if (env.VERCEL_ENV !== "preview") return "skipped: not a Preview build";
  if (!(env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL)) return "skipped: no Preview database";
  if (!env.YC_WEB_DB_PASSWORD || env.YC_WEB_DB_PASSWORD.length < 24) return "refusing: YC_WEB_DB_PASSWORD missing or shorter than 24";
  if (!env.SEED_DEMO_PASSWORD || env.SEED_DEMO_PASSWORD.length < 12) return "refusing: SEED_DEMO_PASSWORD missing or shorter than 12";
  return null;
}

async function main() {
  const why = previewGuard(process.env);
  if (why) {
    console.log(`[preview-setup] ${why}`);
    if (why.startsWith("refusing")) process.exit(1);
    return;
  }
  const ownerUrl = (process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL)!;
  const env = { ...process.env, DATABASE_URL: ownerUrl };
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], { cwd: pkg, env, stdio: "inherit" });

  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    const pw = process.env.YC_WEB_DB_PASSWORD!.replace(/'/g, "''");
    await client.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yc_web') THEN CREATE ROLE yc_web NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yc_integration') THEN CREATE ROLE yc_integration NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yc_web_app') THEN CREATE ROLE yc_web_app LOGIN IN ROLE yc_web; END IF;
    END $$;`);
    await client.query(`ALTER ROLE yc_web_app LOGIN PASSWORD '${pw}'`);
    await client.query(readFileSync(path.join(pkg, "sql/grants.sql"), "utf8"));
  } finally {
    await client.end();
  }
  execFileSync("pnpm", ["exec", "tsx", "src/seed.ts"], { cwd: pkg, env, stdio: "inherit" });
  console.log("[preview-setup] done");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error("[preview-setup] failed:", e instanceof Error ? e.message : e); process.exit(1); });
}
