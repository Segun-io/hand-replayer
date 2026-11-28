# Hand Replayer

Build, replay, and share poker hands.

## Production deployment

Production Convex is deployment `accurate-gerbil-318` in the `angel-santos/hand-replayer` project. The `Deploy Convex` GitHub Actions workflow deploys it on every push to `main` using the repository's `CONVEX_DEPLOY_KEY` secret.

The web app is deployed to Cloudflare Workers manually by the owner. On an up-to-date, clean `main`, run:

```sh
pnpm deploy:web
```

The script builds against the production Convex URL and deploys with Wrangler's local Cloudflare login. It refuses to deploy from another branch, with uncommitted changes, or when `main` differs from `origin/main`. To build and validate the Wrangler bundle without deploying, run `pnpm deploy:web --dry-run`, which works from any branch.

Production web URL: **not deployed yet** (fill this in after the owner deploys the web app).

To smoke test a locally built production app or a deployed URL, set `SMOKE_URL` to its origin and run `pnpm smoke`.
