#!/usr/bin/env sh
# Starts a Convex backend on this machine with no Convex account or cloud
# project. Playwright uses it, locally and in CI.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$(dirname "$SCRIPT_DIR")"

CONVEX_AGENT_MODE=anonymous exec pnpm --filter @hand-replayer/backend dev
