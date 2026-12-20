import { describe, expect, it } from "vitest";
import { isValidIsraeliId, normalizeBusinessId, normalizeEmail, normalizePhone } from "./normalize";

describe("normalizeBusinessId (A-01)", () => {
  it("strips non-digits and validates the check digit (TC-DUP-01)", () => {
    expect(normalizeBusinessId("51-612345-2")).toEqual({ valid: "516123452", raw: "51-612345-2" });
  });
  it("keeps raw but no valid id for a bad check digit (TC-DUP-03)", () => {
    expect(normalizeBusinessId("516123453")).toEqual({ valid: null, raw: "516123453" });
  });
  it("pads to 9 digits", () => {
    expect(normalizeBusinessId("18")).toEqual({ valid: "000000018", raw: "18" });
  });
  it("handles Hebrew text, spaces and empty input", () => {
    expect(normalizeBusinessId(" ח.פ. 516 123 452 ").valid).toBe("516123452");
    expect(normalizeBusinessId("")).toEqual({ valid: null, raw: null });
    expect(normalizeBusinessId("   ")).toEqual({ valid: null, raw: null });
    expect(normalizeBusinessId(null)).toEqual({ valid: null, raw: null });
  });
  it("rejects more than 9 digits and all zeros", () => {
    expect(normalizeBusinessId("5161234520").valid).toBeNull();
    expect(normalizeBusinessId("000000000").valid).toBeNull();
  });
  it("isValidIsraeliId", () => {
    expect(isValidIsraeliId("516123452")).toBe(true);
    expect(isValidIsraeliId("12345")).toBe(false);
  });
});

describe("normalizePhone (E.164, +972)", () => {
  it.each([
    ["050-123-4567", "+972501234567"],
    ["0501234567", "+972501234567"],
    ["+972 50 123 4567", "+972501234567"],
    ["972501234567", "+972501234567"],
    ["00972-50-1234567", "+972501234567"],
    ["08-6611769", "+97286611769"],
    ["‏050‑123‑4567", "+972501234567"],
  ])("%s → %s", (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected);
  });
  it.each(["", "abc", "123", "050-12", "+1 212 555 0100", null, undefined])("unparseable %s → null", (raw) => {
    expect(normalizePhone(raw as string | null | undefined)).toBeNull();
  });
});

describe("normalizeEmail", () => {
  it("trims and lowercases only (TC-DUP-05)", () => {
    expect(normalizeEmail(" Info@Acme.co.il ")).toBe("info@acme.co.il");
    expect(normalizeEmail("first.last@gmail.com")).toBe("first.last@gmail.com");
  });
  it("returns null for empty or invalid", () => {
    expect(normalizeEmail("")).toBeNull();
    expect(normalizeEmail("not-an-email")).toBeNull();
    expect(normalizeEmail(null)).toBeNull();
  });
});
