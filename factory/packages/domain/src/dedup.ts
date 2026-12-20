// A-01 matching rules M1–M4. Human approval is always required to link or merge.

export type MatchRule = "business_id" | "phone" | "email";
export type CustomerMatch = "exact" | "suspected" | "none";

export interface Keys {
  businessId: string | null;
  phone: string | null;
  email: string | null;
}
export interface MatchIndex {
  customers: (Keys & { id: string })[];
  openLeads: (Keys & { id: string })[];
}
export type Duplicate = { rule: MatchRule; leadId: string } | { rule: MatchRule; customerId: string };

export interface MatchResult {
  customerMatch: CustomerMatch;
  /** Always null at intake: linking needs a person (M1) or never happens automatically (M3). */
  customerId: null;
  needsLinkReview: boolean;
  candidateCustomerId: string | null;
  duplicates: Duplicate[];
}

export function matchLead(input: Keys, index: MatchIndex): MatchResult {
  const duplicates: Duplicate[] = [];

  if (input.businessId) {
    const customer = index.customers.find((c) => c.businessId === input.businessId);
    for (const l of index.openLeads) if (l.businessId === input.businessId) duplicates.push({ rule: "business_id", leadId: l.id });
    if (customer) {
      return { customerMatch: "exact", customerId: null, needsLinkReview: true, candidateCustomerId: customer.id, duplicates };
    }
    if (duplicates.length) {
      return { customerMatch: "none", customerId: null, needsLinkReview: false, candidateCustomerId: null, duplicates };
    }
  }

  let suspectedCustomer = false;
  for (const rule of ["phone", "email"] as const) {
    const v = input[rule];
    if (!v) continue;
    for (const c of index.customers) {
      if (c[rule] === v) {
        duplicates.push({ rule, customerId: c.id });
        suspectedCustomer = true;
      }
    }
    for (const l of index.openLeads) if (l[rule] === v) duplicates.push({ rule, leadId: l.id });
  }
  return {
    customerMatch: suspectedCustomer ? "suspected" : "none",
    customerId: null,
    needsLinkReview: false,
    candidateCustomerId: null,
    duplicates,
  };
}
