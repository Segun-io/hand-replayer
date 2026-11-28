import { chromium, type Page } from "@playwright/test";

// Vite compiles the app's client modules the first time a browser asks for
// them, and each route has modules of its own. With several runs at once on
// one machine, the first tests' pages could take longer than an expect's 5 s
// to come alive while that happens. So each route the tests open is loaded,
// and left to come alive, before any test starts.
const MISSING = "/h/0000000000000000";
const ROUTES: [string, (page: Page) => Promise<void>][] = [
	["/", (page) => page.locator('[data-ready="true"]').waitFor()],
	["/new", (page) => page.locator('[data-editor-ready="true"]').waitFor()],
	[MISSING, (page) => page.getByText("Hand not found").waitFor()],
	[`${MISSING}/edit`, (page) => page.getByText("Hand not found").waitFor()],
	[
		`/embed/${MISSING.slice(3)}`,
		(page) => page.getByText("Hand not found").waitFor(),
	],
];

export default async function warmUp() {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({
			baseURL: process.env.E2E_WEB_URL,
		});
		context.setDefaultTimeout(120_000);
		await Promise.all(
			ROUTES.map(async ([path, alive]) => {
				const page = await context.newPage();
				await page.goto(path);
				await alive(page);
			}),
		);
	} finally {
		await browser.close();
	}
}
