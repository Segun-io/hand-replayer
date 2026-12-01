import { expect, type Page } from "@playwright/test";

// A new hand in the editor has eight players with no name, which the record
// calls "Hero" and "Villain 1", … (issue #152; `editor-setup.spec.ts` tests
// that). Tests written for the six named players a new hand had before use
// these.

/** The name field of the player in `seat` of the record, in the Setup tab. */
export const nameField = (page: Page, seat: number) =>
	page.locator(
		`#editor-panel-setup li[data-seat="${seat}"] input[aria-label^="Name of"]`,
	);

/** Names every player at the table "Player <seat>". */
export async function namePlayers(page: Page) {
	const seats = await page
		.locator("#editor-panel-setup li[data-seat]")
		.evaluateAll((rows) =>
			rows.map((row) => Number((row as HTMLElement).dataset.seat)),
		);
	for (const seat of seats) await nameField(page, seat).fill(`Player ${seat}`);
}

/**
 * Makes the new hand on the Setup tab six players named "Player 1" to
 * "Player 6", the hero in seat 1 on the button.
 */
export async function sixNamedPlayers(page: Page) {
	const players = page.getByLabel("Number of players", { exact: true });
	await players.selectOption("6");
	await expect(page.locator("#editor-panel-setup li[data-seat]")).toHaveCount(
		6,
	);
	await namePlayers(page);
}
