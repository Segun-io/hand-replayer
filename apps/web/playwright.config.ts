import { defineConfig, devices } from "@playwright/test";
import { webUrl } from "./e2e/servers";

// scripts/e2e.mjs starts this run's own web server and local Convex backend,
// on free ports, and passes their URLs in (e2e/servers.ts). Run the tests
// with `pnpm --filter web test:e2e`.

export default defineConfig({
	testDir: "./e2e",
	// Runs once the servers are up and the backend serves this checkout's
	// functions: loads each route once, so no test waits on a first compile.
	globalSetup: "./e2e/warm-up.ts",
	fullyParallel: true,
	// Named projects would add the project's name to every screenshot file.
	// The table's baselines are named without one, so keep that naming.
	snapshotPathTemplate:
		"{testDir}/{testFilePath}-snapshots/{arg}{-snapshotSuffix}{ext}",
	use: { ...devices["Desktop Chrome"], baseURL: webUrl() },
	projects: [
		{ name: "chromium", testIgnore: /turnstile-refused\.spec\.ts/ },
		// Switches this run's backend to Cloudflare's always-fail test secret,
		// so it runs alone, once every other test is done.
		{
			name: "turnstile-refused",
			testMatch: /turnstile-refused\.spec\.ts/,
			dependencies: ["chromium"],
			// The project changes its run's single backend secret. Repeats must
			// share one worker so one repeat cannot restore it during another.
			workers: 1,
		},
	],
});
