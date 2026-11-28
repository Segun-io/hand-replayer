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
	use: { ...devices["Desktop Chrome"], baseURL },
});
