import { defineConfig } from "@playwright/test";

// Uses the Chromium preinstalled in the environment (PLAYWRIGHT_BROWSERS_PATH) instead of downloading one.
const executablePath = process.env.PW_CHROMIUM ?? "/opt/pw-browsers/chromium";

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  workers: 4,
  reporter: [["list"], ["json", { outputFile: "test-results/results.json" }]],
  use: {
    baseURL: "http://localhost:3100",
    locale: "he-IL",
    timezoneId: "Asia/Jerusalem",
    colorScheme: "dark",
    // Fail-closed default role is "sales" (CONTROL-QA-01 P0-2); suites that exercise the manager view opt in explicitly.
    storageState: { cookies: [{ name: "yc_role", value: "manager", domain: "localhost", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" }], origins: [] },
    launchOptions: { executablePath },
  },
  webServer: { command: "npm run start", url: "http://localhost:3100/s01", reuseExistingServer: true, timeout: 60_000 },
});
