#!/usr/bin/env sh
# Starts a Convex backend on this machine with no Convex account or cloud
# project. scripts/e2e.mjs uses it for the Playwright tests, locally and in
# CI, passing the ports to use; any arguments go to `convex dev`.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$(dirname "$SCRIPT_DIR")"

CONVEX_AGENT_MODE=anonymous exec pnpm --filter @hand-replayer/backend dev "$@"
