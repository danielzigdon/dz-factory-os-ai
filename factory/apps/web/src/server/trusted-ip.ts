import "server-only";
import { isIP } from "node:net";
import { configuredBaseUrl } from "./db-url";

/**
 * LOCAL-26: which request header carries the real client address. X-Forwarded-For is client-writable unless a
 * known proxy overwrites it, so it is trusted only when the deployment names it (TRUSTED_IP_HEADER). On Vercel the
 * platform's own header is used. With neither, no address is trusted and limits fall back to a shared bucket.
 */
export function trustedIpHeaders(): string[] {
  const named = (process.env.TRUSTED_IP_HEADER ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (named.length) return named;
  return process.env.VERCEL ? ["x-vercel-forwarded-for"] : [];
}

export function clientIp(headers: Headers): string | null {
  for (const name of trustedIpHeaders()) {
    const first = headers.get(name)?.split(",")[0]?.trim();
    if (first && isIP(first)) return first;
  }
  return null;
}

/** Absolute links (invitations, resets) use the configured origin only, never the request's Host header. */
export function appBaseUrl(): string {
  const raw = configuredBaseUrl(process.env);
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error("BASE_URL_NOT_CONFIGURED"); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("BASE_URL_NOT_CONFIGURED");
  return u.origin;
}
