import { expect, type Locator } from "@playwright/test";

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
		/^(Save this hand|The hand wasn't saved|The hand may have been saved)$/,
	);
	const save = dialog.getByRole("button", { name: "Save", exact: true });
	await expect(save).toBeEnabled({ timeout: CLOUDFLARE_WAIT });
	await save.click();
}
