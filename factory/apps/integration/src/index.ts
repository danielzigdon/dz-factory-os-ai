import pino from "pino";

// Worker entry point. Priority access is mock-only (PRIORITY_MODE=mock); there is no live adapter in this codebase.
const log = pino({ redact: ["*.password", "*.token", "*.secret"] });

export function assertMockMode(mode = process.env.PRIORITY_MODE): "mock" {
  if (mode !== "mock") throw new Error(`PRIORITY_MODE must be "mock" (got ${String(mode)})`);
  return "mock";
}

if (import.meta.url === `file://${process.argv[1]}`) {
  assertMockMode();
  const { createDb } = await import("@yc/db");
  const { createMockAdapter } = await import("./mock");
  const { runSync } = await import("./sync");
  const db = createDb();
  const r = await runSync(db, createMockAdapter(), { trigger: "manual" });
  log.info({ run: r.runId, status: r.status }, "mock sync finished");
  await db.$disconnect();
}
