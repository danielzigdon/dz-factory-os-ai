"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { requireActor } from "@/lib/session";
import { HttpError } from "@/server/errors";
import { authorize } from "@/server/actor";
import { requireReauthentication } from "@/server/reauth";
import { requestRetry, requestSync } from "@/server/integration";
import { addSupplierPrice } from "@/server/suppliers";
import { createInvitation, changeUserRole, deactivateUser } from "@/server/users";
import { zonedTime } from "@yc/domain";
import { setExternalDocument } from "@/server/quotes";

export type OpsResult = { error?: string; ok?: boolean; link?: string };
const s = (fd: FormData, k: string) => String(fd.get(k) ?? "");

async function run(fn: () => Promise<unknown>, path: string): Promise<OpsResult> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof HttpError) return { error: e.code };
    throw e;
  }
  revalidatePath(path);
  return { ok: true };
}

export async function syncNowAction() {
  const a = await requireActor();
  return run(() => requestSync(a), "/integration");
}
export async function retryAction(_: OpsResult, fd: FormData) {
  const a = await requireActor();
  return run(() => requestRetry(a, s(fd, "errorId")), "/integration");
}

const Price = z.object({
  supplierName: z.string().trim().min(1).max(80),
  powderSku: z.string().trim().min(2).max(40),
  description: z.string().trim().max(120).optional(),
  pricePerUnit: z.coerce.number().positive().max(1_000_000),
  unitGrams: z.coerce.number().int(),
  currency: z.enum(["ILS", "USD", "EUR"]),
  freight: z.coerce.number().min(0).max(1_000_000),
  tax: z.enum(["included", "excluded"]),
  taxRate: z.coerce.number().min(0).max(100),
  sourceRef: z.string().trim().min(3).max(120),
  paymentTerms: z.string().trim().max(120).optional(),
  certificateRef: z.string().trim().max(120).optional(),
  availableKg: z.string().optional(),
  moqKg: z.coerce.number().int().min(0).max(100_000),
  leadTimeDays: z.coerce.number().int().min(0).max(365),
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")),
});
export async function addPriceAction(_: OpsResult, fd: FormData) {
  const a = await requireActor();
  const p = Price.safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "INVALID_INPUT" };
  const d = p.data;
  return run(() => addSupplierPrice(a, {
    supplierName: d.supplierName, powderSku: d.powderSku, description: d.description ?? null,
    pricePerUnit: Math.round(d.pricePerUnit * 100), unitGrams: d.unitGrams, currency: d.currency,
    freightMinor: Math.round(d.freight * 100), taxIncluded: d.tax === "included", taxRateBps: Math.round(d.taxRate * 100),
    sourceRef: d.sourceRef, paymentTerms: d.paymentTerms, certificateRef: d.certificateRef,
    availableGrams: d.availableKg ? Math.round(Number(d.availableKg) * 1000) : null,
    moqKg: d.moqKg, leadTimeDays: d.leadTimeDays, validFrom: zonedTime(`${d.validFrom}T00:00`), validTo: d.validTo ? new Date(zonedTime(`${d.validTo}T23:59`).getTime() + 59_999) : null,
  }), "/supplier-prices");
}

export async function inviteAction(_: OpsResult, fd: FormData): Promise<OpsResult> {
  const a = await requireActor();
  try {
    authorize(a, "users", "invite");
    await requireReauthentication(a, s(fd, "reauthCode"), "user.invite");
    const { token } = await createInvitation(a, s(fd, "email"), s(fd, "role"));
    const h = await headers();
    const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host") ?? "localhost"}`;
    revalidatePath("/users");
    return { ok: true, link: `${origin}/invite/${token}` };
  } catch (e) {
    if (e instanceof HttpError) return { error: e.code };
    throw e;
  }
}
export async function deactivateAction(_: OpsResult, fd: FormData) {
  const a = await requireActor();
  return run(async () => {
    authorize(a, "users", "deactivate");
    await requireReauthentication(a, s(fd, "reauthCode"), "user.deactivate");
    return deactivateUser(a, s(fd, "userId"));
  }, "/users");
}
export async function changeRoleAction(_: OpsResult, fd: FormData) {
  const a = await requireActor();
  return run(async () => {
    authorize(a, "users", "update");
    await requireReauthentication(a, s(fd, "reauthCode"), "user.role");
    return changeUserRole(a, s(fd, "userId"), s(fd, "role"), s(fd, "expectedRole"));
  }, "/users");
}
export async function linkDocumentAction(_: OpsResult, fd: FormData) {
  const a = await requireActor();
  return run(() => setExternalDocument(a, s(fd, "quoteId"), s(fd, "documentId")), `/opportunities/${s(fd, "opportunityId")}`);
}
