import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const hand = readFileSync(
	new URL("../../../docs/research/samples/pokerstars_mtt.txt", import.meta.url),
	"utf8",
);

test("production opens on the two ways to start, and replays a pasted hand with equity from the worker", async ({
	page,
}) => {
	// The start screen: both ways are offered, and "replay" opens the paste
	// view. The choices are links, so they work before the script is alive.
	await page.goto("/");
	await expect(
		page.getByRole("heading", { name: "Two ways to start" }),
	).toBeVisible();
	await expect(
		page.getByRole("link", { name: "Build a hand" }),
	).toHaveAttribute("href", "/new");
	await page.getByRole("link", { name: "Replay a hand history" }).click();
	await expect(
		page.getByRole("heading", { name: "Paste a hand. Watch it back." }),
	).toBeVisible();
	// By its whole label: the link just pressed is named "Replay a hand history".
	const box = page.getByLabel("Hand history", { exact: true });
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
