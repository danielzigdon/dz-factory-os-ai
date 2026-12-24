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

/**
 * Optional one-time invitation so a person can choose their own Preview password. The platform holds only the
 * token's SHA-256 (PREVIEW_INVITE_HASH); the raw token never reaches the build, its logs or the repository.
 */
export function inviteRequest(env: NodeJS.ProcessEnv): { hash: string; email: string } | null {
  const hash = (env.PREVIEW_INVITE_HASH ?? "").trim().toLowerCase();
  const email = (env.PREVIEW_INVITE_EMAIL ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash) || !/^[^@\s]+@demo\.test$/.test(email)) return null;
  return { hash, email };
}

async function previewInvitation(url: string, env: NodeJS.ProcessEnv) {
  const req = inviteRequest(env);
  if (!req) return;
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM user_invitations WHERE token_hash = $1 UNION ALL SELECT 1 FROM users WHERE email = $2", [req.hash, req.email]);
    if (exists.rowCount) return console.log("[preview-setup] invitation already used or present");
    await client.query(
      `INSERT INTO user_invitations (id, email, role, token_hash, invited_by, expires_at)
       SELECT gen_random_uuid(), $1, 'manager', $2, id, now() + interval '24 hours' FROM users WHERE email = 'admin@demo.test'`,
      [req.email, req.hash],
    );
    console.log("[preview-setup] invitation ready (24h, manager role)");
  } finally {
    await client.end();
  }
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
  await previewInvitation(ownerUrl, process.env);
  console.log("[preview-setup] done");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error("[preview-setup] failed:", e instanceof Error ? e.message : e); process.exit(1); });
}
