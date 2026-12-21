import "server-only";
import { normalizeBusinessId, normalizePhone } from "@yc/domain";
import { db } from "./db";

// LOCAL-22: synthetic prospecting. A fixed, invented candidate set stands in for public search; nothing is collected
// from the internet and nothing is sent. Targeting values are demo defaults (ממתין להחלטה).
export const TARGET = { industries: ["מסגרות", "מעקות", "ריהוט מתכת"], regions: ["מרכז", "שפלה"], capabilities: ["חלקים גדולים", "סדרות קטנות"] };
export const SOURCE_MAX_AGE_DAYS = 365;

export interface ProspectFixture {
  id: string; name: string; industry: string; region: string; capabilities: string[];
  businessId?: string; phone?: string;
  sourceRef?: string; sourceDate?: string; // where and when the public fact was seen
  contactRole?: string;                    // a public professional role only; never an invented person
  interestEvidence?: { ref: string; date: string };
  doNotContact?: boolean;
}
export const PROSPECT_FIXTURES: ProspectFixture[] = [
  { id: "fx-01", name: "מסגריית הדגמה א׳ (דמו)", industry: "מסגרות", region: "מרכז", capabilities: ["חלקים גדולים"], businessId: "514000001",
    sourceRef: "fixture:registry-01", sourceDate: "2026-10-01", contactRole: "מנהל/ת רכש" },
  { id: "fx-02", name: "מעקות הדגמה (דמו)", industry: "מעקות", region: "שפלה", capabilities: ["סדרות קטנות", "חלקים גדולים"],
    sourceRef: "fixture:catalog-02", sourceDate: "2026-11-15", contactRole: "מנהל/ת ייצור", interestEvidence: { ref: "fixture:inquiry-02", date: "2026-11-20" } },
  { id: "fx-03", name: "רהיטי מתכת בלי מקור (דמו)", industry: "ריהוט מתכת", region: "מרכז", capabilities: ["סדרות קטנות"] },
  { id: "fx-04", name: "מסגריית מקור ישן (דמו)", industry: "מסגרות", region: "צפון", capabilities: [], sourceRef: "fixture:registry-04", sourceDate: "2024-05-01" },
  { id: "fx-05", name: "מסגריית הדגמה א׳ סניף (דמו)", industry: "מסגרות", region: "מרכז", capabilities: ["חלקים גדולים"], businessId: "514000001",
    sourceRef: "fixture:registry-05", sourceDate: "2026-10-03", contactRole: "מנהל/ת רכש" },
  { id: "fx-06", name: "לא ליצור קשר (דמו)", industry: "מעקות", region: "מרכז", capabilities: ["חלקים גדולים"], sourceRef: "fixture:registry-06", sourceDate: "2026-09-01", doNotContact: true },
  { id: "fx-07", name: "צבעי השפלה (דמו)", industry: "צבעים", region: "שפלה", capabilities: [], sourceRef: "fixture:registry-07", sourceDate: "2026-09-10" },
];

export type ProspectBlock = "NO_SOURCE" | "STALE_SOURCE" | "DUPLICATE" | "EXISTING_CUSTOMER" | "EXISTING_LEAD" | "SUPPLIER" | "DO_NOT_CONTACT";
const norm = (s: string) => s.replace(/\(דמו\)/g, "").replace(/["'׳״.\-\s]/g, "").toLowerCase();

/** Score with reasons, dedupe, apply exclusions, and write a draft only when nothing blocks it. Never sends. */
export async function evaluateProspects(fixtures: ProspectFixture[] = PROSPECT_FIXTURES, now = new Date()) {
  const [customers, leads, suppliers] = await Promise.all([
    db.customer.findMany({ where: { mergedIntoId: null }, select: { legalName: true, businessId: true, phoneNormalized: true } }),
    db.lead.findMany({ where: { status: { not: "MERGED" } }, select: { companyName: true, businessId: true, phoneNormalized: true } }),
    db.supplier.findMany({ select: { name: true } }),
  ]);
  const seen = new Map<string, string>();
  return fixtures.map((f) => {
    const bid = normalizeBusinessId(f.businessId ?? null).valid ?? f.businessId ?? null;
    const phone = normalizePhone(f.phone ?? null);
    const blocks: ProspectBlock[] = [];
    const ageDays = f.sourceDate ? (now.getTime() - new Date(f.sourceDate).getTime()) / 86_400_000 : null;
    if (!f.sourceRef || !f.sourceDate || !Number.isFinite(ageDays)) blocks.push("NO_SOURCE");
    else if (ageDays! > SOURCE_MAX_AGE_DAYS) blocks.push("STALE_SOURCE");
    const key = bid ? `b:${bid}` : `n:${norm(f.name)}`;
    if (seen.has(key)) blocks.push("DUPLICATE"); else seen.set(key, f.id);
    if (customers.some((c) => (bid && c.businessId === bid) || (phone && c.phoneNormalized === phone) || norm(c.legalName) === norm(f.name))) blocks.push("EXISTING_CUSTOMER");
    if (leads.some((l) => (bid && l.businessId === bid) || (phone && l.phoneNormalized === phone) || (l.companyName && norm(l.companyName) === norm(f.name)))) blocks.push("EXISTING_LEAD");
    if (suppliers.some((s) => norm(s.name) === norm(f.name))) blocks.push("SUPPLIER");
    if (f.doNotContact) blocks.push("DO_NOT_CONTACT");
    const reasons: string[] = [];
    let score = 0;
    if (TARGET.industries.includes(f.industry)) { score += 40; reasons.push(`ענף ${f.industry}`); }
    if (TARGET.regions.includes(f.region)) { score += 20; reasons.push(`אזור ${f.region}`); }
    const caps = f.capabilities.filter((c) => TARGET.capabilities.includes(c));
    if (caps.length) { score += 20; reasons.push(`צורך: ${caps.join(", ")}`); }
    const interest = !!f.interestEvidence?.ref && !!f.interestEvidence.date;
    if (interest) { score += 20; reasons.push(`עניין מתועד (${f.interestEvidence!.ref}, ${f.interestEvidence!.date})`); }
    const draft = blocks.length ? null
      : `${f.contactRole ? `לכבוד ${f.contactRole}` : "שלום"}, ראינו ש${f.name.replace(/\s*\(דמו\)/, "")} עוסקת ב${f.industry}. נשמח להציג שירותי צביעה באבקה${caps.length ? ` ל${caps.join(" ול")}` : ""}. (טיוטה, לא נשלחה)`;
    return { id: f.id, name: f.name, sourceRef: f.sourceRef ?? null, sourceDate: f.sourceDate ?? null, contactRole: f.contactRole ?? null,
      score, reasons, interest, blocks, draft, duplicateOf: blocks.includes("DUPLICATE") ? seen.get(key)! : null };
  }).sort((a, b) => Number(a.blocks.length > 0) - Number(b.blocks.length > 0) || b.score - a.score);
}
