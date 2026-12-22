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
