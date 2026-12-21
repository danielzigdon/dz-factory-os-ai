import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { symmetricDecrypt } from "better-auth/crypto";
import { createDb } from "@yc/db";
import { PASSWORD } from "./fixtures";

// LOCAL-02 in the browser: request → sealed local outbox → reset screen → sign in with the new password.
const DB = process.env.E2E_DATABASE_URL ?? "postgresql://yc:yc@localhost:5433/yc_e2e";
const SECRET = "e2e-only-synthetic-secret-not-for-use-anywhere-0123456789";
const EMAIL = "reset@e2e.test";
const NEW_PASSWORD = "Browser-Reset-Pass-2026";

async function latestLink() {
  const db = createDb(DB);
  try {
    const user = await db.user.findUniqueOrThrow({ where: { email: EMAIL } });
    const note = await db.notification.findFirstOrThrow({ where: { userId: user.id, channel: "outbox" }, orderBy: { dueAt: "desc" } });
    expect(note.body.startsWith("enc:v1:")).toBe(true); // never in clear
    return symmetricDecrypt({ key: SECRET, data: note.body.slice("enc:v1:".length) });
  } finally { await db.$disconnect(); }
}

async function requestReset(page: Page, email: string) {
  await page.goto("/login");
  await page.getByRole("link", { name: "שכחתי סיסמה" }).click();
  await expect(page.getByRole("heading", { name: "איפוס סיסמה" })).toBeVisible();
  await page.getByLabel("אימייל").fill(email);
  await page.getByRole("button", { name: "שליחת קישור לאיפוס" }).click();
  return page.locator("main").getByRole("status").textContent();
}

test.describe.serial("LOCAL-02 password reset", () => {
  test.beforeEach(async ({ page }) => { await page.context().setExtraHTTPHeaders({ "x-forwarded-for": "192.0.2.31" }); });

  test("known and unknown addresses get the same answer; the link resets once and signs in", async ({ page }) => {
    const known = await requestReset(page, EMAIL);
    const unknown = await requestReset(page, "nobody@e2e.test");
    expect(known).toBe(unknown);
    const a = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(a.violations.filter((v) => ["serious", "critical"].includes(v.impact ?? ""))).toEqual([]);

    const link = await latestLink();
    expect(new URL(link).pathname).toBe("/reset-password"); // the token is only in the #fragment
    expect(new URL(link).search).toBe("");
    const seen: string[] = [];
    page.on("request", (r) => seen.push(r.url()));
    await page.goto(link);
    await expect(page.getByLabel("סיסמה חדשה (12 תווים לפחות)")).toBeVisible();
    expect(page.url()).not.toContain("token"); // dropped from the address bar once read
    await page.getByLabel("סיסמה חדשה (12 תווים לפחות)").fill(NEW_PASSWORD);
    await page.getByLabel("אימות הסיסמה").fill(NEW_PASSWORD + "x");
    await page.getByRole("button", { name: "שמירת הסיסמה" }).click();
    await expect(page.locator("main").getByRole("alert")).toContainText("הסיסמאות אינן זהות");
    // Password fields are cleared after a failed attempt; type both again.
    await page.getByLabel("סיסמה חדשה (12 תווים לפחות)").fill(NEW_PASSWORD);
    await page.getByLabel("אימות הסיסמה").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "שמירת הסיסמה" }).click();
    await expect(page.locator("main").getByRole("status")).toContainText("הסיסמה הוחלפה");

    await page.getByLabel("אימייל").fill(EMAIL);
    await page.getByLabel("סיסמה").fill(PASSWORD);
    await page.getByRole("button", { name: "כניסה" }).click();
    await expect(page.locator("main").getByRole("alert")).toContainText("פרטי הכניסה שגויים");
    await expect(page.getByLabel("אימייל")).toHaveValue(EMAIL); // kept after a failed attempt
    await page.getByLabel("סיסמה").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "כניסה" }).click();
    await page.waitForURL((u) => u.pathname !== "/login");

    const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token")!;
    expect(seen.filter((u) => u.includes(token))).toEqual([]); // no request URL ever carried the token

    // The same link a second time is refused on submit, with a way to ask for a new one.
    await page.context().clearCookies();
    await page.goto("/login"); // leave the page so the fragment navigation reloads
    await page.goto(link);
    await page.getByLabel("סיסמה חדשה (12 תווים לפחות)").fill(NEW_PASSWORD + "2");
    await page.getByLabel("אימות הסיסמה").fill(NEW_PASSWORD + "2");
    await page.getByRole("button", { name: "שמירת הסיסמה" }).click();
    await expect(page.locator("main").getByRole("alert")).toContainText("הקישור אינו בתוקף");
    await expect(page.getByRole("link", { name: "בקשת קישור חדש" })).toBeVisible();
  });

  test("reset screens fit at 320 px", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    for (const path of ["/forgot-password", "/reset-password#token=x"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true);
    }
  });
});
