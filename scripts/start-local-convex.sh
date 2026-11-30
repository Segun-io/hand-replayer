#!/usr/bin/env sh
# Starts a Convex backend on this machine with no Convex account or cloud
# project.
#
#   sh scripts/start-local-convex.sh
#
# runs the backend you develop against, on http://127.0.0.1:3210, with its
# data in packages/backend/.convex/local.
#
# scripts/e2e.mjs runs it for each e2e test run, locally and in CI, as
#
#   E2E_BACKEND_DIR=<copy of packages/backend> E2E_CONVEX_URL=<url> \
#     sh scripts/start-local-convex.sh --local-cloud-port <port> --local-site-port <port>
#
# which starts a backend of that run's own, in the copy (so from no data) and
# on the run's two ports; packages/backend/.convex/local is never touched.
# `convex dev` exits before pushing anything when the port flags are given
# for a deployment that isn't local.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$(dirname "$SCRIPT_DIR")"

if [ "$#" -gt 0 ] && [ -z "${E2E_BACKEND_DIR:-}" ]; then
	echo "start-local-convex.sh takes no arguments; scripts/e2e.mjs passes ports with E2E_BACKEND_DIR." >&2
	exit 1
fi
if [ -n "${E2E_BACKEND_DIR:-}" ] && [ "$#" -eq 0 ]; then
	echo "start-local-convex.sh needs the run's ports with E2E_BACKEND_DIR." >&2
	exit 1
fi

# Saving needs a Turnstile secret. Once the backend is up, give it
# Cloudflare's always-pass test secret (never a real one); this exits by
# itself. For a test run it sets it on that run's backend (E2E_CONVEX_URL).
node "$SCRIPT_DIR/local-turnstile-secret.mjs" pass --wait &

if [ -n "${E2E_BACKEND_DIR:-}" ]; then
	cd "$E2E_BACKEND_DIR"
	CONVEX_AGENT_MODE=anonymous exec ./node_modules/.bin/convex dev "$@"
fi
cd packages/backend
CONVEX_AGENT_MODE=anonymous exec ./node_modules/.bin/convex dev --local-cloud-port 3210 --local-site-port 3211
