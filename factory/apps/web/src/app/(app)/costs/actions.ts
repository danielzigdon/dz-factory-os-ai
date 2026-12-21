"use server";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/session";
import { COST_CATEGORIES, createCostSheet, decideCostSheet } from "@/server/costs";
import { HttpError } from "@/server/errors";
import { authorize } from "@/server/actor";
import { requireReauthentication } from "@/server/reauth";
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
  return run(async () => {
    authorize(actor, "cost", "approve");
    const decision = f.get("approve");
    if (decision !== "yes" && decision !== "no") throw new HttpError(400, "INVALID_INPUT");
    await requireReauthentication(actor, String(f.get("reauthCode") ?? ""), "cost.decide");
    return decideCostSheet(actor, String(f.get("id") ?? ""), decision === "yes");
  });
}
