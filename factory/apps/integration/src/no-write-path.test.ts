import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createMockAdapter } from "./mock";

// AC4.5: there is no code path that writes to Priority.
const root = path.resolve(__dirname, "../../..");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    if (["node_modules", "generated", ".next", "test-results", "e2e"].includes(f)) return [];
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });
}
const sources = ["apps/integration/src", "apps/web/src", "packages/domain/src", "packages/db/src"].flatMap((d) => files(path.join(root, d)));

describe("AC4.5 no write path to Priority", () => {
  it("the adapter exposes read methods only", () => {
    const ad = createMockAdapter();
    const methods = Object.keys(ad).filter((k) => typeof (ad as unknown as Record<string, unknown>)[k] === "function");
    expect(methods.length).toBeGreaterThan(0);
    for (const m of methods) expect(m, m).toMatch(/^(list|get)[A-Z]/);
  });

  it("no source file makes an outbound HTTP call (fetch, http(s).request, axios, undici)", () => {
    expect(sources.length).toBeGreaterThan(20);
    const hits = sources.filter((f) => {
      let source = readFileSync(f, "utf8");
      // The board polls its own read-only route. Every other fetch remains forbidden.
      if (path.relative(root, f) === "apps/web/src/app/board/view.tsx") {
        source = source.replace('fetch("/api/board", { cache: "no-store", credentials: "same-origin" })', "");
      }
      return /\bfetch\s*\(|\bhttps?\.request\s*\(|\baxios\b|\bundici\b/.test(source);
    });
    expect(hits.map((h) => path.relative(root, h))).toEqual([]);
  });

  it("no source file names an HTTP write verb as a request method or mentions a live Priority mode", () => {
    const verbs = /method\s*:\s*["'`](POST|PUT|PATCH|DELETE)["'`]/i;
    const live = /PRIORITY_MODE\s*[!=]==?\s*["'`]live|createLiveAdapter|odata/i;
    const hits = sources.filter((f) => { const s = readFileSync(f, "utf8"); return verbs.test(s) || live.test(s); });
    expect(hits.map((h) => path.relative(root, h))).toEqual([]);
  });
});
