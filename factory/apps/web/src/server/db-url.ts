// Which connection the web app uses. On a Vercel Preview with the app role secret set, the app connects as the
// least-privilege login yc_web_app (member of yc_web, see packages/db/sql/grants.sql) instead of the database owner.
export function webDatabaseUrl(env: NodeJS.ProcessEnv): string | undefined {
  const base = env.DATABASE_URL;
  if (!base) return env.NEXT_PHASE === "phase-production-build" ? "postgresql://build-only@localhost:1/none" : undefined;
  if (env.VERCEL_ENV !== "preview" || !env.YC_WEB_DB_PASSWORD) return base;
  const u = new URL(base);
  u.username = "yc_web_app";
  u.password = env.YC_WEB_DB_PASSWORD;
  return u.toString();
}

/** The configured app origin. On a Vercel Preview without BETTER_AUTH_URL, the platform's stable branch URL. */
export function configuredBaseUrl(env: NodeJS.ProcessEnv): string {
  const set = (env.BETTER_AUTH_URL ?? "").trim();
  if (set) return set;
  if (env.VERCEL_ENV === "preview" && env.VERCEL_BRANCH_URL) return `https://${env.VERCEL_BRANCH_URL}`;
  return "";
}

/**
 * One-click demo sign-in, asked for by Daniel on 2026-12-24. Only on a Vercel Preview (behind Vercel Authentication,
 * synthetic data) and only when PREVIEW_DEMO_LOGIN=1. Production and local builds never enable it.
 */
export function previewDemoLogin(env: NodeJS.ProcessEnv): boolean {
  return env.VERCEL_ENV === "preview" && env.PREVIEW_DEMO_LOGIN === "1" && !!env.SEED_DEMO_PASSWORD;
}

/**
 * LOCAL-RUN-01: a single-user install on the owner's own computer (asked for by Daniel on 2026-12-24). The server
 * listens on 127.0.0.1 only, never on Vercel, and the one owner account signs in with one click.
 */
export function localSingleUser(env: NodeJS.ProcessEnv): boolean {
  return env.YC_LOCAL_MODE === "1" && !env.VERCEL && !env.VERCEL_ENV && !!env.LOCAL_OWNER_EMAIL && (env.LOCAL_OWNER_PASSWORD ?? "").length >= 24;
}

/** True only for a request addressed to this computer itself. */
export function isLoopbackHost(host: string | null): boolean {
  const h = (host ?? "").toLowerCase().replace(/:\d+$/, "");
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
}

/** MFA applies to MFA roles, except in the Preview demo mode and the local single-user install above. */
export function mfaEnforced(roleNeedsMfa: boolean, env: NodeJS.ProcessEnv): boolean {
  return roleNeedsMfa && !previewDemoLogin(env) && !localSingleUser(env);
}
