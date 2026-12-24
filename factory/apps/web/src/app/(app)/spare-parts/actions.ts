"use server";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/session";
import { HttpError } from "@/server/errors";
import { setSparePartQuantity } from "@/server/spare-parts";

export type QtyResult = { ok?: boolean; error?: string };
export async function setQuantityAction(_: QtyResult, f: FormData): Promise<QtyResult> {
  const actor = await requireActor();
  try {
    await setSparePartQuantity(actor, { id: String(f.get("id") ?? ""), expected: Number(f.get("expected")), quantity: Number(f.get("quantity")), reason: String(f.get("reason") ?? "") });
  } catch (e) {
    if (e instanceof HttpError) return { error: e.code };
    throw e;
  }
  revalidatePath("/spare-parts");
  return { ok: true };
}
