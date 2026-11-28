import { defineConfig, devices } from "@playwright/test";

if (!process.env.SMOKE_URL) {
	throw new Error("Set SMOKE_URL to the URL of the app to smoke test.");
}

export default defineConfig({
	testDir: "./e2e-smoke",
	use: { ...devices["Desktop Chrome"], baseURL: process.env.SMOKE_URL },
});
