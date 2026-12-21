import "server-only";
import type { Actor } from "@yc/domain";
import { authorize } from "./actor";
import { db } from "./db";

/** The board has its own read-only identity and an explicit field allowlist. */
export async function readBoard(actor: Actor, now = new Date()) {
  authorize(actor, "tv_board", "read");
  const units = await db.floorUnit.findMany({
    where: { document: { source: "mock", company: "DEMO-A" }, state: { notIn: ["SPLIT", "MERGED", "SHIPPED"] } },
    select: { label: true, station: true, state: true }, orderBy: { createdAt: "asc" }, take: 100,
  });
  return { units, fetchedAt: now.toISOString() };
}
