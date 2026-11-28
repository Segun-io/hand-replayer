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
- Start a local Convex backend with `sh scripts/start-local-convex.sh`. It runs on this machine at `http://127.0.0.1:3210` and needs no Convex account. Playwright starts it the same way, so don't create Convex cloud projects for development or tests.
- The pure TypeScript poker engine lives in `packages/engine`; it has no runtime dependencies.
- `pnpm --filter @hand-replayer/engine test:walk` walks every order of play over small hands (2 and 3 seats, before the flop, about 16 s) and checks that every record the engine accepts ends with pots that can all be awarded. It is too slow for `pnpm verify`, so run it after changing the betting or pot rules in `packages/engine/src/rules.ts`.
- Production Convex is `accurate-gerbil-318` in the `angel-santos/hand-replayer` project. GitHub Actions deploys it on every push to `main` using `CONVEX_DEPLOY_KEY`.
- The owner deploys the web app to Cloudflare by hand with `pnpm deploy:web`, from a clean `main` that matches `origin/main`. The script builds against production Convex and uses Wrangler's local login; CI does not deploy the web app, and agents must not run a real deploy. Use `pnpm deploy:web --dry-run` to check the build and Wrangler bundle without deploying.
- Production web URL: **not deployed yet** (fill this in after the owner deploys the web app).
- Run a browser smoke check against a built app with `SMOKE_URL=<url> pnpm smoke`.
- Run the full check suite with `pnpm verify`.
- The home page `/` is the replayer (`apps/web/src/replayer`): paste a hand history and replay it. Its look is specified in `docs/design/replayer.md`, and the colours every page uses are the UI kit's variables in `packages/ui/src/styles/globals.css`. A hand-history format is plugged in at one place, `apps/web/src/replayer/import-hands.ts`.
- Saved hands live in the Convex `hands` table (`packages/backend/convex/hands.ts`): `create` returns a public id and an edit token that is stored only as a SHA-256, and every record is checked with the engine's validator and a 64 KiB limit (as sent and as stored, after `migrate()`), inside a mutation so its time limit bounds the engine. A guard in the same mutations caps saves per hour and total stored bytes across the deployment (`MAX_SAVES_PER_HOUR`, `MAX_TOTAL_BYTES`, kept in the `usage` table; the owner set them on issue #51). The total doesn't clear by itself: after deleting hands in the Convex dashboard, set the `usage` document's `bytes` to the sum of `bytes` over the hands left (0 if none), or saving stays refused. `get` returns the record at the backend's version, and the backend deploys on merge while the web app is deployed by hand: after a merge that changes the record version, redeploy the web app, or saved hands ask viewers to reload until it is. `/h/:publicId` replays a saved hand and `/embed/:publicId` is the same replay for other sites' iframes; only `/embed/` may be framed (`frame-ancestors`). Their look is in `docs/design/replayer.md` under "Saved hands".
- The replay offers MP4 export (`apps/web/src/replayer/video`): frames are drawn with `packages/table` into an OffscreenCanvas and encoded in the browser with WebCodecs (H.264) and Mediabunny, falling back to MediaRecorder in real time where WebCodecs can't encode H.264. There is no server. Its look is in `docs/design/replayer.md` under "Video export", and `apps/web/e2e/video.spec.ts` reads the exported files back with Mediabunny.
- The hand editor (`apps/web/src/editor`) is at `/new` and, for the browser that holds a saved hand's edit token, at `/h/:publicId/edit`. Its look is specified in `docs/design/editor.md`. `model.ts` holds the form's draft and `compile`, which turns it into a hand record and asks the engine about it: the legal actions come from `legalActions`, problems from `validate` (shown at the place their path points to), and awards from the table's timeline. The editor decides no poker rule; the one thing it writes itself is the forced posts of a new hand (`standardPosts`), which the engine checks. Two rules hold for every change to a draft, and `docs/design/editor.md` ("Amounts" and "A hand the editor wouldn't build") spells them out: a unit only shows or reads a number, so an amount is held exactly and rounded only where it is typed, in sight; and an edit changes only what was edited, so a loaded hand keeps its own forced posts while the setup they were posted for stands. Its unit tests run with `pnpm --filter web test`.
- The poker table is drawn by `packages/table` (timeline and Canvas 2D renderer, no React). Look at it on its own at `/dev/table`, a route that exists only in development builds. Its look is specified in `docs/design/table.md`.
- The table's screenshot baselines (`apps/web/e2e/table.spec.ts-snapshots`) are made on Linux, because text is drawn differently on macOS and Windows. Off Linux, `pnpm verify` skips those comparisons and CI runs them. After changing how the table draws, run `pnpm screenshots` to compare in a Linux image with CI's Ubuntu release and browser (needs Docker), look at what changed, and run `pnpm screenshots:update` to rewrite the baselines. Never loosen the comparison to make it pass.
