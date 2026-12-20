"use server";
import { redirect } from "next/navigation";
import { HttpError } from "@/server/errors";
import { acceptInvitation } from "@/server/users";

export async function acceptAction(_: { error?: string }, fd: FormData): Promise<{ error?: string }> {
  const password = String(fd.get("password") ?? "");
  if (password !== String(fd.get("confirm") ?? "")) return { error: "PASSWORD_MISMATCH" };
  try {
    await acceptInvitation(String(fd.get("token") ?? ""), String(fd.get("name") ?? "").slice(0, 80), password);
  } catch (e) {
    if (e instanceof HttpError) return { error: e.code };
    throw e;
  }
  redirect("/login?invited=1");
}
