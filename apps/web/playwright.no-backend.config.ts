import { defineConfig, devices } from "@playwright/test";

/**
 * The web app built with no `VITE_CONVEX_URL`, so with no backend: a pasted
 * hand must still replay, and a hand still be built (issue #79). Its own dev
 * server, on a port of its own and never one already running, since a server
 * found there would be another checkout's or have a backend. `pnpm verify`
 * runs it after the other browser tests (`test:e2e:no-backend`), not beside
 * them, because two dev servers of one checkout share Vite's cache.
 */
const PORT = 4391;

export default defineConfig({
	testDir: "./e2e-no-backend",
	use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${PORT}` },
	webServer: {
		command: `pnpm dev --host 127.0.0.1 --port ${PORT} --strictPort`,
		// Empty, so a value in the shell doesn't give this server a backend.
		env: { VITE_CONVEX_URL: "" },
		url: `http://127.0.0.1:${PORT}`,
		reuseExistingServer: false,
		timeout: 120_000,
	},
});
