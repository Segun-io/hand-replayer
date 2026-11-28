import { chromium } from "@playwright/test";

// Vite compiles the app's client modules the first time a browser asks for
// them. With several runs at once on one machine, the first tests' pages could
// take longer than an expect's 5 s to come alive while that happens. So one
// page is loaded, and left to come alive, before any test starts.
export default async function warmUp() {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(process.env.E2E_WEB_URL ?? "");
		await page.locator('[data-ready="true"]').waitFor({ timeout: 120_000 });
	} finally {
		await browser.close();
	}
}
