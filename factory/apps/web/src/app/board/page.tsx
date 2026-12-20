import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { Board } from "./view";

export default async function BoardPage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "tv_board", "read")) notFound();
  return <main className="mx-auto max-w-6xl space-y-4 p-6"><h1 className="text-3xl font-bold">לוח ייצור</h1><Board /></main>;
}
