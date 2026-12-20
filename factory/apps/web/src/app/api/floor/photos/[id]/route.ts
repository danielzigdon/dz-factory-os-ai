import { getActor } from "@/server/actor";
import { readFloorPhoto } from "@/server/floor-photos";
import { HttpError } from "@/server/errors";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getActor(request.headers);
    const bytes = await readFloorPhoto(actor, (await context.params).id);
    return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof HttpError) return new Response(null, { status: e.status });
    throw e;
  }
}
