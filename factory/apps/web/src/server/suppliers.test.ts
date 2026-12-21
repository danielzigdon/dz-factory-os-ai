import { randomUUID } from "node:crypto";
import { beforeEach, expect, it } from "vitest";
import { resetDb } from "@/test/helpers";
import { addSupplierPrice, compareOffer, landedMinor, listSupplierPrices } from "./suppliers";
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

it("LOCAL-19: every reason an offer cannot be ranked is listed, including a deadline", () => {
  const p = { ...price, availableGrams: 50_000 };
  expect(compareOffer(p, 100, 3).gaps).toEqual(["OVER_AVAILABLE", "TOO_SLOW"]);
  expect(compareOffer({ ...p, sourceRef: null, freightMinor: null, taxIncluded: null }, 10).gaps).toEqual(["NO_SOURCE", "NO_FREIGHT", "NO_TAX", "NOT_PACK_MULTIPLE", "BELOW_MOQ"]);
  expect(compareOffer(p, 50, 5)).toEqual({ landed: 51000, gaps: [] });
});
it("LOCAL-19: expired, superseded and future versions stay as history and never rank", async () => {
  const now = new Date("2026-12-20T00:00:00Z");
  const old = await addSupplierPrice(manager, { ...price, validTo: new Date("2026-06-30T00:00:00Z") });
  const expired = await addSupplierPrice(manager, { ...price, supplierName: "ספק פג", validTo: new Date("2026-12-01T00:00:00Z") });
  const cur = await addSupplierPrice(manager, { ...price, validFrom: new Date("2026-07-01T00:00:00Z") });
  const future = await addSupplierPrice(manager, { ...price, supplierName: "ספק עתידי", pricePerUnit: 1, validFrom: new Date("2027-01-01T00:00:00Z") });
  const [g] = await listSupplierPrices(manager, now, 100, null);
  const state = (id: string) => g!.offers.find((o) => o.id === id)!.state;
  expect([state(old.id), state(expired.id), state(cur.id), state(future.id)]).toEqual(["SUPERSEDED", "EXPIRED", "CURRENT", "NOT_YET_VALID"]);
  expect(g!.bestIds).toEqual([cur.id]);
  expect(g!.history.map((o) => o.id).sort()).toEqual([old.id, expired.id].sort());
  await expect(listSupplierPrices(manager, now, 100, 400)).rejects.toThrow("INVALID_INPUT");
  const [slow] = await listSupplierPrices(manager, now, 100, 2);
  expect(slow!.comparable).toBe(false);
});
