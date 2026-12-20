import { db } from "@/server/db";
import { auth } from "@/server/auth";
import { hashPassword } from "better-auth/crypto";
import { assertDisposableDb } from "../../e2e/db-guard";

export async function resetDb() {
  assertDisposableDb(process.env.DATABASE_URL ?? "");
  const tables = await db.$queryRawUnsafe<{ tablename: string }[]>(
    "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'",
  );
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
}

export const PASSWORD = "Synthetic-Passw0rd-Demo";

export async function makeUser(role: string, over: { email?: string; teamId?: string | null; twoFactorEnabled?: boolean; active?: boolean } = {}) {
  const email = over.email ?? `${role}-${Math.random().toString(36).slice(2, 8)}@demo.test`;
  const user = await db.user.create({
    data: { email, name: `${role} (דמו)`, role, teamId: over.teamId ?? "t1", twoFactorEnabled: over.twoFactorEnabled ?? false, active: over.active ?? true, emailVerified: true },
  });
  await db.account.create({ data: { userId: user.id, accountId: user.id, providerId: "credential", password: await hashPassword(PASSWORD) } });
  return user;
}

/** Signs in through Better Auth and returns request headers carrying the session cookie. */
export async function signIn(email: string, password = PASSWORD): Promise<{ headers: Headers; status: number; body: unknown }> {
  let res: Response;
  try {
    res = await auth.api.signInEmail({ body: { email, password }, asResponse: true, headers: new Headers() });
  } catch (e) {
    const err = e as { statusCode?: number; message?: string };
    return { headers: new Headers(), status: err.statusCode ?? 500, body: { message: err.message } };
  }
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  return { headers, status: res.status, body: await res.json().catch(() => null) };
}
