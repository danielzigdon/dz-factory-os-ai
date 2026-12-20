import { describe, expect, it } from "vitest";
import { matchLead, type MatchIndex } from "./dedup";

const empty: MatchIndex = { customers: [], openLeads: [] };

describe("matchLead (A-01 M1–M4)", () => {
  it("M1: exact business id on a customer → exact, no new customer, needs link review, customerId stays null (TC-DUP-01)", () => {
    const idx: MatchIndex = { customers: [{ id: "c1", businessId: "516123452", phone: null, email: null }], openLeads: [] };
    expect(matchLead({ businessId: "516123452", phone: null, email: null }, idx)).toEqual({
      customerMatch: "exact",
      customerId: null,
      needsLinkReview: true,
      candidateCustomerId: "c1",
      duplicates: [],
    });
  });
  it("M2: business id equals another open lead → duplicate suggestion (TC-DUP-02)", () => {
    const idx: MatchIndex = { customers: [], openLeads: [{ id: "l1", businessId: "516123452", phone: null, email: null }] };
    const r = matchLead({ businessId: "516123452", phone: null, email: null }, idx);
    expect(r.duplicates).toEqual([{ rule: "business_id", leadId: "l1" }]);
    expect(r.customerMatch).toBe("none");
    expect(r.customerId).toBeNull();
  });
  it("M1 also records a duplicate when an open lead shares the business id", () => {
    const idx: MatchIndex = {
      customers: [{ id: "c1", businessId: "516123452", phone: null, email: null }],
      openLeads: [{ id: "l1", businessId: "516123452", phone: null, email: null }],
    };
    const r = matchLead({ businessId: "516123452", phone: null, email: null }, idx);
    expect(r.customerMatch).toBe("exact");
    expect(r.duplicates).toEqual([{ rule: "business_id", leadId: "l1" }]);
  });
  it("M3: phone-only match on customer → suspected, no link (TC-DUP-04)", () => {
    const idx: MatchIndex = { customers: [{ id: "c1", businessId: null, phone: "+972501234567", email: null }], openLeads: [] };
    expect(matchLead({ businessId: null, phone: "+972501234567", email: null }, idx)).toEqual({
      customerMatch: "suspected",
      customerId: null,
      needsLinkReview: false,
      candidateCustomerId: null,
      duplicates: [{ rule: "phone", customerId: "c1" }],
    });
  });
  it("M3: email match on customer and on lead (TC-DUP-05)", () => {
    const idx: MatchIndex = {
      customers: [{ id: "c1", businessId: null, phone: null, email: "info@acme.co.il" }],
      openLeads: [{ id: "l9", businessId: null, phone: null, email: "info@acme.co.il" }],
    };
    const r = matchLead({ businessId: null, phone: null, email: "info@acme.co.il" }, idx);
    expect(r.customerMatch).toBe("suspected");
    expect(r.duplicates).toEqual([
      { rule: "email", customerId: "c1" },
      { rule: "email", leadId: "l9" },
    ]);
  });
  it("M3 on lead only keeps customer match none", () => {
    const idx: MatchIndex = { customers: [], openLeads: [{ id: "l2", businessId: null, phone: "+972501234567", email: null }] };
    const r = matchLead({ businessId: null, phone: "+972501234567", email: null }, idx);
    expect(r.customerMatch).toBe("none");
    expect(r.duplicates).toEqual([{ rule: "phone", leadId: "l2" }]);
  });
  it("M4: nothing matches (TC-DUP-06)", () => {
    expect(matchLead({ businessId: null, phone: "+972501111111", email: null }, empty)).toEqual({
      customerMatch: "none",
      customerId: null,
      needsLinkReview: false,
      candidateCustomerId: null,
      duplicates: [],
    });
  });
  it("null fields never match null fields", () => {
    const idx: MatchIndex = { customers: [{ id: "c1", businessId: null, phone: null, email: null }], openLeads: [] };
    expect(matchLead({ businessId: null, phone: null, email: null }, idx).customerMatch).toBe("none");
  });
  it("unmatched business id falls through to phone/email rules", () => {
    const idx: MatchIndex = {
      customers: [
        { id: "c1", businessId: "000000018", phone: "+972501234567", email: null },
        { id: "c2", businessId: null, phone: "+972509999999", email: "x@y.co" },
      ],
      openLeads: [{ id: "l1", businessId: "000000018", phone: null, email: "z@y.co" }],
    };
    const r = matchLead({ businessId: "516123452", phone: "+972501234567", email: "q@y.co" }, idx);
    expect(r.customerMatch).toBe("suspected");
    expect(r.duplicates).toEqual([{ rule: "phone", customerId: "c1" }]);
  });
});
