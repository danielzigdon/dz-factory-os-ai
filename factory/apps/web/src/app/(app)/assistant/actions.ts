"use server";
import { requireActor } from "@/lib/session";
import { askAssistant } from "@/server/assistant";
import { HttpError } from "@/server/errors";

export async function askAction(intent: string, opportunityId: string) {
  const actor = await requireActor();
  try { return { data: await askAssistant(actor, intent, opportunityId || undefined) }; }
  catch (e) { if (e instanceof HttpError) return { error: e.code }; throw e; }
}
