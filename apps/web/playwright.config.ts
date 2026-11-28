import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
	testDir: "./e2e",
	// Runs once the web servers are up: waits for the functions themselves.
	globalSetup: "./e2e/backend-ready.ts",
	fullyParallel: true,
	// Named projects would add the project's name to every screenshot file.
	// The table's baselines are named without one, so keep that naming.
	snapshotPathTemplate:
		"{testDir}/{testFilePath}-snapshots/{arg}{-snapshotSuffix}{ext}",
	use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:4173" },
	projects: [
		{ name: "chromium", testIgnore: /turnstile-refused\.spec\.ts/ },
		// Switches the local backend to Cloudflare's always-fail test secret,
		// so it runs alone, once every other test is done.
		{
			name: "turnstile-refused",
			testMatch: /turnstile-refused\.spec\.ts/,
			dependencies: ["chromium"],
		},
	],
	webServer: [
		// The table screenshots need no backend; scripts/table-screenshots.sh
		// sets E2E_NO_BACKEND to run them without one.
		...(process.env.E2E_NO_BACKEND
			? []
			: [
					{
						command: "sh ../../scripts/start-local-convex.sh",
						url: "http://127.0.0.1:3210",
						reuseExistingServer: !process.env.CI,
						timeout: 120_000,
					},
				]),
		{
			command: "pnpm dev --host 127.0.0.1 --port 4173",
			env: {
				VITE_CONVEX_URL: "http://127.0.0.1:3210",
				// Cloudflare's always-pass test site key; the backend has the
				// matching test secret (scripts/local-turnstile-secret.mjs).
				VITE_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
			},
			url: "http://127.0.0.1:4173",
			reuseExistingServer: !process.env.CI,
			timeout: 120_000,
		},
	],
});
