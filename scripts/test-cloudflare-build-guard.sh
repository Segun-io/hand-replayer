#!/usr/bin/env bash
# Builds the web app as Cloudflare's build does (WORKERS_CI and
# WORKERS_CI_BRANCH set, `vite build` in apps/web) and checks the rule in
# apps/web/vite.config.ts: a build of main with no VITE_CONVEX_URL uses the
# production URL (apps/web/production.json) by itself, the same URL set by hand
# builds, another URL fails, and a build of any other branch fails, with or
# without the URL. A build that is not Cloudflare's gets no URL from any of
# this. Nothing is deployed. `pnpm verify` runs it (test:cloudflare-build).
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
  (cd "$root/apps/web" && env -u VITE_CONVEX_URL -u WORKERS_CI_BRANCH WORKERS_CI=1 "$@" pnpm build) >"$out" 2>&1
}
fail() {
  echo "FAIL: $1" >&2
  sed 's/^/  | /' "$out" | tail -20 >&2
  failures=$((failures + 1))
}
has_production() {
  grep -rqF "$production" "$root/apps/web/dist/client"
}

# A VITE_CONVEX_URL in apps/web/.env or .env.local counts as set: this script
# clears only the shell's.
rm -rf "$root/apps/web/dist"
if ! build WORKERS_CI_BRANCH=main; then
  fail "a Cloudflare build of main without VITE_CONVEX_URL failed"
elif ! has_production; then
  fail "a Cloudflare build of main without VITE_CONVEX_URL didn't put the production URL in the page's code"
elif ! grep -q "WORKERS_CI_BRANCH=main; VITE_CONVEX_URL=$production" "$out"; then
  fail "a Cloudflare build of main didn't say in its log which branch and URL it used"
else
  echo "ok: a build of main with no VITE_CONVEX_URL has the production URL in the page's code"
fi

rm -rf "$root/apps/web/dist"
if ! build; then
  fail "a Cloudflare build that names no branch failed"
elif ! has_production; then
  fail "a Cloudflare build that names no branch didn't put the production URL in the page's code"
else
  echo "ok: a build that names no branch is taken for main"
fi

rm -rf "$root/apps/web/dist"
if ! build WORKERS_CI_BRANCH=main VITE_CONVEX_URL="$production"; then
  fail "a Cloudflare build of main with the production VITE_CONVEX_URL set failed"
elif ! has_production; then
  fail "a Cloudflare build of main with the production VITE_CONVEX_URL set didn't put it in the page's code"
else
  echo "ok: a build of main with the production VITE_CONVEX_URL set builds"
fi

rm -rf "$root/apps/web/dist"
if ! (cd "$root/apps/web" && env -u VITE_CONVEX_URL -u WORKERS_CI -u WORKERS_CI_BRANCH pnpm build) >"$out" 2>&1; then
  fail "a build that is not Cloudflare's failed"
elif has_production; then
  fail "a build that is not Cloudflare's got the production URL without being given it"
else
  echo "ok: a build that is not Cloudflare's gets no URL by itself"
fi

if build WORKERS_CI_BRANCH=main VITE_CONVEX_URL=http://127.0.0.1:3210; then
  fail "a Cloudflare build of main with a local VITE_CONVEX_URL succeeded"
elif ! grep -q 'VITE_CONVEX_URL is "http://127.0.0.1:3210"' "$out"; then
  fail "a Cloudflare build of main with a local VITE_CONVEX_URL failed for another reason"
else
  echo "ok: a build of main with another VITE_CONVEX_URL is refused"
fi

if build WORKERS_CI_BRANCH=some-branch; then
  fail "a Cloudflare build of another branch succeeded"
elif ! grep -q 'the branch "some-branch"' "$out" || ! grep -q "Branch control" "$out"; then
  fail "a Cloudflare build of another branch failed without naming the branch and where to turn branch builds off"
else
  echo "ok: a build of another branch is refused, and the message says where to turn branch builds off"
fi

if build WORKERS_CI_BRANCH=some-branch VITE_CONVEX_URL="$production"; then
  fail "a Cloudflare build of another branch with the production VITE_CONVEX_URL succeeded"
elif ! grep -q 'the branch "some-branch"' "$out"; then
  fail "a Cloudflare build of another branch with the production VITE_CONVEX_URL failed for another reason"
else
  echo "ok: a build of another branch is refused even with the production VITE_CONVEX_URL"
fi

exit "$failures"
