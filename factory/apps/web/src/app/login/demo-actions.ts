"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/server/auth";
import { previewDemoLogin } from "@/server/db-url";

/** The only accounts the quick login may open: synthetic seed users, one per role. */
const DEMO_ACCOUNTS: Record<string, string> = {
  manager: "manager@demo.test", sales: "noa@demo.test", production_lead: "floor@demo.test", operator: "operator@demo.test",
  quality: "quality@demo.test", warehouse: "warehouse@demo.test", finance: "finance@demo.test", user_admin: "admin@demo.test",
};

/** Preview demo only: signs in as a synthetic seed user with the platform's demo password, then opens the app. */
export async function demoLoginAction(role: string = "manager") {
  if (!previewDemoLogin(process.env)) return { ok: false as const };
  const email = Object.hasOwn(DEMO_ACCOUNTS, role) ? DEMO_ACCOUNTS[role]! : null;
  if (!email) return { ok: false as const };
  const res = await auth.api.signInEmail({
    body: { email, password: process.env.SEED_DEMO_PASSWORD! },
    headers: await headers(),
    asResponse: true,
  });
  if (!res.ok) return { ok: false as const };
  const jar = await cookies();
  for (const raw of res.headers.getSetCookie()) {
    const [pair = "", ...attrs] = raw.split(";").map((p) => p.trim());
    const eq = pair.indexOf("=");
    const opt = Object.fromEntries(attrs.map((a) => { const i = a.indexOf("="); return [a.slice(0, i < 0 ? a.length : i).toLowerCase(), i < 0 ? true : a.slice(i + 1)]; }));
    jar.set(pair.slice(0, eq), decodeURIComponent(pair.slice(eq + 1)), {
      httpOnly: !!opt.httponly, secure: !!opt.secure, path: (opt.path as string) ?? "/",
      sameSite: ((opt.samesite as string) ?? "lax").toLowerCase() as "lax" | "strict" | "none",
      ...(opt["max-age"] ? { maxAge: Number(opt["max-age"]) } : {}),
    });
  }
  redirect("/start");
}
