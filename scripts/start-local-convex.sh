#!/usr/bin/env sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO_ROOT=$(dirname "$SCRIPT_DIR")
cd "$REPO_ROOT"

if [ ! -f packages/backend/.env.local ]; then
	pnpm --filter @hand-replayer/backend exec convex dev --configure new --project hand-replayer --dev-deployment local --once --typecheck disable
fi

pnpm --filter @hand-replayer/backend dev
