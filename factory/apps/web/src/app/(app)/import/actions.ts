"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/session";
import { HttpError } from "@/server/errors";
import { applyImport, previewImport } from "@/server/imports";

export type ImportResult = { error?: string };

export async function previewImportAction(_: ImportResult, f: FormData): Promise<ImportResult> {
  const actor = await requireActor();
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) return { error: "NO_FILE" };
  let id: string;
  try {
    id = await previewImport(actor, String(f.get("kind") ?? ""), { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  } catch (e) {
    if (e instanceof HttpError) return { error: e.code };
    throw e;
  }
  redirect(`/import/${id}`);
}

export async function applyImportAction(_: ImportResult, f: FormData): Promise<ImportResult> {
  const actor = await requireActor();
  try {
    await applyImport(actor, String(f.get("id") ?? ""));
  } catch (e) {
    if (e instanceof HttpError) return { error: e.code };
    throw e;
  }
  revalidatePath("/import"); revalidatePath("/customers"); revalidatePath("/spare-parts"); revalidatePath("/supplier-prices");
  return {};
}
