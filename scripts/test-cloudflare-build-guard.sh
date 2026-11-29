#!/usr/bin/env bash
# Builds the web app as Cloudflare's build does (WORKERS_CI set, `vite build`
# in apps/web) and checks the guard in apps/web/vite.config.ts: no
# VITE_CONVEX_URL fails and names it, another URL fails, and the production
# URL (apps/web/production.json) builds. Nothing is deployed. `pnpm verify`
# runs it (test:cloudflare-build).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
production="$(node -p "require('$root/apps/web/production.json').convexUrl")"
out="$(mktemp)"
# The last build here has the production URL in it and is not one to keep:
# it goes when the script ends, and the next build (`pnpm verify` builds again
# after this) makes its own.
trap 'rm -f "$out"; rm -rf "$root/apps/web/dist"' EXIT
failures=0

build() {
  (cd "$root/apps/web" && env -u VITE_CONVEX_URL WORKERS_CI=1 "$@" pnpm build) >"$out" 2>&1
}
fail() {
  echo "FAIL: $1" >&2
  sed 's/^/  | /' "$out" | tail -20 >&2
  failures=$((failures + 1))
}

if build; then
  fail "a Cloudflare build without VITE_CONVEX_URL succeeded"
elif ! grep -q 'VITE_CONVEX_URL is not set' "$out" || ! grep -q "Settings › Build" "$out"; then
  fail "a Cloudflare build without VITE_CONVEX_URL failed without naming it and where to set it (a VITE_CONVEX_URL in apps/web/.env or .env.local counts as set: this script clears only the shell's)"
else
  echo "ok: no VITE_CONVEX_URL is refused, and the message says what to set where"
fi

if build VITE_CONVEX_URL=http://127.0.0.1:3210; then
  fail "a Cloudflare build with a local VITE_CONVEX_URL succeeded"
elif ! grep -q 'VITE_CONVEX_URL is "http://127.0.0.1:3210"' "$out"; then
  fail "a Cloudflare build with a local VITE_CONVEX_URL failed for another reason"
else
  echo "ok: another VITE_CONVEX_URL is refused"
fi

if ! build VITE_CONVEX_URL="$production"; then
  fail "a Cloudflare build with the production VITE_CONVEX_URL failed"
elif ! grep -rqF "$production" "$root/apps/web/dist/client"; then
  fail "a Cloudflare build with the production VITE_CONVEX_URL didn't put it in the page's code"
else
  echo "ok: the production VITE_CONVEX_URL builds, and the page's code has it"
fi

exit "$failures"
