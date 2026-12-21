import { defineConfig } from "@playwright/test";

const PORT = 3210;
const DB = process.env.E2E_DATABASE_URL ?? "postgresql://yc:yc@localhost:5433/yc_e2e";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: { baseURL: `http://localhost:${PORT}`, locale: "he-IL", timezoneId: "Asia/Jerusalem", trace: "off",
    // Optional: a preinstalled Chromium (CI images, sandboxes) instead of the Playwright download.
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      // LOCAL-06: the app runs as the least-privilege web role; seeding (global setup) uses the schema owner.
      DATABASE_URL: DB.replace(/\/\/[^@]+@/, "//yc_web_local:yc_web_local@"),
      BETTER_AUTH_URL: `http://localhost:${PORT}`,
      BETTER_AUTH_SECRET: "e2e-only-synthetic-secret-not-for-use-anywhere-0123456789",
      INTAKE_HMAC_SECRET: "e2e-only-intake-secret",
      PRIORITY_MODE: "mock",
      // LOCAL-26: the harness sets X-Forwarded-For per user, standing in for a trusted proxy.
      TRUSTED_IP_HEADER: "x-forwarded-for",
    },
  },
});
