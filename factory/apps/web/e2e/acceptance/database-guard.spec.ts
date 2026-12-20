// No connection is opened. Exercise the same guard used by the E2E seed.
import { test, expect } from "@playwright/test";
import { assertDisposableDb } from "../db-guard";

test("BUILD-P1-REVIEW · the E2E guard rejects connection-string host overrides", () => {
  expect(() => assertDisposableDb("postgresql://yc@127.0.0.1/yc_e2e")).not.toThrow();
  expect(() => assertDisposableDb("postgresql://yc@remote.invalid/yc_e2e")).toThrow();
  expect(() => assertDisposableDb("postgresql://yc@127.0.0.1/production")).toThrow();
  // The PostgreSQL driver honors the query host in preference to the URL hostname.
  // A seed must never be able to connect to a non-local host.
  expect(() => assertDisposableDb("postgresql://yc@localhost/yc_e2e?host=remote.invalid")).toThrow();
});

test("BUILD-P1-REVIEW · the E2E guard accepts only PostgreSQL URLs", () => {
  expect(() => assertDisposableDb("https://localhost/yc_e2e")).toThrow();
});
