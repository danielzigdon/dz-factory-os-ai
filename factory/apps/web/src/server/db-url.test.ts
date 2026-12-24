import { describe, expect, it } from "vitest";
import { configuredBaseUrl, isLoopbackHost, localSingleUser, mfaEnforced, previewDemoLogin, webDatabaseUrl } from "./db-url";

const NEON = "postgresql://owner:secret@ep-x-pooler.example.test/neondb?sslmode=require";

describe("Preview database wiring", () => {
  it("connects as the least-privilege app role only on Preview with the secret", () => {
    const u = new URL(webDatabaseUrl({ DATABASE_URL: NEON, VERCEL_ENV: "preview", YC_WEB_DB_PASSWORD: "p".repeat(32) } as never)!);
    expect(u.username).toBe("yc_web_app");
    expect(u.hostname).toBe("ep-x-pooler.example.test");
    expect(u.searchParams.get("sslmode")).toBe("require");
    expect(webDatabaseUrl({ DATABASE_URL: NEON, VERCEL_ENV: "production", YC_WEB_DB_PASSWORD: "x" } as never)).toBe(NEON);
    expect(webDatabaseUrl({ DATABASE_URL: NEON } as never)).toBe(NEON);
    expect(webDatabaseUrl({ NEXT_PHASE: "phase-production-build" } as never)).toContain("build-only");
  });

  it("uses the platform branch URL only on Preview when no origin is configured", () => {
    expect(configuredBaseUrl({ BETTER_AUTH_URL: "https://set.example.test" } as never)).toBe("https://set.example.test");
    expect(configuredBaseUrl({ VERCEL_ENV: "preview", VERCEL_BRANCH_URL: "b.vercel.app" } as never)).toBe("https://b.vercel.app");
    expect(configuredBaseUrl({ VERCEL_ENV: "production", VERCEL_BRANCH_URL: "b.vercel.app" } as never)).toBe("");
  });

  it("one-click demo login and the MFA exemption exist only on a Preview that opts in", () => {
    const on = { VERCEL_ENV: "preview", PREVIEW_DEMO_LOGIN: "1", SEED_DEMO_PASSWORD: "d".repeat(16) };
    expect(previewDemoLogin(on as never)).toBe(true);
    expect(previewDemoLogin({ ...on, VERCEL_ENV: "production" } as never)).toBe(false);
    expect(previewDemoLogin({ ...on, PREVIEW_DEMO_LOGIN: undefined } as never)).toBe(false);
    expect(previewDemoLogin({ ...on, SEED_DEMO_PASSWORD: undefined } as never)).toBe(false);
    expect(mfaEnforced(true, on as never)).toBe(false);
    expect(mfaEnforced(true, { ...on, VERCEL_ENV: "production" } as never)).toBe(true);
    expect(mfaEnforced(false, {} as never)).toBe(false);
  });
});

describe("LOCAL-RUN-01 local single-user mode", () => {
  const local = { YC_LOCAL_MODE: "1", LOCAL_OWNER_EMAIL: "owner@yuval.local", LOCAL_OWNER_PASSWORD: "x".repeat(24) } as unknown as NodeJS.ProcessEnv;
  it("needs the flag, an owner and a long password, and never applies on Vercel", () => {
    expect(localSingleUser(local)).toBe(true);
    expect(localSingleUser({ ...local, YC_LOCAL_MODE: "0" })).toBe(false);
    expect(localSingleUser({ ...local, LOCAL_OWNER_PASSWORD: "short" })).toBe(false);
    expect(localSingleUser({ ...local, VERCEL: "1" })).toBe(false);
    expect(localSingleUser({ ...local, VERCEL_ENV: "production" })).toBe(false);
  });
  it("skips MFA only in that mode, and accepts only loopback hosts", () => {
    expect(mfaEnforced(true, local)).toBe(false);
    expect(mfaEnforced(true, {} as NodeJS.ProcessEnv)).toBe(true);
    for (const h of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "localhost"]) expect(isLoopbackHost(h), h).toBe(true);
    for (const h of ["192.168.1.5:3000", "localhost.evil.test", "", null]) expect(isLoopbackHost(h), String(h)).toBe(false);
  });
});
