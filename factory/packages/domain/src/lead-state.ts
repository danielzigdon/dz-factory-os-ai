// A-05 lead state machine. QUOTED/WON live on opportunities, never on leads.
export const LEAD_STATUSES = ["NEW", "TRIAGE", "ASSIGNED", "CONTACTED", "QUALIFIED", "DISQUALIFIED", "MERGED"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

const NEXT: Record<LeadStatus, LeadStatus[]> = {
  NEW: ["TRIAGE", "ASSIGNED", "MERGED", "DISQUALIFIED"],
  TRIAGE: ["ASSIGNED", "DISQUALIFIED", "MERGED"],
  ASSIGNED: ["ASSIGNED", "CONTACTED", "DISQUALIFIED", "MERGED"],
  CONTACTED: ["QUALIFIED", "DISQUALIFIED", "ASSIGNED"],
  QUALIFIED: [],
  DISQUALIFIED: [],
  MERGED: [],
};

export function canTransition(from: string, to: string): boolean {
  return (NEXT[from as LeadStatus] ?? []).includes(to as LeadStatus);
}

export const OPEN_LEAD_STATUSES: LeadStatus[] = ["NEW", "TRIAGE", "ASSIGNED", "CONTACTED"];
export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  NEW: "חדשה", TRIAGE: "למיון", ASSIGNED: "שויכה", CONTACTED: "נוצר קשר",
  QUALIFIED: "הוסמכה", DISQUALIFIED: "נפסלה", MERGED: "מוזגה",
};
