import { describe, expect, it } from "vitest";
import { previewGuard } from "./preview-setup";

const NEON = "postgresql://owner:secret@ep-x.example.test/neondb?sslmode=require";

describe("Preview setup guard", () => {
  it("setup refuses Production and missing secrets, skips outside Preview", () => {
    const ok = { VERCEL_ENV: "preview", DATABASE_URL: NEON, YC_WEB_DB_PASSWORD: "p".repeat(32), SEED_DEMO_PASSWORD: "d".repeat(16) };
    expect(previewGuard(ok as never)).toBeNull();
    expect(previewGuard({ ...ok, VERCEL_ENV: "production" } as never)).toMatch(/^refusing: Production/);
    expect(previewGuard({ ...ok, VERCEL_ENV: "development" } as never)).toMatch(/^skipped/);
    expect(previewGuard({ ...ok, YC_WEB_DB_PASSWORD: "short" } as never)).toMatch(/^refusing/);
    expect(previewGuard({ ...ok, SEED_DEMO_PASSWORD: undefined } as never)).toMatch(/^refusing/);
  });
});
