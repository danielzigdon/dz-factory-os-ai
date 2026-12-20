import "server-only";
import type { Prisma } from "@yc/db";

type Tx = Pick<Prisma.TransactionClient, "auditEvent">;
const SECRET_KEYS = /password|token|secret|backup|hash/i;

function mask(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(mask);
  if (v && typeof v === "object" && !(v instanceof Date)) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEYS.test(k) ? "[redacted]" : mask(x)]));
  }
  return v;
}

/** Append-only audit row. Call inside the same transaction as the change. */
export async function audit(
  tx: Tx,
  e: { actorId: string | null; entity: string; entityId?: string | null; action: string; before?: unknown; after?: unknown },
) {
  await tx.auditEvent.create({
    data: {
      actorId: e.actorId,
      entity: e.entity,
      entityId: e.entityId ?? null,
      action: e.action,
      beforeAfter: (e.before === undefined && e.after === undefined
        ? undefined
        : mask({ before: e.before ?? null, after: e.after ?? null })) as Prisma.InputJsonValue | undefined,
    },
  });
}
