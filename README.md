# Hand Replayer

Build, replay, and share poker hands.

## Production deployment

Production Convex is deployment `accurate-gerbil-318` in the `angel-santos/hand-replayer` project. The `Deploy Convex` GitHub Actions workflow deploys it on every push to `main` using the repository's `CONVEX_DEPLOY_KEY` secret.

The web app is deployed to Cloudflare Workers manually by the owner. Set `VITE_CONVEX_URL` to the production Convex URL (the repo variable of the same name), then run:

```sh
VITE_CONVEX_URL=<production Convex URL> pnpm deploy:web
```

Wrangler uses its local Cloudflare login. To build and validate the Wrangler bundle without deploying, run `VITE_CONVEX_URL=<production Convex URL> pnpm deploy:web --dry-run`.

Production web URL: **not deployed yet** (fill this in after the owner deploys the web app).

To smoke test a locally built production app or a deployed URL, set `SMOKE_URL` to its origin and run `pnpm smoke`.
