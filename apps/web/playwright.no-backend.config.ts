import { defineConfig, devices } from "@playwright/test";
import { webUrl } from "./e2e/servers";

/**
 * The web app built with no `VITE_CONVEX_URL`, so with no backend: a pasted
 * hand must still replay, and a hand still be built (issue #79). Run it with
 * `pnpm --filter web test:e2e:no-backend`: scripts/e2e.mjs `--no-backend`
 * starts a dev server of this run's own, on a free port, with
 * `VITE_CONVEX_URL` empty and no backend. `pnpm verify` runs it after the
 * other browser tests, not beside them, because two dev servers of one
 * checkout share Vite's cache.
 */
if (!process.env.E2E_NO_BACKEND) {
	throw new Error(
		"Run these tests with `pnpm --filter web test:e2e:no-backend`, which starts a web server with no backend.",
	);
}

export default defineConfig({
	testDir: "./e2e-no-backend",
	use: { ...devices["Desktop Chrome"], baseURL: webUrl() },
});
