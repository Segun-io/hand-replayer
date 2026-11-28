# hand-replayer

## Agent workflow

Agents working in this repo read these settings. Keep them current.

- **Base branch:** `main`
- **Verify:** `pnpm verify`
- **Mode:** `finish`
- **Reviewer:** `agent`

Verify is the command that must pass before a PR is ready. Mode `ready` means agents stop with a PR ready for a person to merge; `finish` means agents merge a PR themselves once checks and review pass. Reviewer is the name of the review bot installed on this repo, or `agent` when agents review the PRs.

Work is tracked in GitHub issues. Every open issue has one `type:` label and one `status:` label, and `gh label list` describes each. An issue can be started when it is `status:ready`, has no open "blocked by" issues, and does not carry `needs-human`.

## Local development

- Run the web app with `VITE_CONVEX_URL=http://127.0.0.1:3210 pnpm --filter web dev`, with the local Convex backend running. Without `VITE_CONVEX_URL` the app has no backend and pages that load data stay on their loading state.
- Start a local Convex backend with `sh scripts/start-local-convex.sh`. It runs on this machine at `http://127.0.0.1:3210` (HTTP actions on 3211) and needs no Convex account; if another backend holds 3210 it exits and says so, rather than move to another port. It refuses to start when the environment, `packages/backend/.env.local` or `packages/backend/.env` selects a cloud or self-hosted deployment (`CONVEX_DEPLOYMENT` other than `anonymous:…`, a deploy key, or `CONVEX_SELF_HOSTED_*`), and it takes no arguments except the two port flags the e2e tests pass. The e2e tests start it the same way, so don't create Convex cloud projects for development or tests.
- Run the e2e tests with `pnpm --filter web test:e2e` (part of `pnpm verify`; extra arguments go to Playwright). `scripts/e2e.mjs` starts a web server and a local Convex backend for that run only, on free ports, so several checkouts can verify at once with no port checks. That web server runs with the Cloudflare plugin's debugger inspector off. Runs take turns only to start `convex dev`, whose dashboard port (the first free one from 6790) two CLIs starting together would both choose: a run holds `127.0.0.1:6780` from starting the CLI until its dashboard answers, a few seconds. The servers stop when the run ends, fails or is interrupted. The backend starts from no data each run (it erases this checkout's `packages/backend/.convex/local`), so it serves only this checkout's functions, and the run refuses to start while a backend from the same checkout is running or when `ps` can't be run to check. When the run ends it erases that data again and puts `packages/backend/.env.local` back as it was, byte for byte, so a test run erases the dev backend's data but doesn't change how the dev backend starts.
- The pure TypeScript poker engine lives in `packages/engine`; it has no runtime dependencies.
- Production Convex is `accurate-gerbil-318` in the `angel-santos/hand-replayer` project. GitHub Actions deploys it on every push to `main` using `CONVEX_DEPLOY_KEY`.
- The owner deploys the web app to Cloudflare by hand with `pnpm deploy:web`, from a clean `main` that matches `origin/main`. The script builds against production Convex and uses Wrangler's local login; CI does not deploy the web app, and agents must not run a real deploy. Use `pnpm deploy:web --dry-run` to check the build and Wrangler bundle without deploying.
- Production web URL: **not deployed yet** (fill this in after the owner deploys the web app).
- Run a browser smoke check against a built app with `SMOKE_URL=<url> pnpm smoke`.
- Run the full check suite with `pnpm verify`.
- The home page `/` is the replayer (`apps/web/src/replayer`): paste a hand history and replay it. Its look is specified in `docs/design/replayer.md`, and the colours every page uses are the UI kit's variables in `packages/ui/src/styles/globals.css`. A hand-history format is plugged in at one place, `apps/web/src/replayer/import-hands.ts`.
- Saved hands live in the Convex `hands` table (`packages/backend/convex/hands.ts`): `create` returns a public id and an edit token that is stored only as a SHA-256, and every record is checked with the engine's validator and a 64 KiB limit (as sent and as stored, after `migrate()`), inside a mutation so its time limit bounds the engine. A guard in the same mutations caps saves per hour and total stored bytes across the deployment (`MAX_SAVES_PER_HOUR`, `MAX_TOTAL_BYTES`, kept in the `usage` table; the owner set them on issue #51). The total doesn't clear by itself: after deleting hands in the Convex dashboard, set the `usage` document's `bytes` to the sum of `bytes` over the hands left (0 if none), or saving stays refused. `get` returns the record at the backend's version, and the backend deploys on merge while the web app is deployed by hand: after a merge that changes the record version, redeploy the web app, or saved hands ask viewers to reload until it is. `/h/:publicId` replays a saved hand and `/embed/:publicId` is the same replay for other sites' iframes; only `/embed/` may be framed (`frame-ancestors`). Their look is in `docs/design/replayer.md` under "Saved hands".
- The poker table is drawn by `packages/table` (timeline and Canvas 2D renderer, no React). Look at it on its own at `/dev/table`, a route that exists only in development builds. Its look is specified in `docs/design/table.md`.
- The table's screenshot baselines (`apps/web/e2e/table.spec.ts-snapshots`) are made on Linux, because text is drawn differently on macOS and Windows. Off Linux, `pnpm verify` skips those comparisons and CI runs them. After changing how the table draws, run `pnpm screenshots` to compare in a Linux image with CI's Ubuntu release and browser (needs Docker), look at what changed, and run `pnpm screenshots:update` to rewrite the baselines. Never loosen the comparison to make it pass.
