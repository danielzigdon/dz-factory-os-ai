import { describe, expect, it } from "vitest";
import { assertMockMode } from "./index";

describe("assertMockMode", () => {
  it("accepts only mock", () => {
    expect(assertMockMode("mock")).toBe("mock");
    expect(() => assertMockMode("live")).toThrow();
    expect(() => assertMockMode(undefined)).toThrow();
  });
});
