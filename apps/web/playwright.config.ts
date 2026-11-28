import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
	testDir: "./e2e",
	// Runs once the web servers are up: waits for the functions themselves.
	globalSetup: "./e2e/backend-ready.ts",
	fullyParallel: true,
	use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:4173" },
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
			env: { VITE_CONVEX_URL: "http://127.0.0.1:3210" },
			url: "http://127.0.0.1:4173",
			reuseExistingServer: !process.env.CI,
			timeout: 120_000,
		},
	],
});
