import "server-only";
import { createHash } from "node:crypto";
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

export const INTENTS = ["risk", "stock", "unhandled", "price", "bottlenecks", "prospects"] as const;
export type Intent = typeof INTENTS[number];
const responseSchema = z.object({
  title: z.string(), rows: z.array(z.object({ detail: z.string(), source: z.string(), version: z.string() })),
  note: z.string(), asOf: z.string(),
});
export type AssistantResponse = z.infer<typeof responseSchema>;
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
const mockAdapter: AssistantAdapter = { async summarize(data) { return responseSchema.parse(data); } };
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

export async function askAssistant(actor: Actor, intent: string, opportunityId?: string, now = new Date()) {
  authorize(actor, "assistant", "read");
  if (!availableIntents(actor).includes(intent as Intent)) throw forbidden();
  if (!await assistantEnabled()) throw forbidden();
  if (!await hitRateLimit("assistant:" + actor.id, await getSetting("ai.requests_per_minute"))) throw tooMany();
  const data: AssistantResponse = { title: "", rows: [], note: "הדמיה סינתטית לקריאה בלבד. כל מסקנה דורשת אימות.", asOf: "" };
  if (intent === "risk") {
    data.title = "הזמנות בסיכון";
    const orders = await listOrders(actor, "risk", now);
    data.rows = orders.slice(0, 30).map((o) => ({ detail: `יתרה ${o.progress.remaining} · יעד ${o.dueAt?.toISOString() ?? "לא אומת"}`,
      source: o.priorityOrderId, version: o.payloadHash + " · " + o.lastSyncedAt.toISOString() }));
    data.note += " סיכון לפי סף ההדגמה של שלושה ימים.";
  } else if (intent === "stock") {
    data.title = "יתרות אבקה מקומיות";
    authorize(actor, "stock", "read");
    const lots = await db.powderLot.findMany({ where: { source: "mock", company: "DEMO-A" }, orderBy: { id: "asc" }, take: 100 });
    data.rows = lots.map((l) => ({ detail: `זמין ${l.availableGrams} · שמור ${l.reservedGrams} · בהסגר ${l.heldGrams} גרם`,
      source: `${l.sku} / ${l.lot} / ${l.location}`, version: l.updatedAt.toISOString() }));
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
      detail: `${g.count} יחידות מעקב · ${g.qty} חלקים`, source: station, version: digest(g.revision) }));
    data.note += " ספירת יחידות נצפות בלבד. סיבת עומס אינה מאומתת.";
  } else if (intent === "prospects") {
    data.title = "טיוטות איתור סינתטיות";
    data.rows = [{ detail: "עסק דוגמה בתחום מסגרות. טיוטה: נשמח להציג שירותי צביעה באבקה.",
      source: "fixture:prospect-01", version: "v1" }];
    data.note += " אין מקור ציבורי מאומת, איש קשר או עניין מוכח. לא נשלחה פנייה.";
  }
  if (!data.rows.length) data.note += " אין נתוני מקור זמינים לאימות.";
  const sourceHash = digest(data);
  data.asOf = now.toISOString();
  const cacheKey = digest([actor.id, actor.role, actor.teamId, intent, opportunityId ?? "", sourceHash, Math.floor(now.getTime()/60_000)]);
  const started = Date.now();
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${cacheKey}, 0))::text`;
    const old = await tx.assistantRun.findUnique({ where: { cacheKey } });
    if (old) return responseSchema.parse(old.response);
    const response = await mockAdapter.summarize(responseSchema.parse(data));
    const run = await tx.assistantRun.create({ data: { cacheKey, actorId: actor.id, intent, sourceHash,
      response, durationMs: Date.now() - started, costUnits: 0 } });
    await audit(tx, { actorId: actor.id, entity: "assistant", entityId: run.id, action: "read", after: { intent, sourceHash, costUnits: 0 } });
    return response;
  });
}
