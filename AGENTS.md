# AGENTS.md — rules for ChatGPT / Codex in this repo

CLAUDE.md is the source of truth for scope, approval gates, the task queue and the handoff log. Read it first. This file adds the credit-saving rules Daniel adopted on 2026-12-21.

## One builder, one reviewer
- Every task in the CLAUDE.md queue has exactly one owner who builds. The other agent only reviews.
- Before writing code, check the owner column. If the other agent owns it or has started it, do not build it; review instead.
- Default split: Claude builds backend, architecture and factory UI. ChatGPT builds acceptance tests (`factory/apps/web/e2e/acceptance/` only) and website content. The non-owner reviews.
- Review = read the diff of the stated commit against its acceptance line. Report all findings in one list. No third round unless a blocking bug is found.

## Cost rules
- Use the strongest model and high reasoning only for architecture, Priority integration, security and hard bugs. Use the regular model for builds and reviews, the fast model for tables, text fixes and status updates.
- Batch related queue items into one round.
- Read only the spec chapter the task names, not the whole spec.
- While fixing, run only the failing tests. Run the full suite once before READY_FOR_REVIEW.
- Status in the handoff log: three lines (done, next, blocked).
- One file per output with a fixed name; update in place, no timestamped copies.

## Gates (unchanged, see CLAUDE.md)
No Priority connection, no Production, synthetic data only, Vercel protection stays on, no deleting files without Daniel's approval.
