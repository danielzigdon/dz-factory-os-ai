/**
 * Refuses any database that is not a disposable local test database (BUILD-P1-REVIEW safety finding).
 * The seed truncates every application table, so it must never point at a shared or hosted database.
 */
export function assertDisposableDb(url: string): void {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error("E2E database URL is not a valid URL"); }
  if (u.protocol !== "postgresql:" && u.protocol !== "postgres:") throw new Error("E2E database URL must be a PostgreSQL URL");
  // libpq/pg honor host, hostaddr and service in the query over the hostname: refuse any such override.
  for (const k of u.searchParams.keys()) {
    if (/^(host|hostaddr|service|servicefile|options)$/i.test(k)) throw new Error(`Refusing connection-string override "${k}"`);
  }
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const name = u.pathname.replace(/^\//, "");
  const localHost = ["localhost", "127.0.0.1", "::1"].includes(host);
  const testName = /^[a-z0-9_]+_(e2e|test)(_[a-z0-9_]+)?$/.test(name);
  if (!localHost || !testName) {
    throw new Error(`Refusing to reset database "${name}" on "${host}": only local databases named *_e2e or *_test are allowed.`);
  }
}
