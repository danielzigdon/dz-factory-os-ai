// LOCAL-24: interface audit beyond the per-screen tests. Chromium only (the only installed browser); real devices,
// screen readers and other browsers stay with the field check.
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { PASSWORD } from "./fixtures";

let ip = 30;
async function login(page: Page, email: string) {
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `192.0.2.${ip++}` });
  await page.goto("/login");
  await page.getByLabel("אימייל").fill(email);
  await page.getByLabel("סיסמה").fill(PASSWORD);
  await page.getByRole("button", { name: "כניסה" }).click();
  await page.waitForURL((url) => url.pathname !== "/login");
}
const axe = async (page: Page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations;
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test.describe.serial("LOCAL-24 interface audit", () => {
  test("every screen is Hebrew right-to-left, and screens not covered elsewhere pass axe", async ({ page }) => {
    for (const path of ["/login", "/forgot-password", "/invite", "/reset-password"]) {
      await page.goto(path);
      expect(await page.evaluate(() => [document.documentElement.lang, document.documentElement.dir]), path).toEqual(["he", "rtl"]);
      expect(await axe(page), path).toEqual([]);
    }
    await login(page, "warehouse@e2e.test");
    for (const path of ["/stock", "/assistant", "/floor"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.dir), path).toBe("rtl");
      expect(await axe(page), path).toEqual([]);
    }
    const trace = page.getByRole("link", { name: /מעקב/ }).first();
    if (await trace.count()) {
      await trace.click();
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await axe(page), "lot trace").toEqual([]);
    }
  });

  test("keyboard: skip link first, then every control shows a visible focus ring", async ({ page }) => {
    await login(page, "floor@e2e.test");
    await page.goto("/floor");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "דילוג לתוכן" });
    await expect(skip).toBeFocused();
    await skip.press("Enter");
    await expect(page).toHaveURL(/#main$/);
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      const ring = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return "none";
        const s = getComputedStyle(el);
        return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2 ? "ring" : s.boxShadow !== "none" ? "ring" : `${el.tagName}:${s.outlineStyle}`;
      });
      if (ring === "none") { expect(i, "controls reached before the end of the page").toBeGreaterThanOrEqual(3); break; } // end of the tab order
      expect(ring, `focus ${i}`).toBe("ring");
    }
  });

  test("text at 200% keeps the main screens readable without sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(page, "warehouse@e2e.test");
    for (const path of ["/stock", "/floor", "/assistant"]) {
      await page.goto(path);
      await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await noOverflow(page), path).toBe(true);
    }
  });

  test("permission and empty states: Hebrew not-found for a screen outside the role and for a missing record", async ({ page }) => {
    await login(page, "warehouse@e2e.test");
    for (const path of ["/reports", "/costs", "/users", "/stock/lot/00000000-0000-4000-8000-000000000000"]) {
      const r = await page.goto(path);
      expect(r?.status(), path).toBe(404);
      await expect(page.getByRole("heading", { name: "הדף לא נמצא" })).toBeVisible();
    }
    expect((await page.request.get("/api/attachments/00000000-0000-4000-8000-000000000000")).status()).toBe(403);
  });

  test("TV board: minimal payload, never cached, stale and denied states clear old data", async ({ page }) => {
    await login(page, "tv@e2e.test");
    const res = await page.request.get("/api/board");
    expect(res.status()).toBe(200);
    expect(res.headers()["cache-control"]).toContain("no-store");
    const body = await res.json() as { units: Record<string, unknown>[]; fetchedAt: string };
    expect(Object.keys(body).sort()).toEqual(["fetchedAt", "units"]);
    for (const u of body.units) expect(Object.keys(u).sort()).toEqual(["label", "state", "station"]);
    expect(JSON.stringify(body)).not.toMatch(/@|₪|customer|price|לקוח/);
    expect((await res.body()).length).toBeLessThan(50_000);
    await page.goto("/board");
    await expect(page.getByRole("status")).toContainText("עדכון אחרון");
    expect(await axe(page)).toEqual([]);
    // Source down: the board says so and hides the old units instead of showing them as current.
    await page.route("**/api/board", (r) => r.fulfill({ status: 503, body: "{}" }));
    await page.reload();
    await expect(page.getByRole("status")).toContainText("הנתונים אינם עדכניים");
    await expect(page.locator("article")).toHaveCount(0);
    // Permission gone: nothing from the earlier answer stays on screen.
    await page.route("**/api/board", (r) => r.fulfill({ status: 401, body: "{}" }));
    await page.reload();
    await expect(page.getByRole("status")).toHaveText("ההרשאה פגה.");
    await expect(page.locator("article")).toHaveCount(0);
  });

  test("cache privacy: app pages are not stored, and after sign-out Back shows no protected data", async ({ page }) => {
    await login(page, "floor@e2e.test");
    const r = await page.goto("/floor");
    expect(r?.headers()["cache-control"] ?? "").toMatch(/no-store|private/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "התנתקות" }).click();
    await page.waitForURL(/\/login/);
    await page.goBack();
    await page.reload();
    await expect(page).toHaveURL(/\/login/);
    expect((await page.request.get("/api/board")).status()).toBe(401);
  });

  test("offline: the board says it lost the connection, and recovers when the network returns", async ({ page, context }) => {
    await login(page, "tv@e2e.test");
    await page.clock.install();
    await page.goto("/board");
    await expect(page.getByRole("status")).toContainText("עדכון אחרון");
    await context.setOffline(true);
    await page.clock.runFor(16_000);
    await expect(page.getByRole("status")).toContainText("הנתונים אינם עדכניים");
    await context.setOffline(false);
    await page.clock.runFor(16_000);
    await expect(page.getByRole("status")).toContainText("עדכון אחרון");
  });
});
