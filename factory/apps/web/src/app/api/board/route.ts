import { getActor } from "@/server/actor";
import { readBoard } from "@/server/board";
import { HttpError } from "@/server/errors";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store", "Vary": "Cookie" };
  try {
    return Response.json(await readBoard(await getActor(request.headers)), { headers });
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: e.code }, { status: e.status, headers });
    return Response.json({ error: "SOURCE_UNAVAILABLE" }, { status: 503, headers });
  }
}
