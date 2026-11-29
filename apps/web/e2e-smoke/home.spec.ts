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
	// Equity comes back from the Web Worker, which the build bundles apart.
	await expect(
		page.locator('tr[data-seat="8"] [data-col="equity"]'),
	).toHaveText(/^\d+(\.\d)?%$/);
});
