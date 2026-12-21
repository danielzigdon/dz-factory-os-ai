import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { PASSWORD } from "./fixtures";

async function login(page: Page, email: string) {
  const addresses: Record<string, string> = {
    "floor@e2e.test": "192.0.2.11", "quality@e2e.test": "192.0.2.12",
    "warehouse@e2e.test": "192.0.2.13", "tv@e2e.test": "192.0.2.14",
  };
  // Independent synthetic clients keep the real sign-in limiter active during the suite.
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": addresses[email]! });
  await page.goto("/login");
  await page.getByLabel("אימייל").fill(email);
  await page.getByLabel("סיסמה").fill(PASSWORD);
  await page.getByRole("button", { name: "כניסה" }).click();
  await page.waitForURL((url) => url.pathname !== "/login");
}

test.describe.serial("floor and stock workflow", () => {
  let unitUrl = "";
  let mixedUrl = "";
  test("scan opens a document and requires an explicit physical line", async ({ page }) => {
    await login(page, "floor@e2e.test");
    await expect(page.getByRole("heading", { name: "עמדת סריקה" })).toBeVisible();
    await page.getByRole("button", { name: "טעינת תרחיש סינתטי" }).click();
    await expect(page.getByRole("heading", { name: /SO-DEMO-24/ })).toBeVisible();
    await page.getByLabel("קוד מסמך, יחידה או נשא").fill("SO-DEMO-24");
    await page.getByRole("button", { name: "זיהוי קוד" }).click();
    await expect(page.getByText(/זהו מסמך/)).toBeVisible();
    await page.getByLabel("שורת מקור").selectOption("2");
    await page.getByLabel("מזהה יחידה פיזית").fill("FU-E2E-B");
    await page.getByLabel("כמות בפועל").fill("14");
    await page.getByRole("button", { name: "אישור קליטת יחידה" }).click();
    await page.getByRole("link", { name: "פתיחת היחידה" }).click();
    await expect(page.getByRole("heading", { name: "יחידה FU-E2E-B" })).toBeVisible();
    unitUrl = page.url();
    await expect(page.getByRole("img", { name: /קוד QR/ })).toBeVisible();
    await page.getByLabel("כמות לילד הראשון").fill("8");
    // Scope the split form so other transition buttons cannot be selected.
    await page.locator("section").filter({ has: page.getByRole("heading", { name: "פיצול יחידה" }) }).last()
      .getByRole("button", { name: "אישור דיווח" }).click();
    await expect(page.getByRole("link", { name: /FU-/ }).first()).toBeVisible();
  });
  test("quality can release a child and warehouse can see the synthetic receipt", async ({ page, browser }) => {
    await login(page, "quality@e2e.test");
    await expect(page.getByRole("heading", { name: "עמדת סריקה" })).toBeVisible();
    await page.goto(unitUrl);
    await expect(page.getByRole("heading", { name: "יחידה FU-E2E-B" })).toBeVisible();
    await page.getByRole("link", { name: /^FU-/ }).first().click();
    const release = page.locator("section").filter({ has: page.getByRole("heading", { name: "שחרור איכות" }) });
    await release.getByLabel("סיבה").fill("בדיקה סינתטית");
    await release.getByRole("button", { name: "אישור דיווח" }).click();
    await expect(page.getByText("RELEASED", { exact: true })).toBeVisible();
    const stock = await browser.newPage();
    await login(stock, "warehouse@e2e.test");
    await stock.goto("/stock");
    await expect(stock.getByRole("heading", { name: "מלאי אבקה" })).toBeVisible();
    await expect(stock.getByText(/DN-DEMO-A/)).toBeVisible();
    await stock.close();
  });
  test("TV displays only the independent board and denies other pages", async ({ page }) => {
    await login(page, "tv@e2e.test");
    await expect(page.getByRole("heading", { name: "לוח ייצור" })).toBeVisible();
    await expect(page.getByText(/עדכון אחרון/)).toBeVisible();
    await page.goto("/floor");
    await expect(page).toHaveURL(/\/board/);
    const denied = await page.request.get("/api/floor/photos/00000000-0000-0000-0000-000000000000");
    expect(denied.status()).toBe(403);
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const a = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(a.violations.filter((v) => ["serious", "critical"].includes(v.impact ?? ""))).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  });
  test("TC-SCAN-04 in the UI: a lost reply says 'not known' and the re-check sends the same request once", async ({ page }) => {
    await login(page, "floor@e2e.test");
    await page.goto(unitUrl);
    await page.getByRole("link", { name: /^FU-/ }).first().click(); // the parent is split; use a child
    const form = page.locator("section").filter({ has: page.getByRole("heading", { name: "שיוך נשא" }) });
    await form.getByLabel("מזהה נשא").fill("CART-E2E-1");
    let dropped = false;
    await page.route("**/floor/unit/**", async (route) => {
      if (route.request().method() === "POST" && !dropped) {
        dropped = true;
        await route.fetch(); // the server records the assignment
        await route.abort("failed"); // the reply never arrives
        return;
      }
      await route.continue();
    });
    await form.getByRole("button", { name: "אישור שיוך" }).click();
    await expect(form.getByRole("alert").filter({ hasText: "לא ידוע אם נשמר" })).toBeVisible();
    await page.unroute("**/floor/unit/**");
    await form.getByRole("button", { name: "בדיקה חוזרת" }).click();
    await expect(form.getByRole("status").filter({ hasText: "השרת אישר" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("listitem").filter({ hasText: "assign_carrier" })).toHaveCount(1);
  });
  test("TC-SCAN-14 in the UI: the TV keeps the last update time when its source drops", async ({ page }) => {
    await page.clock.install();
    await login(page, "tv@e2e.test");
    await expect(page.getByText(/עדכון אחרון/)).toBeVisible();
    await page.route("**/api/board", (r) => r.abort("failed"));
    await page.clock.runFor(16_000);
    await expect(page.getByRole("status").filter({ hasText: /אינם עדכניים · עדכון אחרון/ })).toBeVisible();
    await page.route("**/api/board", (r) => r.fulfill({ status: 401, json: { error: "UNAUTHORIZED" } }));
    await page.clock.runFor(16_000);
    await expect(page.getByRole("status").filter({ hasText: "ההרשאה פגה." })).toBeVisible();
  });
  test("LOCAL-12 in the UI: line 1 and line 2 merge into one unit that keeps each count, then split by line", async ({ page }) => {
    await login(page, "floor@e2e.test");
    await page.goto("/floor");
    await page.getByLabel("שורת מקור").selectOption("1");
    await page.getByLabel("מזהה יחידה פיזית").fill("FU-E2E-A");
    await page.getByLabel("כמות בפועל").fill("10");
    await page.getByRole("button", { name: "אישור קליטת יחידה" }).click();
    await expect(page.getByRole("link", { name: "פתיחת היחידה" })).toBeVisible();
    await page.reload();
    const merge = page.locator("section").filter({ has: page.getByRole("heading", { name: "איחוד יחידות לנשא אחד" }) });
    await merge.getByRole("checkbox", { name: /^FU-E2E-A · PART-01 · 10 · PENDING/ }).check();
    await merge.getByRole("checkbox", { name: /^FU-(?!E2E).* · PENDING$/ }).first().check();
    await merge.getByLabel("מזהה היחידה המאוחדת").fill("FU-E2E-AB");
    await merge.getByRole("button", { name: "אישור איחוד" }).click();
    await merge.getByRole("link", { name: "פתיחת היחידה" }).click();
    await expect(page.getByRole("heading", { name: "יחידה FU-E2E-AB" })).toBeVisible();
    const lines = page.getByRole("list", { name: "שורות מקור" });
    await expect(lines.getByRole("listitem")).toHaveCount(2);
    await expect(lines).toContainText("שורה 1: 10 יחידות");
    await expect(page.getByRole("link", { name: "אוחדה מ־FU-E2E-A" })).toBeVisible();
    const split = page.locator("section").filter({ has: page.getByRole("heading", { name: "פיצול יחידה" }) });
    await split.getByLabel(/שורה 1/).fill("4");
    await split.getByLabel(/שורה 2/).fill("2");
    await split.getByRole("button", { name: "אישור דיווח" }).click();
    await expect(page.getByText("SPLIT", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: /^FU-.* · 6$/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: /^יחידה FU-(?!E2E)/ })).toBeVisible();
    mixedUrl = page.url();
    await expect(page.getByRole("list", { name: "שורות מקור" })).toContainText("שורה 1: 4 יחידות");
    await expect(page.getByRole("list", { name: "שורות מקור" })).toContainText("שורה 2: 2 יחידות");
    // LOCAL-13: the move list comes from the route; a skip needs a reason.
    const moveForm = page.locator("section").filter({ has: page.getByRole("heading", { name: "דיווח מעבר" }) });
    await expect(moveForm.getByRole("option")).toHaveText(["בחירת תחנה", "PREP · התחנה הבאה", "COATING · דילוג (מדלג על PREP)"]);
    await moveForm.getByLabel("תחנת יעד").selectOption("COATING");
    await moveForm.getByRole("button", { name: "אישור דיווח" }).click();
    await expect(moveForm.getByRole("alert")).toContainText("REASON_REQUIRED");
    await moveForm.getByLabel("סיבה (חובה בדילוג או בחזרה)").fill("אין מיסוך (דמו)");
    await moveForm.getByRole("button", { name: "אישור דיווח" }).click();
    await expect(page.getByText(/תחנה COATING/)).toBeVisible();
    await expect(page.getByText(/מסלול מסלול דמו \(ממתין להחלטה\) גרסה 1/)).toBeVisible();
  });

  test("LOCAL-14 in the UI: quality records an inspection, warehouse ships, the order shows what is left", async ({ page, browser }) => {
    await login(page, "quality@e2e.test");
    await page.goto(mixedUrl);
    const form = page.locator("section").filter({ has: page.getByRole("heading", { name: "רישום בדיקת איכות" }) });
    await form.getByLabel("סוג בדיקה").selectOption("thickness");
    await form.getByLabel("גרסת נוהל").fill("QP-DEMO-1");
    await form.getByLabel("גודל דגימה").fill("2");
    await form.getByLabel("עובי שנמדד במיקרון (לא חובה)").fill("75");
    await form.getByLabel("מה נצפה").fill("מדידה בדגימה (דמו)");
    await form.getByLabel("משוחררות").fill("3");
    await form.getByLabel("להסגר").fill("3");
    await form.getByRole("button", { name: "אישור רישום בדיקה" }).click();
    await expect(form.getByRole("alert")).toContainText("SPLIT_BY_LINE_FIRST"); // a mixed unit is split by line before a partial result
    await form.getByLabel("משוחררות").fill("6");
    await form.getByLabel("להסגר").fill("0");
    await form.getByRole("button", { name: "אישור רישום בדיקה" }).click();
    await expect(page.getByText("RELEASED", { exact: true })).toBeVisible();
    await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: "בדיקות איכות" }) })).toContainText("נוהל QP-DEMO-1 · דגימה 2 · 75 מיקרון");

    const wh = await browser.newPage();
    await login(wh, "warehouse@e2e.test");
    await wh.goto(mixedUrl);
    const ship = wh.locator("section").filter({ has: wh.getByRole("heading", { name: "דיווח שילוח" }) });
    await ship.getByRole("button", { name: "אישור דיווח" }).click();
    await expect(wh.getByText("SHIPPED", { exact: true })).toBeVisible();
    await wh.close();
    await page.goto("/floor");
    await expect(page.getByLabel("מצב ההזמנה")).toContainText("נשלחו 6 · טרם נשלחו 18 · לא הושלמה");
  });

  test("LOCAL-15 in the UI: an over count is reported with evidence, approved by quality, then received", async ({ page, browser }) => {
    await login(page, "floor@e2e.test");
    await page.goto("/floor");
    await page.getByText("דיווח פער ספירה מול המסמך").click();
    const gap = page.locator("details").filter({ hasText: "דיווח פער ספירה מול המסמך" });
    await gap.getByLabel("שורה").selectOption("1");
    await gap.getByLabel("כמות שנספרה בפועל").fill("11");
    await gap.getByLabel("סיבה").fill("נמצא חלק נוסף בארגז (דמו)");
    await gap.getByLabel("מזהה ראיה (צילום או טופס)").fill("PHOTO-E2E-1");
    await gap.getByRole("button", { name: "שליחת פער לאישור" }).click();
    await expect(gap.getByRole("status")).toContainText("השרת אישר");
    await page.reload();
    await expect(page.getByRole("list", { name: "פערי ספירה" })).toContainText("במסמך 10 יח', נספרו 11 · ראיה PHOTO-E2E-1");
    await expect(page.getByRole("button", { name: "שמירת החלטה" })).toHaveCount(0); // the reporter cannot decide

    const q = await browser.newPage();
    await login(q, "quality@e2e.test");
    await q.goto("/floor");
    const item = q.getByRole("list", { name: "פערי ספירה" }).getByRole("listitem").first();
    await item.getByLabel("החלטה").selectOption("yes");
    await item.getByLabel("נימוק").fill("לפי הצילום (דמו)");
    await item.getByRole("button", { name: "שמירת החלטה" }).click();
    await expect(q.getByRole("list", { name: "פערי ספירה" })).toContainText("אושר"); // the form goes away once decided
    await q.close();

    await page.reload();
    await expect(page.getByRole("list", { name: "פערי ספירה" })).toContainText("אושר");
    await page.getByLabel("שורת מקור").selectOption("1");
    await page.getByLabel("מזהה יחידה פיזית").fill("FU-E2E-A2");
    await page.getByLabel("כמות בפועל").fill("1");
    await page.getByRole("button", { name: "אישור קליטת יחידה" }).click();
    await expect(page.getByRole("link", { name: "פתיחת היחידה" })).toBeVisible();
  });

  test("LOCAL-16 in the UI: receive with tare, open the package, move part to a shelf, trace the lot", async ({ page }) => {
    await login(page, "warehouse@e2e.test");
    await page.goto("/stock");
    const rc = page.locator("section").filter({ has: page.getByRole("heading", { name: /DN-DEMO-A/ }) });
    await rc.getByLabel("גוון שנבדק").fill("RAL 9005");
    await rc.getByLabel("גימור שנבדק").fill("מט");
    await rc.getByLabel("משקל ברוטו בגרם").fill("26000");
    await rc.getByLabel("טרה מאומתת בגרם").fill("1000");
    await rc.getByLabel("אסמכתת ראיה").fill("שקילה (דמו)");
    await rc.getByRole("button", { name: "אימות קליטה" }).click();
    await expect(rc.getByText("RECORDED")).toBeVisible();
    const lot = page.locator("section").filter({ has: page.getByRole("heading", { name: "POWDER-01 · LOT-A · DEMO-01" }) });
    await expect(lot.getByText("אריזה מקורית סגורה")).toBeVisible();
    await lot.getByLabel("סיבת פתיחה").fill("תחילת עבודה (דמו)");
    await lot.getByRole("button", { name: "תיעוד פתיחת אריזה" }).click();
    await expect(lot.getByText("אריזה נפתחה")).toBeVisible();
    await lot.getByLabel("מיקום יעד").fill("B2");
    await lot.getByLabel(/גרמים להעברה/).fill("5000");
    await lot.getByLabel("סיבת העברה").fill("למדף הצביעה (דמו)");
    await lot.getByRole("button", { name: "אישור העברת מיקום" }).click();
    await expect(page.getByRole("heading", { name: "POWDER-01 · LOT-A · B2" })).toBeVisible();
    await lot.getByRole("link", { name: "מעקב אצווה LOT-A" }).click();
    await expect(page.getByRole("heading", { name: "מעקב אצווה LOT-A" })).toBeVisible();
    await expect(page.getByText("היתרה מוסברת במלואה")).toBeVisible();
    await expect(page.getByRole("list", { name: "ציר תנועות" }).getByRole("listitem")).toHaveCount(4);
    await expect(page.getByRole("list", { name: "ציר תנועות" })).toContainText("B2 · העברה פנימה · 5000 גרם · על המדף 5000");
  });

  test("floor, stock and assistant screens remain usable at supported widths", async ({ page }) => {
    test.setTimeout(180_000);
    await login(page, "floor@e2e.test");
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ["/floor", unitUrl, "/stock", "/assistant"]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        const a = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        expect(a.violations.filter((v) => ["serious", "critical"].includes(v.impact ?? "")), path).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true);
      }
    }
  });

});
