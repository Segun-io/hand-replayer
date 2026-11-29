import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const hand = readFileSync(
	new URL("../../../docs/research/samples/pokerstars_mtt.txt", import.meta.url),
	"utf8",
);

test("production replays a pasted hand, with equity from the worker", async ({
	page,
}) => {
	await page.goto("/");
	await expect(
		page.getByRole("heading", { name: "Paste a hand. Watch it back." }),
	).toBeVisible();
	const box = page.getByLabel("Hand history");
	await expect(box).toHaveAttribute("data-ready", "true");
	await box.fill(hand);
	await page.getByRole("button", { name: "Replay hand" }).click();

	// The table draws, which needs the bundled font.
	await expect(page.locator('canvas[data-ready="true"]')).toBeVisible();
	await page.keyboard.press("ArrowRight");
	await expect(page.locator('[data-stat="pot"]')).toHaveText("1,290");
	// A replay opens with cards hidden until they were shown, so the hero in
	// seat 8 has nothing to compare with yet and no player has an equity.
	const equity = page.locator('tr[data-seat="8"] [data-col="equity"]');
	await expect(equity).toHaveText("–");
	await expect(
		page.locator('[data-col="equity"]').filter({ hasText: "%" }),
	).toHaveCount(0);
	// With every known hand shown, equity comes back from the Web Worker,
	// which the build bundles apart.
	await page.getByRole("switch", { name: "Show all cards" }).click();
	await expect(equity).toHaveText(/^\d+(\.\d)?%$/);
});
