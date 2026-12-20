import pino from "pino";

// Worker entry point. Priority access is mock-only (PRIORITY_MODE=mock); see packages/domain.
const log = pino({ redact: ["*.password", "*.token", "*.secret"] });

export function assertMockMode(mode = process.env.PRIORITY_MODE): "mock" {
  if (mode !== "mock") throw new Error(`PRIORITY_MODE must be "mock" (got ${String(mode)})`);
  return "mock";
}

if (import.meta.url === `file://${process.argv[1]}`) {
  assertMockMode();
  log.info("integration worker started (mock mode)");
}
