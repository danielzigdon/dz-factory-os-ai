import { redirect } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";

/** Select the first screen using the current server-side permissions. */
export default async function StartPage() {
  const { role } = await requireActor();
  if (role === "tv") redirect("/board");
  if (grantFor(role, "leads", "read")) redirect("/leads");
  if (grantFor(role, "production", "read") || grantFor(role, "stock", "read") || grantFor(role, "quality", "read")) redirect("/floor");
  if (grantFor(role, "orders", "read")) redirect("/orders");
  if (grantFor(role, "users", "read")) redirect("/users");
  redirect("/login");
}
