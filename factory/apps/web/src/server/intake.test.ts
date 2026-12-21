import { beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/intake/route";
import { db } from "./db";
import { sign } from "./intake";
import { resetDb } from "@/test/helpers";

beforeEach(resetDb);

let n = 0;
function req(payload: Record<string, unknown>, opts: { badSig?: boolean; noSig?: boolean; ts?: number } = {}) {
  const body = JSON.stringify({ source: "website", eventId: `ev-${++n}`, contactName: "איש קשר (דמו)", ...payload });
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const headers = new Headers({ "content-type": "application/json" });
  if (!opts.noSig) {
    headers.set("x-yc-timestamp", ts);
    headers.set("x-yc-signature", opts.badSig ? sign(body, ts, "wrong") : sign(body, ts));
  }
  return new Request("http://localhost/api/intake", { method: "POST", body, headers });
}

describe("POST /api/intake (AC1.6, A-01)", () => {
  it("401 without or with a wrong signature, and for stale timestamps", async () => {
    expect((await POST(req({}, { noSig: true }))).status).toBe(401);
    expect((await POST(req({}, { badSig: true }))).status).toBe(401);
    expect((await POST(req({}, { ts: Math.floor(Date.now() / 1000) - 3600 }))).status).toBe(401);
    expect(await db.lead.count()).toBe(0);
  });

  it("400 on an invalid payload", async () => {
    expect((await POST(req({ source: "fax" }))).status).toBe(400);
  });

  it("429 beyond the per-minute limit", async () => {
    await db.setting.create({ data: { key: "intake.rate_limit_per_minute", value: 3 } });
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await POST(req({}))).status);
    expect(codes).toEqual([201, 201, 201, 429]);
  });

  it("TC-DUP-01: valid business id of an existing customer → exact, link review, no new customer", async () => {
    const c = await db.customer.create({ data: { legalName: "לקוח (דמו)", businessId: "516123452" } });
    const res = await POST(req({ businessId: "51-612345-2" }));
    expect(res.status).toBe(201);
    const { leadId } = await res.json();
    const lead = await db.lead.findUniqueOrThrow({ where: { id: leadId } });
    expect(lead).toMatchObject({ businessId: "516123452", customerMatch: "exact", needsLinkReview: true, customerId: null });
    expect(await db.customer.count()).toBe(1);
    expect(await db.leadDuplicate.count({ where: { leadId, candidateCustomerId: c.id } })).toBe(1);
  });

  it("TC-DUP-02: second lead with same business id from WhatsApp → one business_id duplicate row", async () => {
    await db.customer.create({ data: { legalName: "לקוח (דמו)", businessId: "516123452" } });
    const first = await (await POST(req({ businessId: "516123452" }))).json();
    const second = await (await POST(req({ businessId: "516123452", source: "whatsapp" }))).json();
    expect(await db.leadDuplicate.count({ where: { leadId: second.leadId, matchRule: "business_id", candidateLeadId: first.leadId } })).toBe(1);
    expect(await db.customer.count()).toBe(1);
  });

  it("TC-DUP-03: bad check digit keeps raw, no business match", async () => {
    await db.customer.create({ data: { legalName: "לקוח (דמו)", businessId: "516123452" } });
    const { leadId } = await (await POST(req({ businessId: "516123453" }))).json();
    expect(await db.lead.findUniqueOrThrow({ where: { id: leadId } })).toMatchObject({ businessId: null, businessIdRaw: "516123453", customerMatch: "none" });
  });

  it("TC-DUP-04: phone match → suspected, customer stays null", async () => {
    await db.customer.create({ data: { legalName: "לקוח (דמו)", phoneNormalized: "+972501234567" } });
    const { leadId } = await (await POST(req({ phone: "050-123-4567" }))).json();
    expect(await db.lead.findUniqueOrThrow({ where: { id: leadId } })).toMatchObject({ customerMatch: "suspected", customerId: null });
    expect(await db.leadDuplicate.count({ where: { leadId, matchRule: "phone" } })).toBe(1);
  });

  it("TC-DUP-05: e-mail match after trim/lowercase → suspected", async () => {
    await db.customer.create({ data: { legalName: "לקוח (דמו)", emailNormalized: "info@acme.co.il" } });
    const { leadId } = await (await POST(req({ email: " Info@Acme.co.il " }))).json();
    expect(await db.lead.findUniqueOrThrow({ where: { id: leadId } })).toMatchObject({ customerMatch: "suspected" });
  });

  it("TC-DUP-06: nothing matches → none", async () => {
    const { leadId } = await (await POST(req({ phone: "052-999-8888" }))).json();
    expect(await db.lead.findUniqueOrThrow({ where: { id: leadId } })).toMatchObject({ customerMatch: "none", customerId: null });
  });

  it("TC-DUP-11: identical concurrent events create exactly one lead", async () => {
    const body = JSON.stringify({ source: "email", eventId: "same-msg-id", contactName: "דמו" });
    const mk = () => {
      const ts = String(Math.floor(Date.now() / 1000));
      return new Request("http://localhost/api/intake", { method: "POST", body, headers: { "x-yc-timestamp": ts, "x-yc-signature": sign(body, ts) } });
    };
    const results = await Promise.all(Array.from({ length: 8 }, () => POST(mk())));
    const ids = new Set(await Promise.all(results.map(async (r) => (await r.json()).leadId)));
    expect(ids.size).toBe(1);
    expect(await db.lead.count()).toBe(1);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  });

  it("IMP-05: the same event id is idempotent only for the same content; a different body → 409", async () => {
    const first = await POST(req({ eventId: "ev-reuse", phone: "050-1234567", message: "צביעת פרופילים (דמו)" }));
    expect(first.status).toBe(201);
    const { leadId } = await first.json();
    const again = await POST(req({ eventId: "ev-reuse", phone: "050-1234567", message: "צביעת פרופילים (דמו)" }));
    expect(again.status).toBe(200);
    expect((await again.json()).leadId).toBe(leadId);
    const changed = await POST(req({ eventId: "ev-reuse", phone: "050-1234567", message: "תוכן אחר (דמו)" }));
    expect(changed.status).toBe(409);
    expect(await changed.json()).toEqual({ error: "EVENT_ID_REUSED" });
    expect(await db.lead.count()).toBe(1);
    expect((await db.lead.findUniqueOrThrow({ where: { id: leadId } })).message).toBe("צביעת פרופילים (דמו)");
  });

  it("LOCAL-05: different raw contact values that normalise to the same thing still count as different content", async () => {
    expect((await POST(req({ eventId: "ev-raw", email: "invalid-one" }))).status).toBe(201);
    expect((await POST(req({ eventId: "ev-raw", email: "invalid-one" }))).status).toBe(200);
    expect((await POST(req({ eventId: "ev-raw", email: "invalid-two" }))).status).toBe(409);
    expect((await POST(req({ eventId: "ev-raw", email: "invalid-one", phone: "not a phone" }))).status).toBe(409);
    expect(await db.lead.count()).toBe(1);
  });

  it("writes an audit row per created lead", async () => {
    await POST(req({}));
    expect(await db.auditEvent.count({ where: { entity: "leads", action: "intake" } })).toBe(1);
  });
});
