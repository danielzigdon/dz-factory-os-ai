import { NextResponse, type NextRequest } from "next/server";
import { CARDS } from "@/lib/fixtures";

// CONTROL-QA-01 P2-2: an unknown /s03/<id> must answer HTTP 404, not 200.
// The root layout streams inside <Suspense>, so notFound() in the page runs after the 200 status is sent.
// This proxy runs before rendering: known ids pass through untouched (role DTO filtering still happens in the page);
// unknown ids are rewritten to a path that does not exist, so Next serves app/not-found.tsx with status 404.
// Only fixture ids are consulted (synthetic demo data). No auth is implied.
export function proxy(request: NextRequest) {
  const id = decodeURIComponent(request.nextUrl.pathname.split("/")[2] ?? "");
  if (Object.prototype.hasOwnProperty.call(CARDS, id)) return NextResponse.next();
  return NextResponse.rewrite(new URL("/s03-unknown-id", request.url));
}

export const config = { matcher: "/s03/:id" };
