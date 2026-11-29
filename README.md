# Hand Replayer

Build, replay, and share poker hands.

## Production deployment

Production Convex is deployment `accurate-gerbil-318` in the `angel-santos/hand-replayer` project. The `Deploy Convex` GitHub Actions workflow deploys it on every push to `main` using the repository's `CONVEX_DEPLOY_KEY` secret.

The web app deploys to the Cloudflare Worker `hand-replayer-web` on every push to `main`, from Cloudflare's Git integration (Workers Builds), at the same time as the Convex deploy. Every merge to `main` is a release. The build settings live in the Cloudflare dashboard and are listed in `AGENTS.md`; a build of `main` there takes the production Convex URL from `apps/web/production.json` by itself, and a build of any other branch fails, so no preview of unreviewed code is deployed against production.

Production web URL: `https://hand-replayer-web.segun.workers.dev`.

When Cloudflare's build can't deploy, the owner can deploy by hand from an up-to-date, clean `main`:

```sh
pnpm deploy:web
```

The script builds against the production Convex URL and deploys with Wrangler's local Cloudflare login. It refuses to deploy from another branch, with uncommitted changes, or when `main` differs from `origin/main`. To build and validate the Wrangler bundle without deploying, run `pnpm deploy:web --dry-run`, which works from any branch.

To smoke test a locally built production app or a deployed URL, set `SMOKE_URL` to its origin and run `pnpm smoke`.
