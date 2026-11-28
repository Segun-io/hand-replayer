import { defineConfig, devices } from "@playwright/test";

// scripts/e2e.mjs starts this checkout's servers on free ports and passes
// their URLs in; run the tests with `pnpm --filter web test:e2e`.
const baseURL = process.env.E2E_WEB_URL;
if (!baseURL) {
	throw new Error(
		"Run the e2e tests with `pnpm --filter web test:e2e`, which starts the servers they use.",
	);
}

export default defineConfig({
	testDir: "./e2e",
	globalSetup: "./e2e/warm-up.ts",
	fullyParallel: true,
	// Named projects would add the project's name to every screenshot file.
	// The table's baselines are named without one, so keep that naming.
	snapshotPathTemplate:
		"{testDir}/{testFilePath}-snapshots/{arg}{-snapshotSuffix}{ext}",
	use: { ...devices["Desktop Chrome"], baseURL },
	projects: [
		{ name: "chromium", testIgnore: /turnstile-refused\.spec\.ts/ },
		// Switches this run's backend to Cloudflare's always-fail test secret,
		// so it runs alone, once every other test is done.
		{
			name: "turnstile-refused",
			testMatch: /turnstile-refused\.spec\.ts/,
			dependencies: ["chromium"],
		},
	],
});
