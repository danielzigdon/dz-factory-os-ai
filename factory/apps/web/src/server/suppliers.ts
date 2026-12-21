import "server-only";
import type { Actor } from "@yc/domain";
import { audit } from "./audit";
import { authorize } from "./actor";
import { db } from "./db";
import { badRequest } from "./errors";

export const CURRENCIES = ["ILS", "USD", "EUR"] as const;
const integer = (n: number, min: number, max: number) => Number.isSafeInteger(n) && n >= min && n <= max;
const clean = (s: string | null | undefined, max: number) => {
  const v = s?.trim() ?? "";
  if (v.length > max) throw badRequest("INVALID_INPUT");
  return v || null;
};

type Offer = {
  pricePerUnit: number | null; unitGrams: number; freightMinor: number | null; taxIncluded: boolean | null;
  taxRateBps: number | null; sourceRef: string | null; moqKg: number; availableGrams: number | null; leadTimeDays?: number;
};
/** Why an offer cannot be ranked for this request. Shown to the user; nothing is guessed. */
export type GapReason = "NO_PRICE" | "NO_SOURCE" | "NO_FREIGHT" | "NO_TAX" | "NOT_PACK_MULTIPLE" | "BELOW_MOQ" | "OVER_AVAILABLE" | "TOO_SLOW";
export type OfferState = "CURRENT" | "SUPERSEDED" | "EXPIRED" | "NOT_YET_VALID";

/** LOCAL-19: delivered, pre-tax cost for a stated quantity (and optional deadline), with every gap listed. */
export function compareOffer(p: Offer, quantityKg: number, needDays?: number | null): { landed: number | null; gaps: GapReason[] } {
  const grams = quantityKg * 1000;
  const gaps: GapReason[] = [];
  if (!p.pricePerUnit) gaps.push("NO_PRICE");
  if (!p.sourceRef) gaps.push("NO_SOURCE");
  if (p.freightMinor === null) gaps.push("NO_FREIGHT");
  if (p.taxIncluded === null || p.taxRateBps === null) gaps.push("NO_TAX");
  if (grams % p.unitGrams !== 0) gaps.push("NOT_PACK_MULTIPLE");
  if (quantityKg < p.moqKg) gaps.push("BELOW_MOQ");
  if (p.availableGrams !== null && grams > p.availableGrams) gaps.push("OVER_AVAILABLE");
  if (needDays != null && p.leadTimeDays != null && p.leadTimeDays > needDays) gaps.push("TOO_SLOW");
  if (gaps.length || !integer(quantityKg, 1, 100_000)) return { landed: null, gaps };
  const gross = p.pricePerUnit! * (grams / p.unitGrams) + p.freightMinor!;
  return { landed: Math.round(p.taxIncluded ? gross * 10000 / (10000 + p.taxRateBps!) : gross), gaps };
}
/** Compare delivered, pre-tax prices for a stated quantity, within each currency. */
export function landedMinor(p: Offer, quantityKg: number): number | null {
  return compareOffer(p, quantityKg).landed;
}

/**
 * Offers per powder SKU. Only each supplier's newest started version counts, and only inside its validity;
 * older versions stay listed as history. Currencies are never converted: each currency has its own cheapest.
 * The mark is an internal recommendation, not a purchase approval.
 */
export async function listSupplierPrices(actor: Actor, now = new Date(), quantityKg = 100, needDays: number | null = null) {
  authorize(actor, "supplier_prices", "read");
  if (!integer(quantityKg, 1, 100_000) || (needDays !== null && !integer(needDays, 0, 365))) throw badRequest("INVALID_INPUT");
  const rows = await db.supplierPrice.findMany({ include: { supplier: true }, orderBy: [{ powderSku: "asc" }, { validFrom: "desc" }, { version: "desc" }] });
  const bySku = new Map<string, typeof rows>();
  for (const r of rows) bySku.set(r.powderSku, [...(bySku.get(r.powderSku) ?? []), r]);
  return [...bySku.entries()].map(([sku, offers]) => {
    const latest = new Map<string, string>();
    for (const r of offers) if (r.validFrom <= now && !latest.has(r.supplierId)) latest.set(r.supplierId, r.id);
    const enriched = offers.map((o) => {
      const state: OfferState = o.validFrom > now ? "NOT_YET_VALID" : latest.get(o.supplierId) !== o.id ? "SUPERSEDED"
        : o.validTo && o.validTo < now ? "EXPIRED" : "CURRENT";
      const valid = state === "CURRENT";
      const c = valid ? compareOffer(o, quantityKg, needDays) : { landed: null, gaps: [] as GapReason[] };
      return { ...o, state, valid, landed: c.landed, gaps: c.gaps };
    });
    const best = new Map<string, { id: string; amount: number }>();
    for (const o of enriched) if (o.landed !== null && (!best.has(o.currency) || o.landed < best.get(o.currency)!.amount)) {
      best.set(o.currency, { id: o.id, amount: o.landed });
    }
    const current = enriched.filter((o) => o.state === "CURRENT" || o.state === "NOT_YET_VALID");
    const history = enriched.filter((o) => o.state === "SUPERSEDED" || o.state === "EXPIRED");
    const ranked = new Set(enriched.filter((o) => o.landed !== null).map((o) => o.currency));
    return { sku, description: offers.find((o) => o.description)?.description ?? null,
      bestIds: [...best.values()].map((b) => b.id), offers: enriched, current, history,
      currencies: [...new Set(current.map((o) => o.currency))], rankedCurrencies: [...ranked],
      comparable: ranked.size > 0 };
  });
}

export interface PriceInput {
  supplierName: string; powderSku: string; description?: string | null; pricePerUnit: number; unitGrams: number;
  currency: string; freightMinor: number; taxIncluded: boolean; taxRateBps: number; sourceRef: string;
  paymentTerms?: string | null; certificateRef?: string | null; availableGrams?: number | null;
  moqKg: number; leadTimeDays: number; validFrom: Date; validTo: Date | null;
}
export async function addSupplierPrice(actor: Actor, p: PriceInput) {
  authorize(actor, "supplier_prices", "write");
  const name = clean(p.supplierName, 80), sku = p.powderSku.trim().toUpperCase(), sourceRef = clean(p.sourceRef, 120);
  if (!name || !sourceRef || !/^[A-Z0-9 ._-]{2,40}$/.test(sku) || !CURRENCIES.includes(p.currency as typeof CURRENCIES[number]) ||
      ![1000, 20000, 25000].includes(p.unitGrams) || !integer(p.pricePerUnit, 1, 100_000_000) ||
      !integer(p.freightMinor, 0, 100_000_000) || !integer(p.taxRateBps, 0, 10000) || typeof p.taxIncluded !== "boolean" ||
      !integer(p.moqKg, 0, 100_000) || !integer(p.leadTimeDays, 0, 365) ||
      (p.availableGrams != null && !integer(p.availableGrams, 0, 100_000_000))) throw badRequest("INVALID_INPUT");
  if (!Number.isFinite(p.validFrom.getTime()) || (p.validTo && (!Number.isFinite(p.validTo.getTime()) || p.validTo < p.validFrom))) throw badRequest("INVALID_DATES");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"supplier:" + name + ":" + sku}, 0))::text`;
    const supplier = await tx.supplier.upsert({ where: { name }, update: {}, create: { name } });
    const prev = await tx.supplierPrice.aggregate({ where: { supplierId: supplier.id, powderSku: sku }, _max: { version: true } });
    const row = await tx.supplierPrice.create({ data: { supplierId: supplier.id, powderSku: sku, description: clean(p.description, 120),
      priceKg: Math.max(1, Math.round(p.pricePerUnit * 1000 / p.unitGrams)), pricePerUnit: p.pricePerUnit, unitGrams: p.unitGrams,
      currency: p.currency, freightMinor: p.freightMinor, taxIncluded: p.taxIncluded, taxRateBps: p.taxRateBps, sourceRef,
      paymentTerms: clean(p.paymentTerms, 120), certificateRef: clean(p.certificateRef, 120), availableGrams: p.availableGrams ?? null,
      version: (prev._max.version ?? 0) + 1, moqKg: p.moqKg, leadTimeDays: p.leadTimeDays,
      validFrom: p.validFrom, validTo: p.validTo, createdById: actor.id } });
    await audit(tx, { actorId: actor.id, entity: "supplier_prices", entityId: row.id, action: "create", after: { supplier: name, sku, version: row.version } });
    return row;
  });
}
