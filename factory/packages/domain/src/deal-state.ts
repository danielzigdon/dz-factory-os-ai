// A-05 opportunity and A-03/A-06 quote state machines (doc 03).
export const OPP_STAGES = ["QUOTED", "NEGOTIATION", "WON", "LOST"] as const;
export type OppStage = (typeof OPP_STAGES)[number];
const OPP_NEXT: Record<OppStage, OppStage[]> = { QUOTED: ["NEGOTIATION", "WON", "LOST"], NEGOTIATION: ["WON", "LOST"], WON: [], LOST: [] };
export const canMoveOpportunity = (from: string, to: string) => (OPP_NEXT[from as OppStage] ?? []).includes(to as OppStage);

export const QUOTE_STATUSES = ["DRAFT", "REVIEW", "APPROVED_INTERNAL", "SENT", "ACCEPTED_CUSTOMER", "SYNC_PENDING", "SYNCED", "ORDER_LINKED", "REJECTED", "EXPIRED"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
const Q_NEXT: Record<QuoteStatus, QuoteStatus[]> = {
  DRAFT: ["REVIEW"],
  REVIEW: ["APPROVED_INTERNAL", "DRAFT"],
  APPROVED_INTERNAL: ["SENT"],
  SENT: ["ACCEPTED_CUSTOMER", "REJECTED", "EXPIRED"],
  ACCEPTED_CUSTOMER: ["SYNC_PENDING"],
  SYNC_PENDING: ["SYNCED"],
  SYNCED: ["ORDER_LINKED"],
  ORDER_LINKED: [],
  REJECTED: [],
  EXPIRED: [],
};
export const canMoveQuote = (from: string, to: string) => (Q_NEXT[from as QuoteStatus] ?? []).includes(to as QuoteStatus);
/** R-22: a new version (back to DRAFT) is allowed from every status except ORDER_LINKED. */
export const canRevise = (status: string) => QUOTE_STATUSES.includes(status as QuoteStatus) && status !== "ORDER_LINKED";

export const LOST_REASONS = ["price", "lead_time", "quality_spec", "competitor", "no_response", "project_cancelled", "other"] as const;
export const OPP_STAGE_LABEL: Record<OppStage, string> = { QUOTED: "הצעה", NEGOTIATION: "משא ומתן", WON: "נסגר בהצלחה", LOST: "הפסד" };
export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = {
  DRAFT: "טיוטה", REVIEW: "בבדיקה", APPROVED_INTERNAL: "אושרה פנימית", SENT: "נשלחה", ACCEPTED_CUSTOMER: "התקבלה אצל הלקוח",
  SYNC_PENDING: "ממתינה לסנכרון", SYNCED: "סונכרנה", ORDER_LINKED: "קושרה להזמנה", REJECTED: "נדחתה", EXPIRED: "פג תוקף",
};
export const LOST_REASON_LABEL: Record<(typeof LOST_REASONS)[number], string> = {
  price: "מחיר", lead_time: "זמן אספקה", quality_spec: "מפרט/איכות", competitor: "מתחרה", no_response: "אין מענה", project_cancelled: "הפרויקט בוטל", other: "אחר",
};
