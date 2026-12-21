import { getActor } from "@/server/actor";
import { readLeadFile } from "@/server/attachments";
import { HttpError } from "@/server/errors";

// LOCAL-18: only clean, linked files; always a download (never rendered inline), never cached or public.
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getActor(request.headers);
    const f = await readLeadFile(actor, (await context.params).id);
    const ascii = f.filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "file";
    return new Response(new Uint8Array(f.bytes), { headers: {
      "Content-Type": f.mime,
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.filename)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    } });
  } catch (e) {
    if (e instanceof HttpError) return new Response(null, { status: e.status });
    throw e;
  }
}
