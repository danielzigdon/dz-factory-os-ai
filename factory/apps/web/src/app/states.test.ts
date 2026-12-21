import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AppError from "./(app)/error";
import NotFound from "./not-found";

// doc 26 §3: every screen has error-with-retry and not-found states in Hebrew, with no internal details.
// No group-level loading.tsx on purpose: it streams a 200 before notFound() runs, which turned A-07's
// forbidden-screen 404 into a 200 (leads.spec "no approvals screen"). Forbidden screens must stay 404.
describe("screen states (doc 26 §3)", () => {
  it("error offers a retry, shows only the reference code and never the server message", () => {
    const err = Object.assign(new Error("PrismaClientKnownRequestError: secret table detail"), { digest: "abc123" });
    const html = renderToStaticMarkup(createElement(AppError, { error: err, reset: () => {} }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("לא הצלחנו לטעון את המסך");
    expect(html).toContain("ניסיון חוזר");
    expect(html).toContain("abc123");
    expect(html).not.toContain("secret");
    expect(html).not.toContain("Prisma");
  });

  it("not-found is Hebrew and links home", () => {
    const html = renderToStaticMarkup(createElement(NotFound));
    expect(html).toContain("הדף לא נמצא");
    expect(html).toContain('href="/"');
  });
});
