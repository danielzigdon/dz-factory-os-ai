import "server-only";
import type { Actor } from "@yc/domain";
import { audit } from "./audit";
import { authorize } from "./actor";
import { db } from "./db";
import { badRequest } from "./errors";

// S09 supplier powder prices. Internal data (not a Priority mirror). Cost data: manager and finance only.

export async function listSupplierPrices(actor: Actor, now = new Date()) {
  authorize(actor, "supplier_prices", "read");
  const rows = await db.supplierPrice.findMany({ include: { supplier: true }, orderBy: [{ powderSku: "asc" }, { priceKg: "asc" }] });
  const valid = (r: (typeof rows)[number]) => r.validFrom <= now && (!r.validTo || r.validTo >= now);
  const bySku = new Map<string, typeof rows>();
  for (const r of rows) bySku.set(r.powderSku, [...(bySku.get(r.powderSku) ?? []), r]);
  return [...bySku.entries()].map(([sku, offers]) => {
    const current = offers.filter(valid);
    const best = current.reduce<(typeof rows)[number] | null>((b, r) => (!b || r.priceKg < b.priceKg ? r : b), null);
    return { sku, description: offers.find((o) => o.description)?.description ?? null, bestId: best?.id ?? null, offers: offers.map((o) => ({ ...o, valid: valid(o) })) };
  });
}

export interface PriceInput { supplierName: string; powderSku: string; description?: string | null; priceKg: number; moqKg: number; leadTimeDays: number; validFrom: Date; validTo: Date | null }

export async function addSupplierPrice(actor: Actor, p: PriceInput) {
  authorize(actor, "supplier_prices", "write");
  const name = p.supplierName.trim();
  const sku = p.powderSku.trim().toUpperCase();
  if (!name || name.length > 80 || !/^[A-Z0-9 ._-]{2,40}$/.test(sku)) throw badRequest("INVALID_INPUT");
  if (!Number.isInteger(p.priceKg) || p.priceKg <= 0 || !Number.isInteger(p.moqKg) || p.moqKg < 0 || !Number.isInteger(p.leadTimeDays) || p.leadTimeDays < 0) throw badRequest("INVALID_INPUT");
  if (p.validTo && p.validTo < p.validFrom) throw badRequest("INVALID_DATES");
  return db.$transaction(async (tx) => {
    const supplier = await tx.supplier.upsert({ where: { name }, update: {}, create: { name } });
    const row = await tx.supplierPrice.create({
      data: { supplierId: supplier.id, powderSku: sku, description: p.description?.trim() || null, priceKg: p.priceKg, moqKg: p.moqKg, leadTimeDays: p.leadTimeDays, validFrom: p.validFrom, validTo: p.validTo, createdById: actor.id },
    });
    await audit(tx, { actorId: actor.id, entity: "supplier_prices", entityId: row.id, action: "create", after: { supplier: name, sku, priceKg: p.priceKg } });
    return row;
  });
}
