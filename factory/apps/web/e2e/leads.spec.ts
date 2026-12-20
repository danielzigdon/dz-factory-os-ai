import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { LEAD, MANAGER, PASSWORD, SALES } from "./fixtures";
import { totp } from "./totp";

let secret = "";
// One manager session for the whole file: Better Auth rate-limits sign-in (3 per 10 s), so tests share it.
let ctx: BrowserContext;
let page: Page;

async function passwordStep(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("אימייל").fill(email);
  await page.getByLabel("סיסמה").fill(PASSWORD);
  await page.getByRole("button", { name: "כניסה" }).click();
}
const card = (page: Page, name: string) => page.getByRole("listitem").filter({ has: page.getByRole("link", { name }) });

test.describe.serial("S02 leads inbox (BUILD-P1)", () => {
  test.beforeAll(async ({ browser }) => { ctx = await browser.newContext(); page = await ctx.newPage(); });
  test.afterAll(async () => { await ctx.close(); });

  test("TC-AUTH-02/13: a manager enrols TOTP before any session, then signs in with it", async () => {
    await passwordStep(page, MANAGER);
    await expect(page).toHaveURL(/\/mfa\/setup/);
    await page.goto("/leads");
    await expect(page).toHaveURL(/\/login/); // no session was created
    await page.goto("/mfa/setup");
    await page.getByLabel("אימייל").fill(MANAGER);
    await page.getByLabel("סיסמה").fill(PASSWORD);
    await page.getByRole("button", { name: "המשך" }).click();
    secret = (await page.locator("code").innerText()).trim();
    expect(secret).toMatch(/^[A-Z2-7]+=*$/);
    await page.getByLabel("קוד מהאפליקציה").fill(totp(secret));
    await page.getByRole("button", { name: "אימות והפעלה" }).click();
    await expect(page.getByRole("status")).toContainText("האימות הדו־שלבי הופעל");
    await passwordStep(page, MANAGER);
    await page.getByLabel(/קוד אימות/).fill(totp(secret));
    await page.getByRole("button", { name: "אימות" }).click();
    await expect(page.getByRole("heading", { name: "תיבת פניות" })).toBeVisible();
  });

  test("wrong password shows a generic error and no session", async ({ browser }) => {
    const page = await browser.newPage();
    await page.goto("/login");
    await page.getByLabel("אימייל").fill(MANAGER);
    await page.getByLabel("סיסמה").fill("not-the-password-123");
    await page.getByRole("button", { name: "כניסה" }).click();
    await expect(page.locator("p[role=alert]")).toHaveText("פרטי הכניסה שגויים.");
    await page.goto("/leads");
    await expect(page).toHaveURL(/\/login/);
    await page.close();
  });

  test("AC1.7: assign a new lead from the inbox in 3 actions", async () => {
    await page.goto("/leads");
    const row = card(page, LEAD.plain);
    await row.getByRole("combobox", { name: "שיוך לנציג" }).click(); // 1: open the list
    await row.getByRole("combobox", { name: "שיוך לנציג" }).selectOption({ label: "נועה (דמו)" }); // 2: pick
    await row.getByRole("button", { name: "שיוך" }).click(); // 3: confirm
    await expect(row.getByText("שויכה")).toBeVisible();
    await expect(row.getByText("נועה (דמו)")).toBeVisible();
  });

  test("TC-DUP-08: merging a duplicate moves to the surviving lead", async () => {
    await page.goto("/leads");
    await page.goto("/leads?f=review");
    await page.getByRole("link", { name: LEAD.dupNew }).click();
    await expect(page.getByRole("heading", { name: /כפילויות אפשריות/ })).toBeVisible();
    await page.getByRole("button", { name: "מיזוג לפנייה הקיימת" }).click();
    await expect(page.getByRole("heading", { level: 1, name: LEAD.dupOld })).toBeVisible();
    await page.goto("/leads?f=all");
    await expect(page.getByRole("link", { name: LEAD.dupNew })).toHaveCount(0);
  });

  test("TC-DUP-07: qualifying needs a customer search first", async () => {
    await page.goto("/leads");
    await page.getByRole("link", { name: LEAD.search }).click();
    await expect(page.getByRole("heading", { level: 1, name: LEAD.search })).toBeVisible();
    await page.getByRole("combobox", { name: "שיוך לנציג" }).selectOption({ label: "מנהלת (דמו)" });
    await page.getByRole("button", { name: "שיוך" }).click();
    await expect(page.getByText("אחראי/ת: מנהלת (דמו)")).toBeVisible();
    await page.getByRole("button", { name: "סימון: נוצר קשר" }).click();
    await expect(page.getByText("נוצר קשר", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "הסמכה" }).click();
    await expect(page.locator("p[role=alert]")).toHaveText(/לפני הסמכה יש לחפש לקוח/);
    await page.getByLabel("חיפוש לקוח לפי שם או ח.פ.").fill("אין כזה לקוח");
    await page.getByRole("button", { name: "חיפוש" }).click();
    await expect(page.getByText(/לא נמצא לקוח/)).toBeVisible();
    await page.getByRole("button", { name: "הסמכה" }).click();
    await expect(page.getByText("הוסמכה", { exact: true })).toBeVisible();
  });

  test("interaction log is saved on the lead card", async () => {
    await page.goto("/leads");
    await page.goto("/leads?f=all");
    await page.getByRole("link", { name: LEAD.plain }).click();
    await expect(page.getByRole("heading", { level: 1, name: LEAD.plain })).toBeVisible();
    await page.getByLabel("סיכום שיחה").fill("שיחת היכרות (דמו)");
    await page.getByRole("button", { name: "שמירת תיעוד" }).click();
    await expect(page.getByText("שיחת היכרות (דמו)")).toBeVisible();
  });

  test("TC-AUTH-11: a sales user only sees leads in their scope", async ({ browser }) => {
    const page = await browser.newPage();
    await passwordStep(page, SALES);
    await expect(page.getByRole("heading", { name: "תיבת פניות" })).toBeVisible();
    await page.goto("/leads?f=all");
    await expect(page.getByRole("link", { name: LEAD.plain })).toBeVisible(); // assigned to her above
    await expect(page.getByRole("link", { name: LEAD.search })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "שיוך לנציג" })).toHaveCount(0);
    await page.close();
  });

  test("S01 dashboard shows CRM counts and links to the inbox", async () => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "לוח בקרה" })).toBeVisible();
    await expect(page.getByRole("link", { name: /פניות פתוחות/ })).toBeVisible();
    await page.getByRole("link", { name: /לבדיקת כפילות/ }).click();
    await expect(page).toHaveURL(/f=review/);
  });

  test("S04 tasks: add on the lead card, see it in my tasks, complete it", async () => {
    await page.goto("/leads?f=all");
    await page.getByRole("link", { name: LEAD.search }).click();
    await expect(page.getByRole("heading", { level: 1, name: LEAD.search })).toBeVisible();
    await page.getByLabel("משימה חדשה").fill("לשלוח דוגמת גוון (דמו)");
    await page.getByRole("button", { name: "הוספת משימה" }).click();
    await expect(page.getByText("לשלוח דוגמת גוון (דמו)")).toBeVisible();
    await page.getByRole("navigation", { name: "ניווט ראשי" }).getByRole("link", { name: "משימות" }).click();
    const row = page.getByRole("listitem").filter({ hasText: "לשלוח דוגמת גוון (דמו)" });
    await row.getByRole("button", { name: /סימון כהושלמה/ }).click();
    await expect(page.getByText("אין משימות פתוחות.")).toBeVisible();
  });

  test("notifications: bell shows unread, marking read clears it", async () => {
    await page.goto("/dashboard");
    await page.getByRole("link", { name: /התראות, 1 חדשות/ }).click();
    await expect(page.getByText("פנייה ממתינה לטיפול 30 דקות (דמו)")).toBeVisible();
    await page.getByRole("button", { name: "נקרא", exact: true }).click();
    await expect(page.getByRole("link", { name: "התראות", exact: true })).toBeVisible();
  });

  test("TC-DEL-01/11 in the UI: absence moves my open leads and ending returns them", async () => {
    await page.goto("/leads?f=unassigned");
    const row = card(page, LEAD.dupOld);
    await row.getByRole("combobox", { name: "שיוך לנציג" }).selectOption({ label: "מנהלת (דמו)" });
    await row.getByRole("button", { name: "שיוך" }).click();
    await expect(page.getByRole("link", { name: LEAD.dupOld })).toHaveCount(0);
    await page.goto("/absence");
    await page.getByLabel("ממלא/ת מקום").selectOption({ label: "ממלא מקום (דמו)" });
    await page.getByRole("button", { name: "הפעלת מצב היעדרות" }).click();
    await expect(page.getByText(/פניות שהועברו: 1\./)).toBeVisible();
    await page.goto("/leads?f=all");
    await expect(card(page, LEAD.dupOld).getByText("ממלא מקום (דמו)")).toBeVisible();
    await page.goto("/absence");
    await page.getByRole("button", { name: "סיום היעדרות והחזרת פניות" }).click();
    await expect(page.getByRole("button", { name: "הפעלת מצב היעדרות" })).toBeVisible();
    await page.goto("/leads?f=all");
    await expect(card(page, LEAD.dupOld).getByText("מנהלת (דמו)")).toBeVisible();
  });

  for (const width of [320, 390, 768, 1440]) {
    test(`axe: no serious violations at ${width}px`, async ({ browser }) => {
      const anonCtx = await browser.newContext({ viewport: { width, height: 900 } });
      const anon = await anonCtx.newPage();
      await anon.goto("/login");
      const login = await new AxeBuilder({ page: anon }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      await anonCtx.close();
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/leads");
      if (process.env.E2E_SHOTS) await page.screenshot({ path: `test-results/inbox-${width}.png`, fullPage: true });
      const inbox = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      await page.goto("/leads?f=all");
      await page.getByRole("link", { name: LEAD.plain }).click();
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if (process.env.E2E_SHOTS) await page.screenshot({ path: `test-results/lead-${width}.png`, fullPage: true });
      const detail = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      const more = [];
      for (const path of ["/dashboard", "/tasks", "/notifications", "/absence"]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        if (process.env.E2E_SHOTS) await page.screenshot({ path: `test-results/${path.slice(1)}-${width}.png`, fullPage: true });
        more.push(...(await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), `overflow on ${path}`).toBe(false);
        await page.goto("/leads?f=all");
        await page.getByRole("link", { name: LEAD.plain }).click();
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      }
      const bad = [...login.violations, ...inbox.violations, ...detail.violations, ...more].filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow).toBe(false);
    });
  }

  test("logout ends the session", async () => {
    await page.goto("/leads");
    await page.getByRole("button", { name: "התנתקות" }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/leads");
    await expect(page).toHaveURL(/\/login/);
  });
});
