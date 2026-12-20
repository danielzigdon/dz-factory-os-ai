"use server";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/session";
import { COST_CATEGORIES, createCostSheet, decideCostSheet } from "@/server/costs";
import { HttpError } from "@/server/errors";
import type { MutationResult } from "../floor-actions";

async function run(fn: () => Promise<unknown>): Promise<MutationResult> {
  try { await fn(); revalidatePath("/costs"); return { ok: true }; }
  catch (e) { if (e instanceof HttpError) return { error: e.code }; throw e; }
}
export async function submitCost(_: MutationResult, f: FormData) {
  const actor = await requireActor();
  const entries = COST_CATEGORIES.map((category) => ({
    category, amount: typeof f.get("amount_" + category) !== "string" || !String(f.get("amount_" + category)).trim() ? NaN : Math.round(Number(f.get("amount_" + category)) * 100),
    source: String(f.get("source_" + category) ?? ""),
  }));
  return run(() => createCostSheet(actor, String(f.get("orderId") ?? ""), entries));
}
export async function decideCost(_: MutationResult, f: FormData) {
  const actor = await requireActor();
  return run(() => decideCostSheet(actor, String(f.get("id") ?? ""), f.get("approve") === "yes"));
}
