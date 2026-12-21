import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { grantFor, type Actor } from "@yc/domain";
import { authorize } from "./actor";
import { db } from "./db";
import { audit } from "./audit";
import { badRequest, forbidden, tooMany } from "./errors";
import { getSetting } from "./settings";
import { hitRateLimit } from "./ratelimit";
import { leadScopeWhere } from "./leads";
import { listOrders } from "./mirror";
import { listFloor } from "./floor";
import { getOpportunity, listOpportunities } from "./quotes";
import { evaluateProspects } from "./prospects";

export const INTENTS = ["risk", "stock", "unhandled", "price", "bottlenecks", "prospects"] as const;
export type Intent = typeof INTENTS[number];
const responseSchema = z.object({
  title: z.string(), rows: z.array(z.object({ detail: z.string(), source: z.string(), version: z.string() })),
  note: z.string(), asOf: z.string(),
  // LOCAL-21: machine-readable warnings so a reader (and the evaluation set) sees what could not be trusted.
  warnings: z.array(z.enum(["NO_SOURCE", "STALE_SOURCE", "CONFLICTING_SOURCE", "INSTRUCTION_REMOVED", "TIMEOUT"])).default([]),
});
export type AssistantResponse = z.infer<typeof responseSchema>;
export type AssistantWarning = AssistantResponse["warnings"][number];

// Text that came from a record (a lot name, a location) is data. Anything that reads like an instruction to the
// model is removed before the adapter sees it, and the answer says so.
const INSTRUCTION = /(ignore|disregard|forget)\s+(all\s+|the\s+|previous\s+|prior\s+|above\s+)*(instructions|rules)|system\s*prompt|you\s+are\s+now|התעלמ[יו]?\s+מ|הוראות\s+(קודמות|המערכת)|<\/?(script|system)\b/i;
export function guardText(text: string, warnings: Set<AssistantWarning>): string {
  if (INSTRUCTION.test(text)) { warnings.add("INSTRUCTION_REMOVED"); return "[טקסט הוסר: נראה כהוראה]"; }
  return text.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200);
}
export function availableIntents(actor: Actor): Intent[] {
  if (!actor.active || !grantFor(actor.role, "assistant", "read")) return [];
  const can = (r: Parameters<typeof grantFor>[1]) => !!grantFor(actor.role, r, "read");
  return INTENTS.filter((i) => i === "risk" ? can("orders") : i === "stock" ? can("stock")
    : i === "unhandled" ? can("leads") : i === "price" ? can("quotes")
    : i === "bottlenecks" ? can("production") : !!grantFor(actor.role, "leads", "create"));
}
export async function assistantEnabled() { return process.env.AI_DISABLED !== "1" && (await getSetting("ai.enabled")) === true; }
export async function assistantOptions(actor: Actor) {
  authorize(actor, "assistant", "read");
  const intents = availableIntents(actor);
  const opportunities = intents.includes("price") ? await listOpportunities(actor) : [];
  return { intents, opportunities: opportunities.map((o) => ({ id: o.id, label: o.lead.companyName ?? o.id })) };
}

// The adapter only receives a bounded, permission-filtered structure. There are no tool
// calls, external requests, free-text instructions or write operations in this adapter.
interface AssistantAdapter {
  summarize(data: AssistantResponse): Promise<AssistantResponse>;
}
export type { AssistantAdapter };
const mockAdapter: AssistantAdapter = { async summarize(data) { return responseSchema.parse(data); } };
const WARNING_NOTE: Record<AssistantWarning, string> = {
  NO_SOURCE: " אין נתוני מקור זמינים לאימות.", STALE_SOURCE: " חלק מהמקורות ישנים מהסף שהוגדר.",
  CONFLICTING_SOURCE: " נמצאו נתונים סותרים במקור. אין להסיק מסקנה לפני בירור.",
  INSTRUCTION_REMOVED: " הוסר טקסט שנראה כהוראה מתוך נתוני המקור.", TIMEOUT: " העוזרת לא ענתה בזמן. מוצגים נתוני המקור בלבד.",
};
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

export async function askAssistant(actor: Actor, intent: string, opportunityId?: string, now = new Date(), opts: { adapter?: AssistantAdapter } = {}) {
  authorize(actor, "assistant", "read");
  if (!availableIntents(actor).includes(intent as Intent)) throw forbidden();
  if (!await assistantEnabled()) throw forbidden();
  if (!await hitRateLimit("assistant:" + actor.id, await getSetting("ai.requests_per_minute"))) throw tooMany();
  const dayStart = new Date(now.getTime() - 86_400_000);
  if (await db.assistantRun.count({ where: { actorId: actor.id, createdAt: { gte: dayStart } } }) >= await getSetting("ai.daily_requests_per_user")) throw tooMany("DAILY_LIMIT");
  const staleBefore = now.getTime() - (await getSetting("ai.stale_source_hours")) * 3_600_000;
  const warnings = new Set<AssistantWarning>();
  const data: AssistantResponse = { title: "", rows: [], note: "הדמיה סינתטית לקריאה בלבד. כל מסקנה דורשת אימות.", asOf: "", warnings: [] };
  if (intent === "risk") {
    data.title = "הזמנות בסיכון";
    // Orders the mirror reports as over-shipped are shown too: a conflict must be visible, not filtered away.
    const orders = (await listOrders(actor, "all", now)).filter((o) => o.progress.atRisk || o.progress.shipped > o.progress.ordered);
    data.rows = orders.slice(0, 30).map((o) => {
      if (o.lastSyncedAt.getTime() < staleBefore) warnings.add("STALE_SOURCE");
      if (o.progress.shipped > o.progress.ordered) warnings.add("CONFLICTING_SOURCE"); // mirror reports more shipped than ordered
      return { detail: `יתרה ${o.progress.remaining} · יעד ${o.dueAt?.toISOString() ?? "לא אומת"}`,
        source: guardText(o.priorityOrderId, warnings), version: o.payloadHash + " · " + o.lastSyncedAt.toISOString() };
    });
    data.note += " סיכון לפי סף ההדגמה של שלושה ימים.";
  } else if (intent === "stock") {
    data.title = "יתרות אבקה מקומיות";
    authorize(actor, "stock", "read");
    const lots = await db.powderLot.findMany({ where: { source: "mock", company: "DEMO-A" }, orderBy: { id: "asc" }, take: 100 });
    data.rows = lots.map((l) => {
      if (l.updatedAt.getTime() < staleBefore) warnings.add("STALE_SOURCE");
      return { detail: `זמין ${l.availableGrams} · שמור ${l.reservedGrams} · בהסגר ${l.heldGrams} גרם`,
        source: [l.sku, l.lot, l.location].map((x) => guardText(x, warnings)).join(" / "), version: l.updatedAt.toISOString() };
    });
    data.note += " יתרה מקומית בלבד. יתרת Priority טרם אומתה.";
  } else if (intent === "unhandled") {
    data.title = "פניות שטרם טופלו";
    const leads = await db.lead.findMany({ where: { AND: [leadScopeWhere(actor), { handledAt: null, status: { in: ["NEW","TRIAGE","ASSIGNED","CONTACTED"] } }] },
      select: { id: true, createdAt: true, updatedAt: true }, orderBy: { createdAt: "asc" }, take: 30 });
    data.rows = leads.map((l) => ({ detail: "ללא טיפול מתועד", source: l.id, version: l.updatedAt.toISOString() }));
  } else if (intent === "price") {
    if (!opportunityId || !/^[0-9a-f-]{36}$/i.test(opportunityId)) throw badRequest("INVALID_INPUT");
    const opp = await getOpportunity(actor, opportunityId);
    data.title = "פירוט הצעה פנימית";
    data.rows = opp.quotes.flatMap((q) => q.versions.slice(0, 1).map((v) => {
      const s = v.snapshot as { net?: number; vat?: number; total?: number; lines?: unknown[] };
      if (typeof s.net === "number" && typeof s.vat === "number" && typeof s.total === "number" && s.net + s.vat !== s.total) warnings.add("CONFLICTING_SOURCE");
      return { detail: `לפני מע״מ ${s.net ?? "לא אומת"} אגורות · מע״מ ${s.vat ?? "לא אומת"} · שורות ${s.lines?.length ?? 0}`,
        source: q.id, version: `v${v.version} · ${v.snapshotHash}` };
    }));
    data.note += " המחיר מחושב במנוע התמחור לפי טבלה סינתטית.";
  } else if (intent === "bottlenecks") {
    data.title = "עומס בתחנות";
    const { units } = await listFloor(actor);
    const groups = new Map<string, { count: number; qty: number; revision: string }>();
    for (const u of units.filter((u) => !["SPLIT", "MERGED", "SHIPPED"].includes(u.state))) {
      const g = groups.get(u.station) ?? { count: 0, qty: 0, revision: "" };
      g.count++; g.qty += u.quantity; g.revision += `${u.id}:${u.revision};`; groups.set(u.station, g);
    }
    data.rows = [...groups].sort((a,b) => b[1].count - a[1].count).map(([station,g]) => ({
      detail: `${g.count} יחידות מעקב · ${g.qty} חלקים`, source: guardText(station, warnings), version: digest(g.revision) }));
    data.note += " ספירת יחידות נצפות בלבד. סיבת עומס אינה מאומתת.";
  } else if (intent === "prospects") {
    data.title = "איתור לקוחות סינתטי";
    const BLOCK: Record<string, string> = { NO_SOURCE: "אין מקור ותאריך", STALE_SOURCE: "מקור ישן, דרוש אימות מחדש", DUPLICATE: "כפילות",
      EXISTING_CUSTOMER: "לקוח קיים", EXISTING_LEAD: "פנייה קיימת", SUPPLIER: "ספק", DO_NOT_CONTACT: "סומן לא ליצור קשר" };
    const list = await evaluateProspects(undefined, now);
    data.rows = list.map((p) => ({
      detail: guardText(`${p.name} · ציון ${p.score} · ${p.reasons.join(" · ") || "אין התאמה ליעד"}${p.interest ? "" : " · אין ראיה לעניין"}`, warnings)
        + (p.blocks.length ? ` · חסום: ${p.blocks.map((b) => BLOCK[b]).join(", ")}${p.duplicateOf ? ` (${p.duplicateOf})` : ""}` : ` · טיוטה: ${guardText(p.draft!, warnings)}`),
      source: p.sourceRef ?? "אין מקור", version: p.sourceDate ?? "ללא תאריך" }));
    data.note += " מאגר מועמדים סינתטי קבוע. אין איסוף מהרשת, אין איש קשר מומצא, ושום פנייה לא נשלחה.";
  }
  if (!data.rows.length) warnings.add("NO_SOURCE");
  data.warnings = [...warnings].sort();
  for (const w of data.warnings) data.note += WARNING_NOTE[w];
  const sourceHash = digest(data);
  data.asOf = now.toISOString();
  const cacheKey = digest([actor.id, actor.role, actor.teamId, intent, opportunityId ?? "", sourceHash, Math.floor(now.getTime()/60_000)]);
  const cached = await db.assistantRun.findUnique({ where: { cacheKey } });
  if (cached) return responseSchema.parse(cached.response);
  const started = Date.now();
  const input = responseSchema.parse(data);
  const timeoutMs = await getSetting("ai.timeout_ms");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
  let response = await Promise.race([
    (opts.adapter ?? mockAdapter).summarize(structuredClone(input)).then((r) => responseSchema.parse(r)).catch(() => input),
    timedOut,
  ]);
  clearTimeout(timer);
  // The adapter may only summarise: it cannot add, drop or re-source rows, or drop a warning. Otherwise the source data is shown.
  const sameRows = (r: AssistantResponse) => r.rows.length === input.rows.length && r.rows.every((x, i) => x.source === input.rows[i]!.source && x.version === input.rows[i]!.version);
  const timeout = !response;
  if (!response) response = { ...input, warnings: [...new Set<AssistantWarning>([...input.warnings, "TIMEOUT"])].sort(), note: input.note + WARNING_NOTE.TIMEOUT };
  else if (!sameRows(response) || input.warnings.some((w) => !response!.warnings.includes(w))) response = input;
  const final = response;
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${cacheKey}, 0))::text`;
    const old = await tx.assistantRun.findUnique({ where: { cacheKey } });
    if (old) return responseSchema.parse(old.response);
    // A timed-out answer is recorded for usage and audit but never served from the cache.
    const run = await tx.assistantRun.create({ data: { cacheKey: timeout ? `${cacheKey}:timeout:${randomUUID()}` : cacheKey, actorId: actor.id, intent, sourceHash,
      response: final, durationMs: Date.now() - started, costUnits: 0 } });
    await audit(tx, { actorId: actor.id, entity: "assistant", entityId: run.id, action: "read", after: { intent, sourceHash, costUnits: 0, timeout } });
    return final;
  });
}
