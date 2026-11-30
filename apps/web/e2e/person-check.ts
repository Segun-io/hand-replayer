import { expect, type Locator, type Page } from "@playwright/test";

/**
 * How long a save dialog may wait for Cloudflare: the widget's token, then
 * the local backend's siteverify call, which the server allows 10 s. Longer
 * than Playwright's 5 s default, which a slow round trip can outlast.
 */
export const CLOUDFLARE_WAIT = 15_000;

/** The token the test site keys give. */
export const TEST_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

/**
 * In the save dialog: waits for the person check to pass, then presses
 * "Save". The check runs with Cloudflare's always-pass test site key.
 */
export async function saveInDialog(dialog: Locator) {
	await expect(dialog).toHaveAccessibleName(
		/^(Save this hand|Save hand \S+ of \S+|The hand wasn't saved|The hand may have been saved)$/,
	);
	const save = dialog.getByRole("button", { name: "Save", exact: true });
	await expect(save).toBeEnabled({ timeout: CLOUDFLARE_WAIT });
	await save.click();
}

/**
 * Makes the person check fail for real: Cloudflare's script is loaded as it
 * is, and every widget it draws gets Cloudflare's always-blocks test site
 * key, so the check fails as a refused one does. Set it up before the save
 * dialog opens.
 */
export async function failingCheck(page: Page) {
	await page.route(
		/^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/,
		async (route) => {
			const response = await route.fetch();
			const body = `${await response.text()}
;(() => {
	const turnstile = window.turnstile;
	const render = turnstile.render.bind(turnstile);
	turnstile.render = (element, options) =>
		render(element, { ...options, sitekey: "2x00000000000000000000AB" });
})();`;
			await route.fulfill({ response, body });
		},
	);
}

/**
 * Like `failingCheck`, but switchable: a widget drawn while `fail(true)` is
 * in force gets the always-blocks test site key, and one drawn after
 * `fail(false)` the always-pass key the page has. A widget already drawn
 * keeps the key it was drawn with. Set it up before the save dialog opens.
 */
export async function switchableCheck(page: Page) {
	await page.route(
		/^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/,
		async (route) => {
			const response = await route.fetch();
			const body = `${await response.text()}
;(() => {
	const turnstile = window.turnstile;
	const render = turnstile.render.bind(turnstile);
	turnstile.render = (element, options) =>
		render(
			element,
			window.__failCheck
				? { ...options, sitekey: "2x00000000000000000000AB" }
				: options,
		);
})();`;
			await route.fulfill({ response, body });
		},
	);
	return (on: boolean) =>
		page.evaluate((on) => {
			(window as { __failCheck?: boolean }).__failCheck = on;
		}, on);
}
