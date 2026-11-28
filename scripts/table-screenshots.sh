#!/usr/bin/env sh
# Runs the table screenshot tests on Linux from any machine with Docker, in
# an image with the Ubuntu release and the browser CI uses. The baselines are
# Linux-only, so this is how to compare against them, or rewrite them, on
# macOS or Windows.
#
#   sh scripts/table-screenshots.sh            compare with the baselines
#   sh scripts/table-screenshots.sh --update   rewrite the baselines
#
# It copies the working tree into the container, installs dependencies there
# (the host's node_modules are built for another system), and runs only
# apps/web/e2e/table.spec.ts, with no Convex backend. Nothing is read from
# the host's node_modules, and the host needs no Node.
#
# With --update every baseline is made again from nothing and the folder in
# the working tree is replaced, so the baseline of a renamed or deleted test
# goes away. A frame that draws the same pixels gets the same file, so git
# shows only the baselines that changed. If a test fails, the working tree's
# baselines are left as they were.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT=$(dirname "$SCRIPT_DIR")
SNAPSHOTS=apps/web/e2e/table.spec.ts-snapshots

UPDATE=""
if [ "${1:-}" = "--update" ]; then
	UPDATE="--update-snapshots"
fi

# The Ubuntu release of CI's `ubuntu-latest` runner: 26.04, "resolute". When
# the runner moves to a new release, change it here and make the baselines
# again.
UBUNTU=resolute
# The Playwright version the lockfile pins: the one `pnpm install
# --frozen-lockfile` installs in the container, whose browser the image must
# carry.
PLAYWRIGHT=$(sed -n "s/^  '@playwright\/test@\([0-9][0-9.]*\)':\$/\1/p" "$ROOT/pnpm-lock.yaml" | sort -u)
PNPM=$(sed -n 's/.*"packageManager": *"pnpm@\([0-9][0-9.]*\).*/\1/p' "$ROOT/package.json")
case "$PLAYWRIGHT" in
"" | *"
"*)
	echo "Expected one @playwright/test version in pnpm-lock.yaml, found: ${PLAYWRIGHT:-none}" >&2
	exit 1
	;;
esac
if [ -z "$PNPM" ]; then
	echo "No pnpm version in package.json's packageManager" >&2
	exit 1
fi
# CI runs on x86-64. Set SCREENSHOT_PLATFORM to run another architecture.
PLATFORM=${SCREENSHOT_PLATFORM:-linux/amd64}

mkdir -p "$ROOT/$SNAPSHOTS"
docker run --rm --ipc=host --platform "$PLATFORM" \
	-v "$ROOT":/repo:ro \
	-v "$ROOT/$SNAPSHOTS":/out \
	-v hand-replayer-pnpm-store:/pnpm-store \
	-e CI=1 -e E2E_NO_BACKEND=1 \
	"mcr.microsoft.com/playwright:v$PLAYWRIGHT-$UBUNTU" \
	sh -euc "
		rm -rf /out/.failed
		mkdir /work
		# Copy the files with find and cp: Ubuntu 26.04's tar cannot extract
		# under the x86-64 emulation of an Apple silicon Mac.
		cd /repo
		find . \( -name node_modules -o -name .git -o -name .turbo \
			-o -name .wrangler -o -name .convex -o -name dist \
			-o -name test-results -o -name playwright-report \) -prune \
			-o -type f -print0 | xargs -0 cp --parents -t /work
		cd /work
		npm install --global --silent pnpm@$PNPM
		pnpm install --frozen-lockfile --store-dir /pnpm-store
		# Start from no baselines, so none outlives its test.
		if [ -n '$UPDATE' ]; then rm -f /work/$SNAPSHOTS/*-linux.png; fi
		cd apps/web
		status=0
		pnpm exec playwright test table.spec.ts $UPDATE || status=\$?
		if [ -n '$UPDATE' ]; then
			if [ \$status -eq 0 ]; then
				rm -f /out/*-linux.png
				cp /work/$SNAPSHOTS/*-linux.png /out/
			else
				echo 'A test failed, so the baselines in the working tree were not changed.'
			fi
		elif [ \$status -ne 0 ]; then
			# Leave what was drawn next to the baselines' folder for a look.
			mkdir -p /out/.failed
			find test-results -name '*.png' -exec cp {} /out/.failed/ \;
			echo 'Screenshots differ. Actual and diff images are in $SNAPSHOTS/.failed/'
		fi
		exit \$status
	"
