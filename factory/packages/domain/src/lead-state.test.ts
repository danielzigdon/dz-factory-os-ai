import { describe, expect, it } from "vitest";
import { LEAD_STATUSES, canTransition } from "./lead-state";

describe("lead state machine (A-05)", () => {
  it("allows the documented path", () => {
    expect(canTransition("NEW", "ASSIGNED")).toBe(true);
    expect(canTransition("ASSIGNED", "CONTACTED")).toBe(true);
    expect(canTransition("CONTACTED", "QUALIFIED")).toBe(true);
    expect(canTransition("TRIAGE", "MERGED")).toBe(true);
  });
  it("rejects skips, terminal exits, unknown and opportunity statuses", () => {
    expect(canTransition("NEW", "QUALIFIED")).toBe(false);
    for (const t of ["QUALIFIED", "DISQUALIFIED", "MERGED"]) for (const s of LEAD_STATUSES) expect(canTransition(t, s)).toBe(false);
    expect(canTransition("NEW", "QUOTED")).toBe(false);
    expect(canTransition("NEW", "WON")).toBe(false);
    expect(canTransition("BOGUS", "NEW")).toBe(false);
  });
});
