import { randomUUID } from "node:crypto";
import { beforeEach, expect, it } from "vitest";
import { resetDb } from "@/test/helpers";
import { addSupplierPrice, landedMinor, listSupplierPrices } from "./suppliers";
beforeEach(resetDb);
const manager = { id: randomUUID(), role: "manager", active: true };
const price = { supplierName: "ספק דמו", powderSku: "DEMO-01", pricePerUnit: 25000, unitGrams: 25000, currency: "ILS",
  freightMinor: 1000, taxIncluded: false, taxRateBps: 1800, sourceRef: "DEMO-QUOTE", moqKg: 25, leadTimeDays: 5,
  validFrom: new Date("2026-01-01T00:00:00Z"), validTo: null };
it("normalizes units, freight and tax and refuses incomplete or incompatible offers", () => {
  const p = { ...price, availableGrams: null };
  expect(landedMinor(p, 100)).toBe(101000);
  expect(landedMinor({ ...p, taxIncluded: true }, 100)).toBe(Math.round(101000 / 1.18));
  expect(landedMinor({ ...p, sourceRef: null }, 100)).toBeNull();
  expect(landedMinor(p, 26)).toBeNull();
});
it("versions offers atomically and compares currencies separately", async () => {
  const a = await addSupplierPrice(manager, price);
  const b = await addSupplierPrice(manager, { ...price, pricePerUnit: 24000 });
  const c = await addSupplierPrice(manager, { ...price, supplierName: "ספק אחר", currency: "USD" });
  expect([a.version, b.version, c.version]).toEqual([1,2,1]);
  const [g] = await listSupplierPrices(manager, new Date("2026-12-20T00:00:00Z"), 100);
  expect(g!.bestIds.sort()).toEqual([b.id,c.id].sort());
  expect(g!.offers.find((o) => o.id === a.id)?.valid).toBe(false);
});
