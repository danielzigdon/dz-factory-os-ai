import { describe, expect, it } from "vitest";
import { allowedMoves, classifyMove, DEMO_ROUTES, parseRoute } from "./floor-routes";

const route = DEMO_ROUTES[0]!;
describe("LOCAL-13 route rules", () => {
  it("allows the next station and a skip over a skippable step only", () => {
    expect(classifyMove(route, "RECEIVING", "PREP")).toEqual({ to: "PREP", kind: "next", skipped: [] });
    expect(classifyMove(route, "RECEIVING", "COATING")).toEqual({ to: "COATING", kind: "skip", skipped: ["PREP"] });
    expect(classifyMove(route, "RECEIVING", "COOLING")).toBeNull(); // COATING is not skippable
    expect(classifyMove(route, "PREP", "COATING")?.kind).toBe("next");
    expect(classifyMove(route, "COATING", "QUALITY")).toBeNull();
  });
  it("allows only listed returns, never staying in place or going back elsewhere", () => {
    expect(classifyMove(route, "QUALITY", "PREP")).toEqual({ to: "PREP", kind: "return", skipped: [] });
    expect(classifyMove(route, "QUALITY", "COATING")?.kind).toBe("return");
    expect(classifyMove(route, "QUALITY", "RECEIVING")).toBeNull();
    expect(classifyMove(route, "PACKING", "QUALITY")).toBeNull();
    expect(classifyMove(route, "QUALITY", "QUALITY")).toBeNull();
    expect(allowedMoves(route, "PACKING")).toEqual([]);
    expect(allowedMoves(route, "UNKNOWN")).toEqual([]);
  });
  it("ignores malformed stored steps instead of trusting them", () => {
    const r = parseRoute({ code: "X", name: "x", version: 1, steps: [{ station: "A" }, { nope: 1 }, { station: "B" }], returns: "bad" });
    expect(r.steps).toEqual([{ station: "A" }, { station: "B" }]);
    expect(r.returns).toEqual([]);
  });
});
