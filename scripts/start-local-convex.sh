#!/usr/bin/env sh
# Starts a Convex backend on this machine with no Convex account or cloud
# project. Playwright uses it, locally and in CI.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$(dirname "$SCRIPT_DIR")"

# Saving needs a Turnstile secret. Once the backend is up, give it
# Cloudflare's always-pass test secret (never a real one); this exits by
# itself.
node scripts/local-turnstile-secret.mjs pass --wait &

CONVEX_AGENT_MODE=anonymous exec pnpm --filter @hand-replayer/backend dev
