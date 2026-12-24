#!/usr/bin/env bash
# Vercel build for the factory web app (project Root Directory: factory/apps/web).
# Production builds are refused: Production is not approved. Preview builds prepare the Preview database first.
set -euo pipefail
if [ "${VERCEL_ENV:-}" = "production" ]; then echo "Production deploys are not approved"; exit 1; fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
pnpm --dir "$ROOT" --filter @yc/db generate
pnpm --dir "$ROOT" --filter @yc/db setup:preview
if [ "${VERCEL_ENV:-}" = "preview" ]; then (cd "$ROOT/apps/web" && pnpm exec tsx scripts/preview-demo.ts); fi
pnpm --dir "$ROOT/apps/web" build
