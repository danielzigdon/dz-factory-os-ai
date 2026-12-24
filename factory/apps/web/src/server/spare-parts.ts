import "server-only";
import type { Actor } from "@yc/domain";
import { grantFor } from "@yc/domain";
import { audit } from "./audit";
import { authorize } from "./actor";
import { db } from "./db";
import { badRequest, conflict } from "./errors";

/** SPARES-01: machine spare parts. Prices are shown only to roles that may see cost. */
export async function listSpareParts(actor: Actor, q = "", category = "") {
  authorize(actor, "spare_parts", "read");
  const query = q.trim().slice(0, 100);
  const rows = await db.sparePart.findMany({
    where: {
      ...(category ? { category } : {}),
      ...(query ? { OR: [{ sku: { contains: query, mode: "insensitive" } }, { name: { contains: query, mode: "insensitive" } }, { makerModel: { contains: query, mode: "insensitive" } }] } : {}),
    },
    orderBy: { sku: "asc" }, take: 1000,
  });
  const showPrice = !!grantFor(actor.role, "cost", "read");
  const categories = (await db.sparePart.groupBy({ by: ["category"], _count: true, orderBy: { category: "asc" } }))
    .map((c) => ({ name: c.category, count: c._count }));
  return {
    showPrice, categories,
    rows: rows.map((r) => ({ ...r, unitPriceMinor: showPrice ? r.unitPriceMinor : null })),
    totals: { items: rows.length, units: rows.reduce((s, r) => s + r.quantity, 0),
      valueMinor: showPrice ? rows.reduce((s, r) => s + (r.unitPriceMinor ?? 0) * r.quantity, 0) : null },
  };
}

/** Sets a counted quantity. The shown quantity must still be current, so two people counting never overwrite each other silently. */
export async function setSparePartQuantity(actor: Actor, input: { id: string; expected: number; quantity: number; reason: string }) {
  authorize(actor, "spare_parts", "update");
  const reason = input.reason.trim();
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 0 || input.quantity > 1_000_000) throw badRequest("INVALID_QUANTITY");
  if (reason.length < 2 || reason.length > 200) throw badRequest("REASON_REQUIRED");
  return db.$transaction(async (tx) => {
    const res = await tx.sparePart.updateMany({ where: { id: input.id, quantity: input.expected }, data: { quantity: input.quantity } });
    if (res.count !== 1) throw conflict("STALE_QUANTITY");
    await audit(tx, { actorId: actor.id, entity: "spare_parts", entityId: input.id, action: "set_quantity",
      before: { quantity: input.expected }, after: { quantity: input.quantity, reason } });
  });
}
