/**
 * LOCAL-13: station routes are data. A move is allowed only to the next station, forward over steps marked
 * skippable, or back along a listed return. Routes name stations only: no equipment settings or process instructions.
 * The demo route below is synthetic and waits for the real work instructions (doc 26 §4, "ממתין להחלטה").
 */
export type RouteStep = { station: string; skippable?: boolean };
export type RouteReturn = { from: string; to: string };
export type Route = { code: string; name: string; version: number; steps: RouteStep[]; returns: RouteReturn[] };
export type MoveKind = "next" | "skip" | "return";
export type Move = { to: string; kind: MoveKind; skipped: string[] };

export const DEMO_ROUTES: Route[] = [{
  code: "STANDARD", name: "מסלול דמו (ממתין להחלטה)", version: 1,
  steps: [
    { station: "RECEIVING" }, { station: "PREP", skippable: true }, { station: "COATING" },
    { station: "COOLING" }, { station: "QUALITY" }, { station: "PACKING" },
  ],
  returns: [{ from: "QUALITY", to: "PREP" }, { from: "QUALITY", to: "COATING" }],
}];

export function parseRoute(r: { code: string; name: string; version: number; steps: unknown; returns: unknown }): Route {
  const steps = Array.isArray(r.steps) ? (r.steps as RouteStep[]).filter((s) => typeof s?.station === "string") : [];
  const returns = Array.isArray(r.returns) ? (r.returns as RouteReturn[]).filter((x) => typeof x?.from === "string" && typeof x?.to === "string") : [];
  return { code: r.code, name: r.name, version: r.version, steps, returns };
}

/** Every station a unit at `from` may be moved to on this route, and how. */
export function allowedMoves(route: Route, from: string): Move[] {
  const i = route.steps.findIndex((s) => s.station === from);
  if (i < 0) return [];
  const out: Move[] = [];
  const skipped: string[] = [];
  for (let j = i + 1; j < route.steps.length; j++) {
    out.push({ to: route.steps[j]!.station, kind: j === i + 1 ? "next" : "skip", skipped: [...skipped] });
    if (!route.steps[j]!.skippable) break;
    skipped.push(route.steps[j]!.station);
  }
  for (const r of route.returns) {
    if (r.from === from && route.steps.some((s) => s.station === r.to) && r.to !== from) out.push({ to: r.to, kind: "return", skipped: [] });
  }
  return out;
}

export function classifyMove(route: Route, from: string, to: string): Move | null {
  return allowedMoves(route, from).find((m) => m.to === to) ?? null;
}
