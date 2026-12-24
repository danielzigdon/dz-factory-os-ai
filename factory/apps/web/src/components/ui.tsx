import type { ReactNode } from "react";

export function DemoBadge() {
  // LOCAL-RUN-01: the owner's own install holds real data, so it carries no demo badge (set at build time).
  if (process.env.NEXT_PUBLIC_YC_LOCAL_MODE === "1") return null;
  return <span className="rounded-full border border-warning px-3 py-1 text-xs text-warning">נתוני הדגמה</span>;
}
export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-card border border-border bg-surface p-4 ${className}`}>{children}</section>;
}
export function Pill({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "warn" | "danger" | "ok" | "info" }) {
  const c = { neutral: "border-border-strong text-text-secondary", warn: "border-warning text-warning", danger: "border-danger text-danger", ok: "border-success text-success", info: "border-primary text-focus" }[tone];
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs ${c}`}>{children}</span>;
}
export const btn = "inline-flex min-h-11 items-center justify-center gap-2 rounded-input px-4 text-sm font-semibold";
export const btnPrimary = `${btn} bg-primary text-bg hover:bg-primary-hover`;
export const btnGhost = `${btn} border border-border-strong text-text-primary hover:bg-surface-raised`;
export const input = "min-h-11 w-full min-w-0 rounded-input border border-border-strong bg-surface-raised px-3 text-text-primary";
export function ErrorText({ code }: { code?: string }) {
  if (!code) return null;
  return <p role="alert" className="mt-2 text-sm text-danger">{code}</p>;
}
