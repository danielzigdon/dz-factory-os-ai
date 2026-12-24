import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { LEAD, MANAGER, OPP, PASSWORD, SALES } from "./fixtures";
import { totp } from "./totp";
import { strToU8, zipSync } from "fflate";

let secret = "";
let lastReauth = "";
async function nextReauthCode() {
  let code = totp(secret);
  while (code === lastReauth) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    code = totp(secret);
  }
  lastReauth = code;
  return code;
}
// One manager session for the whole file: Better Auth rate-limits sign-in (3 per 10 s), so tests share it.
let ctx: BrowserContext;
let page: Page;

async function passwordStep(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("אימייל").fill(email);
  await page.getByLabel("סיסמה").fill(PASSWORD);
  await page.getByRole("button", { name: "כניסה" }).click();
}
const rx = (s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const axe = async (p: Page) => (await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations;
const card = (page: Page, name: string) => page.getByRole("listitem").filter({ has: page.getByRole("link", { name }) });

test.describe.serial("S02 leads inbox (BUILD-P1)", () => {
  test.beforeAll(async ({ browser }) => { ctx = await browser.newContext(); page = await ctx.newPage(); });
  test.afterAll(async () => { await ctx.close(); });

  test("TC-AUTH-02/13: a manager enrols TOTP before any session, then signs in with it", async () => {
    await passwordStep(page, MANAGER);
    // The accepted password starts enrolment on the same screen: a QR code, no second e-mail/password step.
    await expect(page.getByRole("img", { name: /קוד QR/ })).toBeVisible();
    await expect(page.getByLabel("אימייל")).toHaveCount(0);
    const other = await ctx.newPage();
    await other.goto("/leads");
    await expect(other).toHaveURL(/\/login/); // no session was created
    await other.close();
    secret = ((await page.locator("code").textContent()) ?? "").trim();
    expect(secret).toMatch(/^[A-Z2-7]+=*$/);
    await page.getByLabel("קוד מהאפליקציה").fill(totp(secret));
    await page.getByRole("button", { name: "אימות והפעלה" }).click();
    // Signed in right away: the same screen now asks only for the current code.
    await expect(page.getByRole("status")).toContainText("האימות הדו־שלבי הופעל");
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
    // LOCAL-09: one open and one completed task before the absence; neither may be lost.
    await page.goto("/leads?f=all");
    await page.getByRole("link", { name: LEAD.dupOld }).click();
    await expect(page).toHaveURL(/\/leads\/[0-9a-f-]{36}$/);
    const leadUrl = page.url();
    for (const title of ["שיחת המשך (דמו)", "שליחת דוגמה (דמו)"]) {
      await page.getByLabel("משימה חדשה").fill(title);
      await page.getByRole("button", { name: "הוספת משימה" }).click();
      await expect(page.getByText(title)).toBeVisible();
    }
    await page.getByRole("button", { name: "סימון כהושלמה: שליחת דוגמה (דמו)" }).click();
    await expect(page.getByText("הושלמה בידי מנהלת (דמו)")).toBeVisible();
    await page.goto("/absence");
    await page.getByLabel("ממלא/ת מקום").selectOption({ label: "ממלא מקום (דמו)" });
    await page.getByRole("button", { name: "הפעלת מצב היעדרות" }).click();
    await expect(page.getByText(/פניות שהועברו: 1\./)).toBeVisible();
    await page.goto("/leads?f=all");
    await expect(card(page, LEAD.dupOld).getByText("ממלא מקום (דמו)")).toBeVisible();
    await page.goto(leadUrl);
    const history = page.getByRole("listitem").filter({ hasText: "היעדרות:" });
    await expect(page.getByRole("heading", { name: "היסטוריית בעלות" })).toBeVisible();
    await expect(history).toContainText("היעדרות: ממנהלת (דמו) אל ממלא מקום (דמו)");
    await expect(history).toContainText("פעיל");
    await page.goto("/absence");
    await page.getByRole("button", { name: "סיום היעדרות והחזרת פניות" }).click();
    await expect(page.getByRole("button", { name: "הפעלת מצב היעדרות" })).toBeVisible();
    await page.goto("/leads?f=all");
    await expect(card(page, LEAD.dupOld).getByText("מנהלת (דמו)")).toBeVisible();
    await page.goto(leadUrl);
    await expect(history).toContainText("הוחזר");
    await expect(page.getByText("שיחת המשך (דמו)")).toBeVisible();
    await expect(page.getByText("אצל מנהלת (דמו)")).toBeVisible();
    await expect(page.getByText("הושלמה בידי מנהלת (דמו)")).toBeVisible();
  });

  test("S05/AC3.3: a discounted quote needs approval; manager approves, sends, customer accepts → sync pending, WON", async () => {
    await page.goto("/opportunities");
    await page.getByRole("link", { name: rx(OPP.managed) }).click();
    await expect(page.getByRole("heading", { level: 1, name: OPP.managed })).toBeVisible();
    await expect(page.getByText(/טבלת מחירים סינתטית/)).toBeVisible();
    await page.getByLabel("שורה 1: פריט").fill("קורות פלדה (דמו)");
    await page.getByLabel("שורה 1: כמות").fill("20");
    await page.getByLabel("שורה 1: מ״ר לחלק").fill("2");
    await page.getByLabel("שורה 1: הנחה").fill("15");
    // 40 m² × ₪65 = ₪2,600, 15% off = ₪2,210 before VAT.
    await expect(page.getByText(/2,210\.00/).first()).toBeVisible();
    await expect(page.getByText(/נדרש אישור מנהל: הנחה מעל 10%/)).toBeVisible();
    await page.getByRole("button", { name: "יצירת הצעה" }).click();
    await expect(page.getByRole("button", { name: "הגשה לאישור" })).toBeVisible();
    await page.getByRole("button", { name: "הגשה לאישור" }).click();
    await expect(page.getByText(/ממתינה לאישור מנהל: הנחה מעל 10%/)).toBeVisible();
    await page.getByRole("navigation", { name: "ניווט ראשי" }).getByRole("link", { name: "אישורים" }).click();
    await page.getByLabel("קוד אימות נוסף").fill(await nextReauthCode());
    await page.getByRole("button", { name: rx(`אישור: ${OPP.managed}`) }).click();
    await expect(page.getByText("אין הצעות שממתינות לאישור.")).toBeVisible();
    await page.goto("/opportunities");
    await page.getByRole("link", { name: rx(OPP.managed) }).click();
    await expect(page.getByText("אושרה פנימית")).toBeVisible();
    await expect(page.getByText("נעולה", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "סימון: נשלחה ללקוח" }).click();
    await page.getByRole("button", { name: "הלקוח אישר" }).click();
    await expect(page.getByText("ממתינה לסנכרון", { exact: true })).toBeVisible();
    await expect(page.getByText("נסגר בהצלחה")).toBeVisible();
    await page.goto("/dashboard");
    await expect(page.getByText(/100% \(1\/1\)/)).toBeVisible();
  });

  test("A-07 in the UI: sales sees totals but no margin, and has no approvals screen", async ({ browser }) => {
    const sctx = await browser.newContext();
    const sp = await sctx.newPage();
    await passwordStep(sp, SALES);
    await expect(sp.getByRole("heading", { name: "תיבת פניות" })).toBeVisible();
    await expect(sp.getByRole("navigation", { name: "ניווט ראשי" }).getByRole("link", { name: "אישורים" })).toHaveCount(0);
    await sp.goto("/opportunities");
    await expect(sp.getByRole("link", { name: rx(OPP.managed) })).toHaveCount(0);
    await sp.getByRole("link", { name: rx(OPP.sales) }).click();
    await sp.getByLabel("שורה 1: פריט").fill("מעקות (דמו)");
    await sp.getByLabel("שורה 1: כמות").fill("10");
    await expect(sp.getByText("סה״כ לתשלום")).toBeVisible();
    await expect(sp.getByText(/ודאות עלות נמוכה/)).toBeVisible();
    await expect(sp.getByText("רווחיות משוערת")).toHaveCount(0);
    const r = await sp.goto("/approvals");
    expect(r?.status()).toBe(404);
    await expect(sp.getByRole("heading", { name: "הדף לא נמצא" })).toBeVisible(); // Hebrew 404, same as an unknown address
    await sctx.close();
  });

  test("AC3.4: marking a loss requires a reason", async () => {
    await page.goto("/opportunities");
    await page.getByRole("link", { name: rx(OPP.sales) }).click();
    await page.getByRole("button", { name: "סימון הפסד" }).click();
    await page.getByLabel("סיבת הפסד").selectOption({ label: "זמן אספקה" });
    await page.getByRole("button", { name: "אישור הפסד" }).click();
    await expect(page.getByText("סיבת הפסד: זמן אספקה")).toBeVisible();
    await expect(page.getByText("הפסד", { exact: true })).toBeVisible();
  });

  test("S03 customers: search and open a mirrored customer with its order history", async () => {
    await page.goto("/customers?q=C1001");
    await page.getByRole("link", { name: /Priority C1001/ }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText("Priority C1001")).toBeVisible();
    await expect(page.getByRole("heading", { name: "היסטוריית הזמנות" })).toBeVisible();
    await expect(page.getByRole("link", { name: "SO261000" })).toBeVisible();
  });

  test("S08/UAT 6: order card shows ordered, good, shipped, invoiced and remaining that add up", async () => {
    await page.goto("/orders?f=all");
    await page.getByRole("link", { name: "SO261000", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "הזמנה SO261000" })).toBeVisible();
    const val = async (k: string) => Number(await page.locator("dl > div").filter({ has: page.locator("dt", { hasText: new RegExp(`^${k}$`) }) }).locator("dd").innerText());
    const [ordered, good, shipped, invoiced, remaining] = [await val("הוזמן"), await val("תקין"), await val("נשלח"), await val("חויב"), await val("נותר לספק")];
    expect(remaining).toBe(ordered - shipped);
    expect(remaining).toBeGreaterThanOrEqual(0);
    expect(invoiced).toBeLessThanOrEqual(shipped);
    expect(shipped).toBeLessThanOrEqual(good);
    await expect(page.getByText(/לא ניתן לערוך כאן/)).toBeVisible();
  });

  test("S07 work orders: read-only list filters by status", async () => {
    await page.goto("/work-orders");
    await page.getByRole("navigation", { name: "סינון לפי סטטוס" }).getByRole("link", { name: "בביצוע" }).click();
    await expect(page).toHaveURL(/s=/);
    const statuses = await page.locator("tbody tr td:nth-child(7)").allInnerTexts();
    expect(statuses.length).toBeGreaterThan(0);
    expect(new Set(statuses)).toEqual(new Set(["בביצוע"]));
    await expect(page.getByText(/Q-15/)).toBeVisible();
  });

  test("S09: a manager adds a supplier price and the cheapest valid offer is marked", async () => {
    await page.goto("/supplier-prices");
    await page.getByLabel("ספק", { exact: true }).fill("אבקות הצפון (דמו)");
    await page.getByLabel("מק״ט אבקה").fill("pe-7016-mat");
    await page.getByLabel("מחיר ליחידת תמחור").fill("31.50");
    await page.getByLabel("הובלה להזמנה במטבע ההצעה").fill("0");
    await page.getByRole("combobox", { name: "מע״מ", exact: true }).selectOption("excluded");
    await page.getByLabel("שיעור מע״מ באחוזים").fill("18");
    await page.getByLabel("אסמכתת מחיר").fill("DEMO-PRICE");
    await page.getByLabel("מינימום הזמנה ק״ג").fill("100");
    await page.getByLabel("זמן אספקה (ימים)").fill("14");
    await page.getByLabel("בתוקף מ-").fill("2026-12-01");
    await page.getByRole("button", { name: "הוספת מחיר" }).click();
    await expect(page.getByRole("status")).toHaveText("נשמר.");
    const row = page.getByRole("row").filter({ hasText: "אבקות הצפון (דמו)" });
    await expect(row.getByText("הזול בתוקף")).toBeVisible();
    await expect(page.getByText("הזול בתוקף\" הוא המלצה פנימית בלבד ואינו אישור רכש.", { exact: false })).toBeVisible();
  });

  test("LOCAL-19: gaps are named, a deadline and minimum change the ranking, expired offers move to history", async () => {
    await page.goto("/supplier-prices?kg=30&days=10");
    const table = page.getByRole("region", { name: "הצעות ספקים ל-PE-7016-MAT" });
    const shfela = table.getByRole("row").filter({ hasText: "צבעי השפלה (דמו)" });
    await expect(shfela.getByText("מתחת למינימום הזמנה")).toBeVisible();
    await expect(shfela.getByText("זמן אספקה ארוך מהנדרש")).toBeVisible();
    await expect(table.getByRole("row").filter({ hasText: "אבקות הדרום (דמו)" }).getByText("הזול בתוקף")).toBeVisible();
    await page.goto("/supplier-prices?kg=60");
    await expect(page.getByRole("region", { name: "הצעות ספקים ל-PE-7016-MAT" }).getByRole("row").filter({ hasText: "צבעי השפלה (דמו)" }).getByText("הזול בתוקף")).toBeVisible();
    const black = page.getByRole("region", { name: "הצעות ספקים ל-PE-9005-GL" });
    await expect(black.getByRole("row").filter({ hasText: "צבעי השפלה (דמו)" })).toHaveCount(0);
    const card = black.locator("..");
    await expect(card.getByText("אין כרגע הצעה שאפשר לדרג לכמות הזו.")).toBeVisible();
    await card.getByText(/גרסאות קודמות ושפג תוקפן/).click();
    await expect(card.getByRole("list", { name: "היסטוריית הצעות ל-PE-9005-GL" }).getByText("פג תוקף")).toBeVisible();
  });

  test("S12: failures are listed, a retry is recorded once, and a manual sync can be requested", async () => {
    await page.goto("/integration");
    await expect(page.getByText(/מתאם Priority מדומה, קריאה בלבד/)).toBeVisible();
    const err = page.getByRole("listitem").filter({ hasText: "SO26BAD1" });
    await expect(err).toContainText("סופק 9 מתוך 5");
    await err.getByRole("button", { name: /ניסיון חוזר/ }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "SO26BAD1" }).getByText("ממתין לסבב")).toBeVisible();
    await page.getByRole("button", { name: "הפעלת סנכרון עכשיו" }).click();
    await expect(page.getByText("הסנכרון נרשם ויורץ בסבב הקרוב.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "מיפוי שדות" })).toBeVisible();
  });

  test("S10 reports and S01 Priority widgets render for the manager", async () => {
    await page.goto("/reports");
    await expect(page.getByRole("heading", { name: "משפך מכירות" })).toBeVisible();
    await expect(page.getByText("רווחיות צפויה בעסקאות שנסגרו")).toBeVisible();
    // LOCAL-20: each figure shows coverage and its basis; the period can change; expected vs actual per order.
    const metrics = page.getByRole("list", { name: "מדדים" });
    await expect(metrics.getByText("אספקה בזמן")).toBeVisible();
    await expect(metrics.getByText(/^כיסוי: \d+ מתוך \d+/).first()).toBeVisible();
    await expect(metrics.getByText("0%", { exact: true })).toHaveCount(0);
    await page.getByRole("navigation", { name: "תקופת הדוח" }).getByRole("link", { name: "365 יום" }).click();
    await expect(page.getByRole("link", { name: "365 יום" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText(/\(365 יום\)/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "רווח צפוי מול בפועל לפי הזמנה" })).toBeVisible();
    await page.goto("/dashboard");
    await expect(page.getByRole("link", { name: /הזמנות בסיכון/ })).toBeVisible();
    await expect(page.getByText(/הצלחת סנכרון Priority/)).toBeVisible();
  });

  test("S11/A-02: invite a user, accept once, sign in, then deactivate", async ({ browser }) => {
    test.setTimeout(90_000);
    await page.goto("/users");
    await page.getByLabel("אימייל").fill("new.sales@e2e.test");
    await page.locator("form").filter({ has: page.getByRole("button", { name: "יצירת הזמנה" }) }).getByLabel("תפקיד").selectOption({ label: "מכירות" });
    await page.getByLabel("קוד אימות נוסף").fill(await nextReauthCode());
    await page.getByRole("button", { name: "יצירת הזמנה" }).click();
    const link = (await page.locator("code[dir=ltr]").innerText()).trim();
    expect(link).toMatch(/\/invite#token=[\w-]{20,}$/); // fragment only: never sent to the server
    const inviteUrl = new URL(link);
    const ictx = await browser.newContext();
    const ip = await ictx.newPage();
    await ip.goto(inviteUrl.pathname + inviteUrl.hash);
    await ip.getByLabel("שם מלא").fill("עובד חדש (דמו)");
    await ip.getByLabel("סיסמה (לפחות 12 תווים)").fill("Another-Synthetic-9");
    await ip.getByLabel("אימות סיסמה").fill("Another-Synthetic-9");
    await ip.getByRole("button", { name: "יצירת חשבון" }).click();
    await expect(ip.getByText("החשבון נוצר.")).toBeVisible();
    await ip.goto(inviteUrl.pathname + inviteUrl.hash);
    await ip.getByLabel("שם מלא").fill("שוב (דמו)");
    await ip.getByLabel("סיסמה (לפחות 12 תווים)").fill("Another-Synthetic-9");
    await ip.getByLabel("אימות סיסמה").fill("Another-Synthetic-9");
    await ip.getByRole("button", { name: "יצירת חשבון" }).click();
    await expect(ip.getByText("ההזמנה אינה בתוקף")).toBeVisible(); // TC-AUTH-03: one use only
    await ip.goto("/login");
    await ip.getByLabel("אימייל").fill("new.sales@e2e.test");
    await ip.getByLabel("סיסמה").fill("Another-Synthetic-9");
    await ip.getByRole("button", { name: "כניסה" }).click();
    await expect(ip.getByRole("heading", { name: "תיבת פניות" })).toBeVisible();
    await page.reload();
    const row = page.getByRole("listitem").filter({ hasText: "new.sales@e2e.test" });
    await row.getByRole("button", { name: /השבתת/ }).click();
    await row.getByLabel("קוד אימות נוסף").fill(await nextReauthCode());
    await row.getByRole("button", { name: "אישור השבתה" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "new.sales@e2e.test" }).getByText("מושבת")).toBeVisible();
    await ip.goto("/leads");
    await expect(ip).toHaveURL(/\/login/); // TC-AUTH-08: the next request is refused
    await ictx.close();
  });

  test("LOCAL-03: change a user's role with a fresh code; that user's open session ends", async ({ browser }) => {
    test.setTimeout(90_000); // a fresh code may need the next 30-second TOTP window
    const uctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "192.0.2.41" } });
    const up = await uctx.newPage();
    await up.goto("/login");
    await up.getByLabel("אימייל").fill("quality@e2e.test");
    await up.getByLabel("סיסמה").fill(PASSWORD);
    await up.getByRole("button", { name: "כניסה" }).click();
    await up.waitForURL((u) => u.pathname !== "/login");
    await page.goto("/users");
    const row = page.getByRole("listitem").filter({ hasText: "quality@e2e.test" });
    await row.getByRole("button", { name: /שינוי תפקיד/ }).click();
    await row.getByLabel(/תפקיד חדש/).selectOption({ label: "מחסן ושילוח" });
    await row.getByRole("button", { name: "אישור שינוי" }).click(); // no code yet: the browser asks for it
    await expect(row.getByLabel("קוד אימות נוסף")).toHaveJSProperty("validity.valueMissing", true);
    await row.getByLabel("קוד אימות נוסף").fill(await nextReauthCode());
    await row.getByRole("button", { name: "אישור שינוי" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "quality@e2e.test" }).getByText("מחסן ושילוח", { exact: true })).toBeVisible();
    await up.goto("/floor");
    await expect(up).toHaveURL(/\/login/); // the old session ended with the role change
    await uctx.close();
  });

  test("LOCAL-04: defaults are marked; a value and a holiday change with a fresh code", async () => {
    test.setTimeout(120_000);
    await page.goto("/settings");
    const item = page.getByRole("listitem").filter({ hasText: "SLA רמה 1: תזכורת" });
    await expect(item.getByText("ברירת מחדל · ממתין להחלטה")).toBeVisible();
    await item.getByText("עריכת SLA רמה 1: תזכורת").click();
    await item.getByLabel(/ערך חדש/).fill("0");
    await item.getByLabel("קוד אימות נוסף").fill(await nextReauthCode());
    await item.getByRole("button", { name: "שמירה" }).click();
    await expect(item.getByLabel(/ערך חדש/)).toHaveJSProperty("validity.rangeUnderflow", true); // the browser blocks 0 before sending
    await item.getByLabel(/ערך חדש/).fill("45");
    await item.getByRole("button", { name: "שמירה" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "SLA רמה 1: תזכורת" }).getByText(/עודכן .* גרסה 1/)).toBeVisible();
    const hol = page.locator("form").filter({ has: page.getByRole("button", { name: "הוספת יום ללא פעילות" }) });
    await hol.getByLabel("תאריך").fill("2027-04-22");
    await hol.getByLabel("שם החג או היום").fill("חג לדוגמה (דמו)");
    await hol.getByLabel("קוד אימות נוסף").fill(await nextReauthCode());
    await hol.getByRole("button", { name: "הוספת יום ללא פעילות" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "חג לדוגמה (דמו)" })).toBeVisible();
    await expect(page.getByText("גרסת לוח 1.")).toBeVisible();
  });

  test("A-07: sales has no cost, integration, users or reports screens", async ({ browser }) => {
    const sctx = await browser.newContext();
    const sp = await sctx.newPage();
    await passwordStep(sp, SALES);
    await expect(sp.getByRole("heading", { name: "תיבת פניות" })).toBeVisible();
    const nav = sp.getByRole("navigation", { name: "ניווט ראשי" });
    await expect(nav.getByRole("link", { name: "הזמנות" })).toBeVisible();
    for (const name of ["מחירוני ספקים", "אינטגרציה", "משתמשים", "דוחות"]) await expect(nav.getByRole("link", { name })).toHaveCount(0);
    for (const path of ["/supplier-prices", "/integration", "/users", "/reports", "/settings"]) expect((await sp.goto(path))?.status(), path).toBe(404);
    await sctx.close();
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
      for (const path of ["/dashboard", "/tasks", "/notifications", "/absence", "/opportunities", "/approvals", "/customers", "/orders?f=all", "/work-orders", "/supplier-prices", "/reports", "/integration", "/users", "/settings"]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        if (process.env.E2E_SHOTS) await page.screenshot({ path: `test-results/${path.slice(1).replace(/[?=]/g, "_")}-${width}.png`, fullPage: true });
        more.push(...(await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), `overflow on ${path}`).toBe(false);
        await page.goto("/leads?f=all");
        await page.getByRole("link", { name: LEAD.plain }).click();
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      }
      await page.goto("/opportunities");
      await page.getByRole("link", { name: rx(OPP.managed) }).click();
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if (process.env.E2E_SHOTS) await page.screenshot({ path: `test-results/opportunity-${width}.png`, fullPage: true });
      more.push(...(await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), "overflow on opportunity").toBe(false);
      const bad = [...login.violations, ...inbox.violations, ...detail.violations, ...more].filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow).toBe(false);
    });
  }

  test("LOCAL-11: competing edits, a lost reply, and an expired offer revised with a new date", async () => {
    const qc = (p: Page) => p.locator("section").filter({ hasText: "הצעת מחיר · גרסה" });
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
    await page.goto("/opportunities");
    await page.getByRole("link", { name: rx(OPP.validity) }).click();
    await page.getByLabel("שורה 1: פריט").fill("מסגרות (דמו)");
    await page.getByLabel("שורה 1: כמות").fill("10");
    await page.getByLabel("שורה 1: מ״ר לחלק").fill("2");
    await page.getByRole("button", { name: "יצירת הצעה" }).click();
    await expect(page.getByRole("button", { name: "שמירת הצעה" })).toBeVisible();
    const url = page.url();

    // Two screens on the same draft: the first save wins, the second is refused instead of overwriting it.
    const other = await ctx.newPage();
    await other.goto(url);
    await qc(other).getByLabel("שורה 1: כמות").fill("12");
    await qc(other).getByRole("button", { name: "שמירת הצעה" }).click();
    await expect(qc(other).getByRole("status")).toHaveText("נשמר.");
    await qc(page).getByLabel("שורה 1: כמות").fill("15");
    await qc(page).getByRole("button", { name: "שמירת הצעה" }).click();
    await expect(qc(page).getByRole("alert")).toContainText("ההצעה השתנתה מאז שנפתח המסך");
    await page.reload();
    await expect(qc(page).getByLabel("שורה 1: כמות")).toHaveValue("12");
    await other.close();

    // The reply is lost: the screen says the result is unknown rather than failing silently or crashing.
    await page.route(url, (r) => (r.request().method() === "POST" ? r.abort("connectionreset") : r.continue()));
    await qc(page).getByLabel("בתוקף עד (לא חובה)").fill(day(-1));
    await qc(page).getByRole("button", { name: "שמירת הצעה" }).click();
    await expect(qc(page).getByRole("alert")).toContainText("החיבור נקטע ולא ידוע אם הפעולה נשמרה");
    await page.unroute(url);
    await page.reload();
    await qc(page).getByLabel("בתוקף עד (לא חובה)").fill(day(-1));
    await qc(page).getByRole("button", { name: "שמירת הצעה" }).click();
    await expect(qc(page).getByRole("status")).toHaveText("נשמר.");

    // Past its validity date the offer cannot go out; a new version with a new date can, and is accepted.
    await page.reload();
    await expect(page.getByText("פג תוקף", { exact: true })).toBeVisible();
    await qc(page).getByRole("button", { name: "הגשה לאישור" }).click();
    await expect(qc(page).getByText("אושרה פנימית")).toBeVisible();
    await qc(page).getByRole("button", { name: "סימון: נשלחה ללקוח" }).click();
    await expect(qc(page).getByRole("alert")).toContainText("תוקף ההצעה פג");
    await qc(page).getByText("עריכה כגרסה חדשה").click();
    await qc(page).getByLabel("בתוקף עד (לא חובה)").fill(day(14));
    await qc(page).getByRole("button", { name: "שמירת הצעה" }).click();
    await expect(qc(page).getByRole("heading", { name: /גרסה 2/ })).toBeVisible();
    await expect(page.getByText("פג תוקף", { exact: true })).toHaveCount(0);
    await qc(page).getByRole("button", { name: "הגשה לאישור" }).click();
    await qc(page).getByRole("button", { name: "סימון: נשלחה ללקוח" }).click();
    await qc(page).getByRole("button", { name: "הלקוח אישר" }).click();
    await expect(qc(page).getByText("ממתינה לסנכרון", { exact: true })).toBeVisible();
    await expect(qc(page).getByText("סונכרנה", { exact: true })).toHaveCount(0);
  });

  test("LOCAL-18: lead files go through quarantine; bad files are blocked; unlink, relink and recorded delete; no access outside scope", async ({ browser }) => {
    const pdf = (body: string) => Buffer.from(`%PDF-1.4\n${body}\n%%EOF\n`, "latin1");
    const upload = async (name: string, mimeType: string, buffer: Buffer) => {
      await page.getByLabel("צירוף קובץ (PDF, PNG או JPEG, עד 2MB)").setInputFiles({ name, mimeType, buffer });
      await page.getByRole("button", { name: "העלאה לבדיקה" }).click();
    };
    const files = page.getByRole("list", { name: "קבצי הפנייה" });
    await page.goto("/leads?f=all");
    await page.getByRole("link", { name: LEAD.search }).click();
    await expect(page.getByRole("heading", { level: 1, name: LEAD.search })).toBeVisible();
    await upload("תוכנית-חלק.pdf", "application/pdf", pdf("1 0 obj << /Type /Catalog >> endobj"));
    await expect(page.getByRole("status").filter({ hasText: "הקובץ נסרק ונשמר." })).toBeVisible();
    const link = files.getByRole("link", { name: "תוכנית-חלק.pdf" });
    await expect(link).toBeVisible();
    const href = (await link.getAttribute("href"))!;
    const res = await page.request.get(href);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-disposition"]).toMatch(/^attachment;/);
    expect(res.headers()["x-content-type-options"]).toBe("nosniff");
    expect(res.headers()["cache-control"]).toContain("no-store");

    await upload("virus.pdf", "application/pdf", pdf("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"));
    await expect(page.getByRole("alert").filter({ hasText: "הקובץ נחסם בסריקה" })).toBeVisible();
    await expect(files.getByRole("listitem").filter({ hasText: "virus.pdf" }).getByText("זוהה קובץ בדיקת נוזקה")).toBeVisible();
    await expect(files.getByRole("link", { name: "virus.pdf" })).toHaveCount(0);
    await upload("run.exe", "application/octet-stream", Buffer.from("MZ\x90\x00 not allowed here", "latin1"));
    await expect(page.getByRole("alert").filter({ hasText: "מותר לצרף רק PDF, PNG או JPEG." })).toBeVisible();
    await upload("fake.png", "image/png", pdf("x"));
    await expect(page.getByRole("alert").filter({ hasText: "סיומת הקובץ לא תואמת את תוכנו." })).toBeVisible();

    const row = files.getByRole("listitem").filter({ hasText: "תוכנית-חלק.pdf" });
    await row.getByRole("button", { name: "ניתוק: תוכנית-חלק.pdf" }).click();
    await expect(row.getByText(/^נותק ב-/)).toBeVisible();
    expect((await page.request.get(href)).status()).toBe(400);
    await row.getByRole("button", { name: "קישור מחדש: תוכנית-חלק.pdf" }).click();
    await expect(files.getByRole("link", { name: "תוכנית-חלק.pdf" })).toBeVisible();

    // A sales user outside this lead's scope gets nothing, and a signed-out request gets nothing.
    const sctx = await browser.newContext();
    const sp = await sctx.newPage();
    await passwordStep(sp, SALES);
    await expect(sp.getByRole("heading", { name: "תיבת פניות" })).toBeVisible();
    expect((await sp.request.get(href)).status()).toBe(403);
    await sctx.close();
    const anon = await browser.newContext();
    expect((await anon.request.get(new URL(href, page.url()).toString())).status()).toBe(401);
    await anon.close();

    await row.getByText("מחיקה מתועדת").click();
    await row.getByLabel("סיבת המחיקה").fill("הועלה לפנייה הלא נכונה (דמו)");
    await row.getByRole("button", { name: "מחיקת הקובץ: תוכנית-חלק.pdf" }).click();
    await expect(row.getByText(/נמחק ב-.*הועלה לפנייה הלא נכונה \(דמו\)/)).toBeVisible();
    expect((await page.request.get(href)).status()).toBe(400);
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations).toEqual([]);
  });

  test("LOCAL-22: synthetic prospecting ranks with reasons, blocks missing source and suppliers, drafts only", async () => {
    await page.goto("/assistant");
    await page.getByRole("combobox", { name: "שאלה" }).selectOption({ label: "איתור לקוחות סינתטי" });
    await page.getByRole("button", { name: "בדיקת מקורות" }).click();
    await expect(page.getByRole("heading", { name: "איתור לקוחות סינתטי" })).toBeVisible();
    await expect(page.getByText(/מעקות הדגמה \(דמו\) · ציון 100/)).toBeVisible();
    await expect(page.getByText(/רהיטי מתכת בלי מקור.*חסום: אין מקור ותאריך/)).toBeVisible();
    await expect(page.getByText(/צבעי השפלה \(דמו\).*חסום: .*ספק/)).toBeVisible();
    await expect(page.getByText(/שום פנייה לא נשלחה/)).toBeVisible();
    await expect(page.getByRole("button", { name: /שליחה|שלח/ })).toHaveCount(0);
  });

  test("IMPORT-01/SPARES-01: an Excel file is previewed, saved once, and the parts show in their own screen", async () => {
    const shared = ['מק"ט', "תיאור מוצר", "קטגוריה", "כמות במלאי", "E2E-SP-1", "מנוע הדגמה (דמו)", "מסוע", "E2E-SP-2", "פילטר הדגמה (דמו)"];
    const c = (ref: string, i: number) => `<c r="${ref}" t="s"><v>${i}</v></c>`;
    const sheet = `<worksheet><sheetData><row r="1">${c("A1", 0)}${c("B1", 1)}${c("C1", 2)}${c("D1", 3)}</row>`
      + `<row r="2">${c("A2", 4)}${c("B2", 5)}${c("C2", 6)}<c r="D2"><v>3</v></c></row>`
      + `<row r="3">${c("A3", 7)}${c("B3", 8)}<c r="D3"><v>-1</v></c></row></sheetData></worksheet>`;
    const file = zipSync({
      "xl/workbook.xml": strToU8(`<workbook xmlns:r="r"><sheets><sheet name="מלאי" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`),
      "xl/sharedStrings.xml": strToU8(`<sst>${shared.map((x) => `<si><t>${x.replace(/"/g, "&quot;")}</t></si>`).join("")}</sst>`),
      "xl/worksheets/sheet1.xml": strToU8(sheet),
    });
    await page.goto("/import");
    expect(await axe(page)).toEqual([]);
    await page.getByLabel("מה מייבאים").selectOption("spare_parts");
    await page.getByLabel(/קובץ Excel/).setInputFiles({ name: "parts.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(file) });
    await page.getByRole("button", { name: "תצוגה מקדימה" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("parts.xlsx");
    await expect(page.getByText("כמות לא תקינה")).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.getByRole("button", { name: "אישור ושמירה של 1 שורות" }).click();
    await expect(page.getByRole("status")).toContainText("הייבוא נשמר");
    await page.getByRole("link", { name: "למסך חלקי החילוף" }).click();
    const row = page.getByRole("row").filter({ hasText: "E2E-SP-1" });
    await expect(row).toContainText("3");
    await expect(page.getByRole("row").filter({ hasText: "E2E-SP-2" })).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
  });

  test("logout ends the session", async () => {
    await page.goto("/leads");
    await page.getByRole("button", { name: "התנתקות" }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/leads");
    await expect(page).toHaveURL(/\/login/);
  });
});
