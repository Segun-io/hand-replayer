import { defineConfig } from "vitest/config";

// Unit tests of the plain TypeScript under `src`. The pages are tested in a
// browser by Playwright (`e2e`).
export default defineConfig({
	test: { include: ["src/**/*.test.ts"] },
});
