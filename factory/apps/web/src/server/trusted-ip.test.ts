import { afterEach, describe, expect, it, vi } from "vitest";
import { appBaseUrl, clientIp, trustedIpHeaders } from "./trusted-ip";

afterEach(() => vi.unstubAllEnvs());
const h = (o: Record<string, string>) => new Headers(o);

// LOCAL-26: forwarded headers are trusted only when the deployment says which proxy sets them.
describe("LOCAL-26 trusted client IP and base URL", () => {
  it("with no trusted proxy configured, a client-sent X-Forwarded-For is ignored", () => {
    vi.stubEnv("TRUSTED_IP_HEADER", "");
    vi.stubEnv("VERCEL", "");
    expect(trustedIpHeaders()).toEqual([]);
    expect(clientIp(h({ "x-forwarded-for": "203.0.113.9" }))).toBeNull();
  });

  it("on Vercel only the platform header counts, never the client-writable X-Forwarded-For", () => {
    vi.stubEnv("TRUSTED_IP_HEADER", "");
    vi.stubEnv("VERCEL", "1");
    expect(trustedIpHeaders()).toEqual(["x-vercel-forwarded-for"]);
    expect(clientIp(h({ "x-forwarded-for": "203.0.113.9" }))).toBeNull();
    expect(clientIp(h({ "x-vercel-forwarded-for": "198.51.100.7", "x-forwarded-for": "203.0.113.9" }))).toBe("198.51.100.7");
  });

  it("an explicitly trusted header uses its first, valid address", () => {
    vi.stubEnv("TRUSTED_IP_HEADER", "x-forwarded-for");
    expect(clientIp(h({ "x-forwarded-for": " 192.0.2.4 , 10.0.0.1" }))).toBe("192.0.2.4");
    expect(clientIp(h({ "x-forwarded-for": "not-an-ip" }))).toBeNull();
  });

  it("links are built from the configured base URL, never from the Host header", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://control.example.test/");
    expect(appBaseUrl()).toBe("https://control.example.test");
    vi.stubEnv("BETTER_AUTH_URL", "");
    expect(() => appBaseUrl()).toThrow("BASE_URL_NOT_CONFIGURED");
    vi.stubEnv("BETTER_AUTH_URL", "javascript:alert(1)");
    expect(() => appBaseUrl()).toThrow("BASE_URL_NOT_CONFIGURED");
  });
});
