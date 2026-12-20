import { describe, expect, it } from "vitest";
import { MATRIX, ROLES, allowed, grantFor, redactSensitive, requiresMfa, type Actor } from "./rbac";

const actor = (role: string, over: Partial<Actor> = {}): Actor => ({ id: "u1", role, teamId: "t1", active: true, ...over });

describe("RBAC matrix", () => {
  it("unknown role fails closed (TC-AUTH-10)", () => {
    expect(grantFor("hacker", "leads", "read")).toBeNull();
    expect(allowed(actor("hacker"), "leads", "read")).toBe(false);
  });
  it("inactive user is denied everything (TC-AUTH-08)", () => {
    expect(allowed(actor("manager", { active: false }), "leads", "read")).toBe(false);
  });
  it.each([
    ["quotes", "approve"], ["approvals", "decide"], ["supplier_prices", "write"],
    ["margin", "read"], ["users", "invite"], ["settings", "write"], ["price_lists", "write"], ["cost", "read"],
  ] as const)("deputy denied %s:%s (TC-AUTH-12, A-07)", (r, a) => {
    expect(allowed(actor("deputy"), r, a)).toBe(false);
  });
  it("deputy has team scope on leads", () => {
    expect(grantFor("deputy", "leads", "assign")).toBe("team");
    expect(allowed(actor("deputy"), "leads", "update", { ownerId: "x", teamId: "t1" })).toBe(true);
    expect(allowed(actor("deputy"), "leads", "update", { ownerId: "x", teamId: "t2" })).toBe(false);
    expect(allowed(actor("deputy", { teamId: null }), "leads", "update", { ownerId: "x", teamId: null })).toBe(false);
    expect(allowed(actor("deputy"), "leads", "update", { ownerId: "u1", teamId: "t9" })).toBe(true);
  });
  it("sales has own scope on leads and no merge/assign", () => {
    expect(allowed(actor("sales"), "leads", "update", { ownerId: "u1" })).toBe(true);
    expect(allowed(actor("sales"), "leads", "update", { ownerId: "u2", actingOwnerId: "u1" })).toBe(true);
    expect(allowed(actor("sales"), "leads", "update", { ownerId: "u2" })).toBe(false);
    expect(allowed(actor("sales"), "leads", "merge")).toBe(false);
    expect(allowed(actor("sales"), "leads", "assign")).toBe(false);
  });
  it("manager has all-scope", () => {
    expect(allowed(actor("manager"), "leads", "merge", { ownerId: "z" })).toBe(true);
  });
  it("tv sees only the board", () => {
    expect(MATRIX.tv).toEqual([{ resource: "tv_board", action: "read", scope: "all" }]);
  });
  it("MFA required for admin-capable roles only (A-02, TC-AUTH-13)", () => {
    expect(requiresMfa("manager")).toBe(true);
    expect(requiresMfa("user_admin")).toBe(true);
    expect(requiresMfa("sales")).toBe(false);
    expect(requiresMfa("deputy")).toBe(false);
    expect(requiresMfa("tv")).toBe(false);
    expect(requiresMfa("nobody")).toBe(false);
  });
  it("every role has at least one grant", () => {
    for (const r of ROLES) expect(MATRIX[r].length).toBeGreaterThan(0);
  });
});

describe("redactSensitive (TC-AUTH-11)", () => {
  const doc = {
    id: "q1", total: 100, cost: 60, margin: 40,
    lines: [{ qty: 2, estimated_cost: 10, supplier_price: 3, nested: { expectedMargin: 1, at: new Date(0) } }],
  };
  const keys = (v: unknown, acc = new Set<string>()): Set<string> => {
    if (Array.isArray(v)) v.forEach((x) => keys(x, acc));
    else if (v && typeof v === "object" && !(v instanceof Date)) for (const [k, x] of Object.entries(v)) { acc.add(k); keys(x, acc); }
    return acc;
  };
  it.each(["sales", "deputy", "tv", "unknown"])("%s gets no cost/margin keys at any depth", (role) => {
    const k = keys(redactSensitive(doc, role));
    for (const banned of ["cost", "margin", "estimated_cost", "supplier_price", "expectedMargin"]) expect(k.has(banned)).toBe(false);
    expect(k.has("total")).toBe(true);
  });
  it("manager and finance keep everything", () => {
    expect(redactSensitive(doc, "manager")).toBe(doc);
    expect(redactSensitive(doc, "finance")).toBe(doc);
  });
  it("keeps Date instances", () => {
    const r = redactSensitive(doc, "sales");
    expect(r.lines[0]?.nested.at).toBeInstanceOf(Date);
  });
});
