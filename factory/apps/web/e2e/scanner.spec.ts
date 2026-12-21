import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { PASSWORD } from "./fixtures";

// LOCAL-17 (doc 26 §6/§11.3, TC-SCAN-01..15): the scan station with a simulated camera, a keyboard-wedge scanner,
// a refused camera permission, manual entry, a dropped connection and a photo upload kept apart from the report.
// Runs after floor.spec.ts (same run, files in name order), which loads the synthetic exercise and unit FU-E2E-A2.
// Only Chromium is installed in this environment; Firefox/WebKit and a real device wait on SCAN-01.

async function login(page: Page) {
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": "192.0.2.21" });
  await page.goto("/login");
  await page.getByLabel("אימייל").fill("floor@e2e.test");
  await page.getByLabel("סיסמה").fill(PASSWORD);
  await page.getByRole("button", { name: "כניסה" }).click();
  await page.waitForURL((url) => url.pathname !== "/login");
}

/** A camera that yields a blank stream and a detector that reads `code` once (or never, for null). */
async function fakeCamera(page: Page, opts: { code: string | null; deny?: boolean; noDetector?: boolean }) {
  await page.addInitScript((o) => {
    const w = window as unknown as Record<string, unknown>;
    if (!o.noDetector) {
      let calls = 0;
      w.BarcodeDetector = class { async detect() { calls++; return o.code && calls >= 2 ? [{ rawValue: o.code }] : []; } };
    } else delete w.BarcodeDetector;
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      getUserMedia: async () => {
        if (o.deny) throw new DOMException("denied", "NotAllowedError");
        const c = document.createElement("canvas"); c.width = 64; c.height = 64;
        c.getContext("2d")!.fillRect(0, 0, 64, 64);
        return c.captureStream(5);
      },
    } });
  }, opts);
}

test.describe.serial("LOCAL-17 scan station", () => {
  test("simulated camera reads a document code and opens the receiving view only", async ({ page }) => {
    await fakeCamera(page, { code: "so-demo-24" });
    await login(page);
    await page.goto("/floor");
    await page.getByRole("button", { name: "סריקה במצלמה" }).click();
    await page.waitForURL(/\/floor\?code=SO-DEMO-24/);
    await expect(page.getByText(/זהו מסמך/)).toBeVisible();
  });

  test("a camera code that is not a local identifier is refused with a message", async ({ page }) => {
    await fakeCamera(page, { code: "https://example.invalid/x?y" });
    await login(page);
    await page.goto("/floor");
    await page.getByRole("button", { name: "סריקה במצלמה" }).click();
    await expect(page.getByRole("status")).toHaveText("הקוד לא מזוהה. יש להזין מזהה מקומי תקין.");
    await expect(page).toHaveURL(/\/floor$/);
  });

  test("camera permission refused: the worker is told and manual entry still works", async ({ page }) => {
    await fakeCamera(page, { code: null, deny: true });
    await login(page);
    await page.goto("/floor");
    await page.getByRole("button", { name: "סריקה במצלמה" }).click();
    await expect(page.getByRole("status")).toHaveText("המצלמה אינה זמינה. אפשר להמשיך בהזנה ידנית.");
    await page.getByLabel("קוד מסמך, יחידה או נשא").fill("FU-E2E-A2");
    await page.getByRole("button", { name: "זיהוי קוד" }).click();
    await expect(page.getByRole("link", { name: "יחידה FU-E2E-A2" })).toBeVisible();
  });

  test("a browser without barcode detection points to the keyboard scanner", async ({ page }) => {
    await fakeCamera(page, { code: null, noDetector: true });
    await login(page);
    await page.goto("/floor");
    await page.getByRole("button", { name: "סריקה במצלמה" }).click();
    await expect(page.getByRole("status")).toContainText("המצלמה אינה נתמכת כאן");
  });

  test("keyboard-wedge scanner: fast typing plus Enter resolves; an unknown code changes nothing", async ({ page }) => {
    await login(page);
    await page.goto("/floor");
    const field = page.getByLabel("קוד מסמך, יחידה או נשא");
    await field.click();
    await page.keyboard.type("FU-E2E-A2", { delay: 5 });
    await page.keyboard.press("Enter");
    await expect(page.getByRole("link", { name: "יחידה FU-E2E-A2" })).toBeVisible();
    await page.getByLabel("קוד מסמך, יחידה או נשא").fill("NO-SUCH-CODE");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: "הקוד אינו מזוהה" })).toHaveText("הקוד אינו מזוהה או שאינו זמין בהרשאה זו.");
  });

  test("offline at confirmation: 'not known', then one re-check records one event", async ({ page }) => {
    await login(page);
    await page.goto("/floor?code=FU-E2E-A2");
    await page.getByRole("link", { name: "יחידה FU-E2E-A2" }).click();
    await expect(page.getByRole("heading", { name: "יחידה FU-E2E-A2" })).toBeVisible();
    const form = page.locator("section").filter({ has: page.getByRole("heading", { name: "שיוך נשא" }) });
    await form.getByLabel("מזהה נשא").fill("CART-E2E-OFF");
    await page.context().setOffline(true);
    await form.getByRole("button", { name: "אישור שיוך" }).click();
    await expect(form.getByRole("alert").filter({ hasText: "לא ידוע אם נשמר" })).toBeVisible();
    await expect(form.getByRole("button", { name: "בדיקה חוזרת" })).toBeVisible();
    await page.context().setOffline(false);
    await form.getByRole("button", { name: "בדיקה חוזרת" }).click();
    await expect(form.getByRole("status").filter({ hasText: "השרת אישר" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("listitem").filter({ hasText: "assign_carrier" })).toHaveCount(1);
  });

  test("a failed photo upload is shown apart from the report and creates no extra movement", async ({ page }) => {
    await login(page);
    await page.goto("/floor?code=FU-E2E-A2");
    await page.getByRole("link", { name: "יחידה FU-E2E-A2" }).click();
    await expect(page.getByRole("heading", { name: "יחידה FU-E2E-A2" })).toBeVisible();
    const events = await page.getByRole("heading", { name: "היסטוריית דיווחים" }).locator("..").getByRole("listitem").count();
    const photos = page.getByRole("link", { name: "פתיחת צילום" });
    const before = await photos.count();
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "white" } }).png().toBuffer();
    const form = page.locator("section").filter({ has: page.getByRole("heading", { name: "צילום סינתטי" }) });
    await form.getByLabel(/PNG או JPEG/).setInputFiles({ name: "demo.png", mimeType: "image/png", buffer: png });
    let drop = true;
    await page.route("**/floor/unit/**", (r) => (r.request().method() === "POST" && drop ? (drop = false, r.abort("failed")) : r.continue()));
    await form.getByRole("button", { name: "צירוף צילום" }).click();
    await expect(form.getByRole("alert")).toContainText("לא ידוע אם נשמר");
    await page.unroute("**/floor/unit/**");
    await page.reload();
    await expect(photos).toHaveCount(before); // the dropped request never reached the server
    await form.getByLabel(/PNG או JPEG/).setInputFiles({ name: "demo.png", mimeType: "image/png", buffer: png });
    await form.getByRole("button", { name: "צירוף צילום" }).click();
    await expect(form.getByRole("status")).toContainText("השרת אישר");
    await page.reload();
    await expect(photos).toHaveCount(before + 1);
    await expect(page.getByRole("heading", { name: "היסטוריית דיווחים" }).locator("..").getByRole("listitem")).toHaveCount(events);
  });

  for (const width of [320, 768, 1440]) {
    test(`scan station fits ${width}px without sideways scrolling`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await login(page);
      for (const path of ["/floor", "/floor?code=FU-E2E-A2"]) {
        await page.goto(path);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
        const box = await page.getByRole("button", { name: "זיהוי קוד" }).boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44); // touch target
      }
    });
  }
});
