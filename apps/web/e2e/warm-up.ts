import { chromium, type Page } from "@playwright/test";
import { setLocalTurnstileSecret } from "../../../scripts/local-turnstile-secret.mjs";

// Vite compiles the app's client modules the first time a browser asks for
// them, and each route has modules of its own. With several runs at once on
// one machine, the first tests' pages could take longer than an expect's 5 s
// to come alive while that happens. So each route the tests open is loaded,
// and left to come alive, before any test starts.
const MISSING = "/h/0000000000000000";
type Route = [path: string, alive: (page: Page) => Promise<void>];
// These come alive with no backend. The table screenshots run this way
// (E2E_NO_BACKEND), and open only /dev/table.
const ROUTES: Route[] = [
	["/", (page) => page.locator('[data-ready="true"]').waitFor()],
	["/replay", (page) => page.locator('[data-ready="true"]').waitFor()],
	["/new", (page) => page.locator('[data-editor-ready="true"]').waitFor()],
	["/dev/table", (page) => page.locator('canvas[data-ready="true"]').waitFor()],
];
// A saved hand's page waits on the backend: with none it stays on "Loading
// the hand…" and never shows this text, so these are skipped without one.
const BACKEND_ROUTES: Route[] = [
	[MISSING, (page) => page.getByText("Hand not found").waitFor()],
	[`${MISSING}/edit`, (page) => page.getByText("Hand not found").waitFor()],
	[
		`/embed/${MISSING.slice(3)}`,
		(page) => page.getByText("Hand not found").waitFor(),
	],
];

/**
 * The saves in these tests need the internet: the page loads Cloudflare's
 * Turnstile script, and the local backend calls Cloudflare's siteverify. Say
 * so up front, not as a save that times out.
 */
async function cloudflareReachable() {
	const url = "https://challenges.cloudflare.com/turnstile/v0/api.js";
	try {
		const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
		if (response.ok) return;
		throw new Error(`HTTP ${response.status}`);
	} catch (error) {
		throw new Error(
			`These tests need the internet: they reach Cloudflare Turnstile at challenges.cloudflare.com, from the browser and from the local backend, and ${url} couldn't be fetched (${error instanceof Error ? error.message : error}).`,
		);
	}
}

export default async function warmUp() {
	if (!process.env.E2E_NO_BACKEND) {
		await cloudflareReachable();
		// Cloudflare's always-pass test secret on this run's backend. The
		// script that starts the backend sets it too, but in the background.
		await setLocalTurnstileSecret("pass", { url: process.env.E2E_CONVEX_URL });
	}
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({
			baseURL: process.env.E2E_WEB_URL,
		});
		context.setDefaultTimeout(120_000);
		const routes = process.env.E2E_NO_BACKEND
			? ROUTES
			: [...ROUTES, ...BACKEND_ROUTES];
		await Promise.all(
			routes.map(async ([path, alive]) => {
				const page = await context.newPage();
				await page.goto(path);
				await alive(page);
			}),
		);
	} finally {
		await browser.close();
	}
}
