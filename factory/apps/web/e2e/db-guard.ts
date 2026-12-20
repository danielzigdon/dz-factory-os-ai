/**
 * Refuses any database that is not a disposable local test database (BUILD-P1-REVIEW safety finding).
 * The seed truncates every application table, so it must never point at a shared or hosted database.
 */
export function assertDisposableDb(url: string): void {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error("E2E database URL is not a valid URL"); }
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const name = u.pathname.replace(/^\//, "");
  const localHost = ["localhost", "127.0.0.1", "::1"].includes(host);
  const testName = /^[a-z0-9_]+_(e2e|test)(_[a-z0-9_]+)?$/.test(name);
  if (!localHost || !testName) {
    throw new Error(`Refusing to reset database "${name}" on "${host}": only local databases named *_e2e or *_test are allowed.`);
  }
}
