#!/usr/bin/env sh
# Runs the table screenshot tests in the Linux image that matches CI's
# browser, from any machine with Docker. The baselines are Linux-only, so
# this is how to compare against them, or rewrite them, on macOS or Windows.
#
#   sh scripts/table-screenshots.sh            compare with the baselines
#   sh scripts/table-screenshots.sh --update   rewrite the baselines
#
# It copies the working tree into the container, installs dependencies there
# (the host's node_modules are built for another system), and runs only
# apps/web/e2e/table.spec.ts, with no Convex backend. With --update the new
# baselines are copied back into the working tree.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT=$(dirname "$SCRIPT_DIR")
SNAPSHOTS=apps/web/e2e/table.spec.ts-snapshots

UPDATE=""
if [ "${1:-}" = "--update" ]; then
	UPDATE="--update-snapshots"
fi

PLAYWRIGHT=$(node -p "require('$ROOT/node_modules/@playwright/test/package.json').version")
PNPM=$(node -p "require('$ROOT/package.json').packageManager.split('@')[1]")
# CI runs on x86-64. Set SCREENSHOT_PLATFORM to run another architecture.
PLATFORM=${SCREENSHOT_PLATFORM:-linux/amd64}

mkdir -p "$ROOT/$SNAPSHOTS"
docker run --rm --ipc=host --platform "$PLATFORM" \
	-v "$ROOT":/repo:ro \
	-v "$ROOT/$SNAPSHOTS":/out \
	-v hand-replayer-pnpm-store:/pnpm-store \
	-e CI=1 -e E2E_NO_BACKEND=1 \
	"mcr.microsoft.com/playwright:v$PLAYWRIGHT-noble" \
	sh -euc "
		rm -rf /out/.failed
		mkdir /work
		cd /repo
		tar --exclude=node_modules --exclude=.git --exclude=.turbo \
			--exclude=.wrangler --exclude=.convex --exclude=dist \
			--exclude=test-results --exclude=playwright-report -cf - . |
			tar -xf - -C /work
		cd /work
		npm install --global --silent pnpm@$PNPM
		pnpm install --frozen-lockfile --store-dir /pnpm-store
		cd apps/web
		status=0
		pnpm exec playwright test table.spec.ts $UPDATE || status=\$?
		if [ -n '$UPDATE' ]; then
			rm -f /out/*-linux.png
			cp /work/$SNAPSHOTS/*-linux.png /out/
		elif [ \$status -ne 0 ]; then
			# Leave what was drawn next to the baselines' folder for a look.
			mkdir -p /out/.failed
			find test-results -name '*.png' -exec cp {} /out/.failed/ \;
			echo 'Screenshots differ. Actual and diff images are in $SNAPSHOTS/.failed/'
		fi
		exit \$status
	"
