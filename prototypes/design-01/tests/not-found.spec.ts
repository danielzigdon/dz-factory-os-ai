import { expect, test } from "@playwright/test";

// CONTROL-QA-01 P2-2: HTTP status must match the page. Known ids → 200; unknown ids → 404 with the not-found page.
for (const id of ["C-101", "C-102", "L-2041"]) {
  test(`S03 /${id}: HTTP 200 for a known id`, async ({ request }) => {
    expect((await request.get(`/s03/${id}`)).status()).toBe(200);
  });
}

for (const id of ["C-999", "L-1", "constructor", "__proto__", "%3Cscript%3E"]) {
  test(`S03 /${id}: HTTP 404 with the not-found page for an unknown id`, async ({ request }) => {
    const res = await request.get(`/s03/${id}`);
    expect(res.status()).toBe(404);
    expect(await res.text()).toContain("הרשומה לא נמצאה");
  });
}
