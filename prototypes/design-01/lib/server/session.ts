import "server-only";
import { cookies } from "next/headers";
import type { Role } from "../types";

// Mock session: the role comes from a demo cookie. Real auth (Better Auth, A-02) is Sprint 1, not DESIGN-01.
// Fail-closed (CONTROL-QA-01 P0-2): a missing or unknown cookie gets the LEAST privileged role, never manager.
// The manager view needs an explicit `yc_role=manager` (demo panel). The cookie is still client-writable, so this is
// not authentication; it only removes the privilege-by-default behaviour.
export async function currentRole(): Promise<Role> {
  const v = (await cookies()).get("yc_role")?.value;
  return v === "manager" || v === "deputy" || v === "sales" ? v : "sales";
}
