import { expect, request, test } from "@playwright/test";

// CONTROL-QA-01 P0-2: a request with no role cookie, or an unknown value, must never receive manager-only data.
// The project default storageState carries yc_role=manager for the other suites, so these contexts override it with an empty jar.
const BASE = "http://localhost:3100";

for (const [label, cookie] of [["no cookie", undefined], ["unknown role value", "yc_role=admin"], ["empty role value", "yc_role="]] as const) {
  test(`fail-closed: ${label} → no manager-only data in S01 or S03`, async () => {
    const ctx = await request.newContext({ baseURL: BASE, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: cookie ? { cookie } : {} });
    const s01 = await (await ctx.get("/s01")).text();
    const s03 = await (await ctx.get("/s03/C-101")).text();
    expect(s01).not.toMatch(/126,500|126500/);
    expect(s03).not.toMatch(/estimatedCost|marginPct|supplierPowderPricePerKg/);
    await ctx.dispose();
  });
}

test("manager cookie still receives manager data (positive control)", async () => {
  const ctx = await request.newContext({ baseURL: BASE, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { cookie: "yc_role=manager" } });
  expect(await (await ctx.get("/s03/C-101")).text()).toMatch(/estimatedCost/);
  await ctx.dispose();
});

// CONTROL-QA-01 P2-1: the app shell must not log a console error on first load (favicon 404).
test("app shell: no console errors or failed requests on first load of S01", async ({ page }) => {
  const bad: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") bad.push(m.text()); });
  page.on("response", (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
  await page.goto("/s01");
  await page.waitForLoadState("networkidle");
  expect(bad).toEqual([]);
});
