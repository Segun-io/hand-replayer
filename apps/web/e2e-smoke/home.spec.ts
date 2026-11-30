import { readFileSync } from "node:fs";
import { themes } from "@hand-replayer/table";
import { expect, test } from "@playwright/test";

test.use({ colorScheme: "light" });

const css = (hex: string) =>
	`rgb(${[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

async function blockScriptFiles(page: import("@playwright/test").Page) {
	await page.route("**/*", (route) =>
		route.request().resourceType() === "script"
			? route.abort()
			: route.continue(),
	);
}

async function recordFirstBackground(
	page: import("@playwright/test").Page,
	stored?: string,
) {
	await page.addInitScript(
		({ key, value }) => {
			localStorage.removeItem(key);
			if (value) localStorage.setItem(key, value);
			const seen: string[] = [];
			Object.assign(window, { __backgrounds: seen });
			const frame = () => {
				if (document.body) {
					const colour = getComputedStyle(document.body).backgroundColor;
					if (seen.at(-1) !== colour) seen.push(colour);
				}
				requestAnimationFrame(frame);
			};
			requestAnimationFrame(frame);
		},
		{ key: "hand-replayer.theme", value: stored },
	);
}

const hand = readFileSync(
	new URL("../../../docs/research/samples/pokerstars_mtt.txt", import.meta.url),
	"utf8",
);

test("the production document starts dark with no choice even when the system is light", async ({
	page,
}) => {
	await recordFirstBackground(page);
	await blockScriptFiles(page);
	await page.goto("/");
	await expect(page.locator("body")).toHaveCSS(
		"background-color",
		css(themes.dark.bg),
	);
	await expect
		.poll(() =>
			page.evaluate(
				() => (window as Window & { __backgrounds: string[] }).__backgrounds,
			),
		)
		.toEqual([css(themes.dark.bg)]);
});

test("the production document's first frame is light when light is stored", async ({
	page,
}) => {
	await recordFirstBackground(page, "light");
	await blockScriptFiles(page);
	await page.goto("/");
	await expect(page.locator("body")).toHaveCSS(
		"background-color",
		css(themes.light.bg),
	);
	await expect
		.poll(() =>
			page.evaluate(
				() => (window as Window & { __backgrounds: string[] }).__backgrounds,
			),
		)
		.toEqual([css(themes.light.bg)]);
});

test("production opens on the two ways to start, and replays a pasted hand with equity from the worker", async ({
	page,
}) => {
	// The start screen: both ways are offered, and "replay" opens the paste
	// view. The choices are links, so they work before the script is alive.
	await page.goto("/");
	await expect(
		page.getByRole("heading", { level: 1, name: "Start a hand" }),
	).toBeAttached();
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
	await expect(page.locator('canvas[data-ready="true"]')).toHaveAccessibleName(
		/ Pot 1,290\./,
	);
	// A replay opens with cards hidden until they were shown, so the hero in
	// seat 8 has nothing to compare with yet and no player has an equity.
	const equity = page.locator('tr[data-seat="8"] [data-col="equity"]');
	await expect(equity).toHaveText("–");
	await expect(
		page.locator('[data-col="equity"]').filter({ hasText: "%" }),
	).toHaveCount(0);
	// With every known hand shown, equity comes back from the Web Worker,
	// which the build bundles apart.
	await page
		.getByRole("group", { name: "Cards and stats" })
		.getByRole("button", { name: "Show all cards" })
		.click();
	await expect(equity).toHaveText(/^\d+(\.\d)?%$/);
});
