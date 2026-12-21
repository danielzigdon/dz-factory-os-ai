import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { twoFactor } from "better-auth/plugins/two-factor";
import { normalizeEmail, requiresMfa } from "@yc/domain";
import { db } from "./db";
import { DEFAULT_SETTINGS } from "./settings";
import { recordLoginAttempt, recordFailedLogin, isLocked } from "./lockout";
import { isLeakedPassword } from "./passwords";
import { sealOutbox } from "./outbox";
import { hitRateLimit } from "./ratelimit";
import { clientIp, trustedIpHeaders } from "./trusted-ip";

const HOUR = 60 * 60;

/**
 * LOCAL-02 review: the token travels only in the URL fragment, which browsers never send to a server, so it
 * cannot reach HTTP paths, queries or request logs. The reset screen reads it and posts it in the request body.
 */
function resetLink(token: string) {
  const base = (process.env.BETTER_AUTH_URL ?? "").replace(/\/$/, "");
  return `${base}/reset-password#token=${encodeURIComponent(token)}`;
}

export const auth = betterAuth({
  appName: "Yuval Control",
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL,
  database: prismaAdapter(db, { provider: "postgresql" }),
  advanced: {
    database: { generateId: "uuid" },
    cookiePrefix: "yc",
    // LOCAL-26: only a deployment-named (or platform) header identifies the client for rate limits.
    ipAddress: { ipAddressHeaders: trustedIpHeaders() },
    defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" },
  },
  emailAndPassword: {
    enabled: true,
    disableSignUp: true, // A-02: invitation only
    minPasswordLength: 12,
    maxPasswordLength: 128,
    revokeSessionsOnPasswordReset: true, // TC-AUTH-06
    resetPasswordTokenExpiresIn: DEFAULT_SETTINGS["auth.reset_ttl_minutes"] * 60,
    async sendResetPassword({ user, token }) {
      // LOCAL-02: at most 3 messages per address per hour. Over the limit nothing is queued, and the caller
      // still gets the same answer, so the limit does not reveal whether the address exists.
      if (!(await hitRateLimit(`reset-mail:${user.id}`, 3, HOUR * 1000))) return;
      // No external sending in the synthetic environment: queue a sealed outbox message (no link in clear).
      await db.notification.create({
        data: { userId: user.id, eventId: `reset:${user.id}:${Date.now()}`, channel: "outbox", body: await sealOutbox(resetLink(token)) },
      });
    },
  },
  // LOCAL-02: verification tokens (password reset) are stored as hashes, never in clear.
  verification: { storeIdentifier: "hashed" },
  session: {
    expiresIn: DEFAULT_SETTINGS["auth.session_idle_hours"] * HOUR, // idle timeout (sliding)
    updateAge: HOUR,
  },
  user: {
    additionalFields: {
      role: { type: "string", required: false, defaultValue: "sales", input: false },
      active: { type: "boolean", required: false, defaultValue: true, input: false },
      teamId: { type: "string", required: false, input: false },
    },
  },
  // Per-IP limit on sign-in (A-02 per-account lock is separate, in lockout.ts).
  rateLimit: { customRules: { "/sign-in/email": { window: 60, max: 10 }, "/request-password-reset": { window: 600, max: 5 } } },
  plugins: [twoFactor({ issuer: "Yuval Control" })],
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-in/email") {
        const email = normalizeEmail((ctx.body as { email?: string })?.email);
        if (email && (await isLocked(email))) {
          throw new APIError("TOO_MANY_REQUESTS", { message: "ACCOUNT_LOCKED" });
        }
      }
      if (ctx.path === "/reset-password" || ctx.path === "/change-password") {
        const pw = (ctx.body as { newPassword?: string })?.newPassword;
        if (pw && isLeakedPassword(pw)) throw new APIError("BAD_REQUEST", { message: "PASSWORD_TOO_COMMON" });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-in/email") return;
      const email = normalizeEmail((ctx.body as { email?: string })?.email);
      if (!email) return;
      const returned = ctx.context.returned;
      const failed = returned instanceof APIError;
      if (failed && (returned as APIError).message === "ACCOUNT_LOCKED") return;
      const ip = ctx.request ? clientIp(ctx.request.headers) : null;
      if (failed) await recordFailedLogin(email, ip);
      else await recordLoginAttempt(email, ip, true);
    }),
  },
  databaseHooks: {
    session: {
      create: {
        before: async (session) => {
          const user = await db.user.findUnique({ where: { id: session.userId } });
          if (!user || !user.active) return false; // TC-AUTH-08
          // TC-AUTH-02: an MFA role gets no session at all until TOTP is set up and verified (see mfa-enrol.ts).
          if (requiresMfa(user.role) && !user.twoFactorEnabled) throw new APIError("FORBIDDEN", { message: "MFA_ENROLMENT_REQUIRED" });
        },
      },
    },
  },
});

export type Auth = typeof auth;
