import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runAbsenceTick } from "@/server/delegation";
import { runSlaTick } from "@/server/sla";
import { expireQuotes } from "@/server/quotes";
import { runIntegrationTick } from "@/server/integration";

export const dynamic = "force-dynamic";

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // fail closed when not configured
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Recurring job (Vercel Cron or any scheduler): end due absences, fire SLA levels, expire quotes, run the mock Priority read sync. Idempotent. */
export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const absence = await runAbsenceTick();
  const sla = await runSlaTick();
  const quotes = await expireQuotes();
  const integration = await runIntegrationTick();
  return NextResponse.json({ absence, sla, quotes, integration: { ran: integration.ran, ...(integration.ran ? { status: integration.status } : {}) } });
}
