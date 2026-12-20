import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getActor, type SessionActor } from "@/server/actor";
import { HttpError } from "@/server/errors";

/** For pages and server actions: the signed-in actor, or a redirect to sign-in / MFA setup. */
export async function requireActor(): Promise<SessionActor> {
  try {
    return await getActor(await headers());
  } catch (e) {
    if (e instanceof HttpError && e.code === "MFA_SETUP_REQUIRED") redirect("/mfa/setup");
    if (e instanceof HttpError && e.status === 401) redirect("/login");
    throw e;
  }
}
