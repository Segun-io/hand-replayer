#!/usr/bin/env sh
# Starts a Convex backend on this machine with no Convex account or cloud
# project. With no arguments it runs at http://127.0.0.1:3210 (HTTP actions on
# 3211), whatever ports an earlier run saved. scripts/e2e.mjs runs it for the
# Playwright tests, locally and in CI, with its own two ports:
#   sh scripts/start-local-convex.sh --local-cloud-port <port> --local-site-port <port>
# No other arguments are accepted.
#
# Two things keep it local. check-local-convex.mjs refuses to start when the
# environment, packages/backend/.env.local or packages/backend/.env selects a
# cloud or self-hosted deployment. And the port flags, which are passed every
# time: `convex dev` exits before pushing anything when they are given for a
# deployment that isn't local. They are hidden flags of the CLI; keep them.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$(dirname "$SCRIPT_DIR")"

if [ "$#" -eq 0 ]; then
	set -- --local-cloud-port 3210 --local-site-port 3211
fi
node "$SCRIPT_DIR/check-local-convex.mjs" "$@"

# Saving needs a Turnstile secret. Once the backend is up, give it
# Cloudflare's always-pass test secret (never a real one); this exits by
# itself. It sets it on E2E_CONVEX_URL when scripts/e2e.mjs runs this, and
# on 3210 otherwise.
node "$SCRIPT_DIR/local-turnstile-secret.mjs" pass --wait &

CONVEX_AGENT_MODE=anonymous CONVEX_ALLOW_ANONYMOUS=true \
	exec pnpm --filter @hand-replayer/backend dev "$@"
