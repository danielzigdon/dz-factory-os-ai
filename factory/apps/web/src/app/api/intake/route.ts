import { NextResponse } from "next/server";
import { handleIntake } from "@/server/intake";
import { HttpError } from "@/server/errors";

export async function POST(req: Request) {
  const raw = await req.text();
  try {
    const r = await handleIntake(raw, req.headers);
    return NextResponse.json(r, { status: r.created ? 201 : 200 });
  } catch (e) {
    if (e instanceof HttpError) return NextResponse.json({ error: e.code }, { status: e.status });
    throw e;
  }
}
