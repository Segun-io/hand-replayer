import { readFileSync } from "node:fs";
import { type HandRecord, parsePokerStars } from "@hand-replayer/engine";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { openPaste } from "./paste";
import { TEST_TOKEN } from "./person-check";
import { BACKEND } from "./servers";

// Export text and Export video are in the replay's top bar (issue #146;
// docs/design/replayer.md, "Top bar"): labelled from 768px, and below that
// in "More actions", with New hand and Delete.

const mttText = readFileSync(
	new URL("../../../docs/research/samples/pokerstars_mtt.txt", import.meta.url),
	"utf8",
);
const mtt: HandRecord = parsePokerStars(mttText).hands[0];

const table = (page: Page) => page.locator('canvas[data-ready="true"]');
const bar = (page: Page) => page.locator("header");

async function replayHand(page: Page) {
	const box = await openPaste(page);
	await box.fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
}

/** Saves the hand straight to the backend; one save. */
async function saveDirectly() {
	const response = await fetch(`${BACKEND}/api/action`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			path: "hands:create",
			args: { record: mtt, turnstileToken: TEST_TOKEN },
			format: "json",
		}),
	});
	const body = (await response.json()) as {
		status: string;
		value?: { publicId: string; editToken: string };
	};
	expect(body.status).toBe("success");
	if (!body.value) throw new Error("hands:create gave no hand");
	return body.value;
}

/** Makes this context the browser that saved the hand, so it may edit it. */
const holdEditToken = (
	context: BrowserContext,
	hand: { publicId: string; editToken: string },
) =>
	context.addInitScript(
		([publicId, editToken]) =>
			localStorage.setItem(
				"hand-replayer.editTokens",
				JSON.stringify({ [publicId]: editToken }),
			),
		[hand.publicId, hand.editToken],
	);

/**
 * What the bar shows, left to right, by accessible name: each visible link
 * and button with its box, and whether it has an icon and words.
 */
const barParts = (page: Page) =>
	bar(page).evaluate((header) =>
		[...header.querySelectorAll("a, button")]
			.map((part) => {
				const box = part.getBoundingClientRect();
				const words = [...part.childNodes]
					.filter((node) => node.nodeType === Node.TEXT_NODE)
					.map((node) => node.textContent ?? "")
					.join("")
					.trim();
				return {
					name: part.hasAttribute("data-theme-control")
						? "the theme control"
						: (
								part.getAttribute("aria-label") ??
								part.textContent ??
								""
							).trim(),
					words,
					icon: part.querySelector(":scope > svg") !== null,
					left: box.left,
					right: box.right,
					top: box.top,
					bottom: box.bottom,
					width: box.width,
				};
			})
			.filter((part) => part.width > 0),
	);

/** The bar's parts sit side by side inside the page, none over another. */
async function nothingOverlaps(page: Page, width: number) {
	const parts = await barParts(page);
	for (const part of parts) {
		expect(part.left, part.name).toBeGreaterThanOrEqual(0);
		expect(part.right, part.name).toBeLessThanOrEqual(width);
		expect(part.top, part.name).toBeGreaterThanOrEqual(0);
		expect(part.bottom - part.top, part.name).toBeGreaterThanOrEqual(44);
	}
	for (const [i, part] of parts.entries())
		if (i > 0)
			expect(
				part.left,
				`${part.name} after ${parts[i - 1].name}`,
			).toBeGreaterThanOrEqual(parts[i - 1].right - 0.5);
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(width);
	return parts.map((part) => part.name);
}

test.describe("at 1280px", () => {
	test.use({ viewport: { width: 1280, height: 720 } });

	test("the top bar has Export text and Export video, with icons and words, before the page's own buttons, and the row under the table has none", async ({
		page,
	}) => {
		await replayHand(page);
		const parts = await barParts(page);
		expect(parts.map((part) => part.name)).toEqual([
			"Hand Replayer",
			"Export text",
			"Export video",
			"New hand",
			"Save & share",
			"the theme control",
		]);
		for (const name of ["Export text", "Export video"]) {
			const part = parts.find((p) => p.name === name);
			expect(part, name).toMatchObject({ words: name, icon: true });
		}
		await expect(
			page.getByRole("button", { name: "More actions" }),
		).toBeHidden();
		// The row under the table keeps only its switches.
		const main = page.getByRole("main");
		await expect(main.getByRole("button", { name: /^Export/ })).toHaveCount(0);
		const switches = main.getByRole("switch");
		await expect(switches).toHaveCount(3);
		for (const [i, name] of ["BB", "Hide names", "Sound"].entries())
			await expect(switches.nth(i)).toHaveAccessibleName(name);

		// Each opens its dialog, and the focus comes back to it.
		const text = bar(page).getByRole("button", { name: "Export text" });
		await text.click();
		await expect(
			page.getByRole("dialog", { name: "Export hand history" }),
		).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog")).toHaveCount(0);
		await expect(text).toBeFocused();
		const video = bar(page).getByRole("button", { name: "Export video" });
		await video.click();
		await expect(
			page.getByRole("dialog", { name: "Export video" }),
		).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog")).toHaveCount(0);
		await expect(video).toBeFocused();
	});
});

test.describe("at 360px", () => {
	test.use({ viewport: { width: 360, height: 740 } });

	test("the replay's keys don't act while the focus is in More actions, and do again once it is closed", async ({
		page,
	}) => {
		await replayHand(page);
		const more = page.getByRole("button", { name: "More actions" });
		const menu = page.getByRole("menu");
		const bb = page.getByRole("switch", { name: "BB" });
		await expect(bb).not.toBeChecked();

		// Opened by keyboard, on its first item.
		await more.focus();
		await page.keyboard.press("Enter");
		await expect(
			menu.getByRole("menuitem", { name: "Export text" }),
		).toBeFocused();
		for (const key of ["ArrowRight", "ArrowLeft", "ArrowRight", "b"])
			await page.keyboard.press(key);
		await expect(menu).toBeVisible();
		await expect(table(page)).toHaveAttribute("data-step", "0");
		await expect(bb).not.toBeChecked();
		await page.keyboard.press("Escape");
		await expect(menu).toHaveCount(0);

		// Opened by the pointer, once the focus is in the menu.
		await more.click();
		await expect(menu).toBeVisible();
		await expect
			.poll(() =>
				page.evaluate(
					() => document.activeElement?.closest('[role="menu"]') != null,
				),
			)
			.toBe(true);
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("b");
		await expect(table(page)).toHaveAttribute("data-step", "0");
		await expect(bb).not.toBeChecked();
		await page.keyboard.press("Escape");
		await expect(menu).toHaveCount(0);
		await expect(more).toBeFocused();

		// Outside the menu, on its button, the keys drive the replay as before.
		await page.keyboard.press("ArrowRight");
		await expect(table(page)).toHaveAttribute("data-step", "1");
		await page.keyboard.press("b");
		await expect(bb).toBeChecked();
	});

	test("More actions open when the page grows past 768px closes, with the focus on Export text in the bar", async ({
		page,
	}) => {
		await replayHand(page);
		const more = page.getByRole("button", { name: "More actions" });
		const menu = page.getByRole("menu");
		await more.focus();
		await page.keyboard.press("Enter");
		await expect(
			menu.getByRole("menuitem", { name: "Export text" }),
		).toBeFocused();

		await page.setViewportSize({ width: 1280, height: 720 });
		await expect(more).toBeHidden();
		await expect(menu).toHaveCount(0);
		const text = bar(page).getByRole("button", { name: "Export text" });
		await expect(text).toBeFocused();

		// And back below 768px the menu stays shut until it is asked for.
		await page.setViewportSize({ width: 360, height: 740 });
		await expect(more).toBeVisible();
		await expect(menu).toHaveCount(0);
		await more.click();
		await expect(menu.getByRole("menuitem")).toHaveText([
			"Export text",
			"Export video",
			"New hand",
		]);
	});

	test("with a larger browser font, More actions follows the bar's own breakpoint: it opens at 800px and closes when the bar shows the exports", async ({
		page,
	}) => {
		// A default font size of 20px puts Tailwind's `md` (48rem) at 960px.
		const cdp = await page.context().newCDPSession(page);
		await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20 } });
		await page.setViewportSize({ width: 800, height: 740 });
		await replayHand(page);
		const more = page.getByRole("button", { name: "More actions" });
		const menu = page.getByRole("menu");
		await expect(more).toBeVisible();
		await more.focus();
		await page.keyboard.press("Enter");
		await expect(
			menu.getByRole("menuitem", { name: "Export text" }),
		).toBeFocused();

		await page.setViewportSize({ width: 1000, height: 740 });
		await expect(more).toBeHidden();
		await expect(menu).toHaveCount(0);
		await expect(
			bar(page).getByRole("button", { name: "Export text" }),
		).toBeFocused();
	});

	test("the exports are in More actions, reached by keyboard with their names, and nothing in the bar overflows or overlaps", async ({
		context,
		page,
	}) => {
		const hand = await saveDirectly();
		await holdEditToken(context, hand);

		await replayHand(page);
		expect(await nothingOverlaps(page, 360)).toEqual([
			"Hand Replayer",
			"Save & share",
			"More actions",
			"the theme control",
		]);
		await expect(
			page.getByRole("main").getByRole("button", { name: /^Export/ }),
		).toHaveCount(0);

		// From the wordmark, Tab reaches More actions; Enter opens it on its
		// first item, the arrows move, and Enter opens that item's dialog.
		const more = page.getByRole("button", { name: "More actions" });
		await bar(page).getByRole("link", { name: "Hand Replayer" }).focus();
		await page.keyboard.press("Tab");
		await page.keyboard.press("Tab");
		await expect(more).toBeFocused();
		await page.keyboard.press("Enter");
		const menu = page.getByRole("menu");
		await expect(menu.getByRole("menuitem")).toHaveText([
			"Export text",
			"Export video",
			"New hand",
		]);
		await expect(
			menu.getByRole("menuitem", { name: "Export text" }),
		).toBeFocused();
		await nothingOverlaps(page, 360);
		const box = await menu.boundingBox();
		expect(box && box.x >= 0 && box.x + box.width <= 360).toBe(true);
		await page.keyboard.press("Enter");
		await expect(
			page.getByRole("dialog", { name: "Export hand history" }),
		).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog")).toHaveCount(0);
		await expect(more).toBeFocused();

		// The menu opens on its first item again; only then does ↓ move on.
		await page.keyboard.press("Enter");
		await expect(
			menu.getByRole("menuitem", { name: "Export text" }),
		).toBeFocused();
		await page.keyboard.press("ArrowDown");
		await expect(
			menu.getByRole("menuitem", { name: "Export video" }),
		).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(
			page.getByRole("dialog", { name: "Export video" }),
		).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog")).toHaveCount(0);
		await expect(more).toBeFocused();

		// Escape closes the menu with the focus back on its button.
		await page.keyboard.press("Enter");
		await expect(menu).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(menu).toBeHidden();
		await expect(more).toBeFocused();

		// Tab closes the menu and goes on to the next control, the theme
		// control; Shift+Tab closes it back onto its button; a press outside
		// closes it.
		await page.keyboard.press("Enter");
		await expect(
			menu.getByRole("menuitem", { name: "Export text" }),
		).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(menu).toHaveCount(0);
		await expect(bar(page).locator("[data-theme-control]")).toBeFocused();
		await more.focus();
		await page.keyboard.press("Enter");
		await expect(
			menu.getByRole("menuitem", { name: "Export text" }),
		).toBeFocused();
		await page.keyboard.press("Shift+Tab");
		await expect(menu).toHaveCount(0);
		await expect(more).toBeFocused();
		await more.click();
		await expect(menu).toBeVisible();
		await page.mouse.click(180, 400);
		await expect(menu).toHaveCount(0);
		await expect(table(page)).toHaveAttribute("data-step", "0");

		// New hand from the menu is the paste view.
		await more.click();
		await menu.getByRole("menuitem", { name: "New hand" }).click();
		await expect(
			page.getByLabel("Hand history", { exact: true }),
		).toBeVisible();

		// The fullest bar: the browser that saved the hand. Delete is in the
		// menu, and asks first.
		await page.goto(`/h/${hand.publicId}`);
		await expect(table(page)).toHaveAttribute("data-step", "0");
		expect(await nothingOverlaps(page, 360)).toEqual([
			"Hand Replayer",
			"Edit",
			"Share",
			"More actions",
			"the theme control",
		]);
		await more.click();
		await expect(menu.getByRole("menuitem")).toHaveText([
			"Export text",
			"Export video",
			"Delete",
		]);
		await menu.getByRole("menuitem", { name: "Delete" }).click();
		const ask = page.getByRole("dialog", { name: "Delete this hand?" });
		await expect(ask).toBeVisible();
		await ask.getByRole("button", { name: "Cancel" }).click();
		await expect(ask).toHaveCount(0);
		await expect(more).toBeFocused();
		await more.click();
		await menu.getByRole("menuitem", { name: "Export video" }).click();
		await expect(
			page.getByRole("dialog", { name: "Export video" }),
		).toBeVisible();
		await page.keyboard.press("Escape");

		// The embed has no top bar, and so no exports and no menu.
		await page.goto(`/embed/${hand.publicId}`);
		await expect(table(page)).toHaveAttribute("data-step", "0");
		await expect(page.locator("header")).toHaveCount(0);
		await expect(page.getByRole("button", { name: /^Export/ })).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: "More actions" }),
		).toHaveCount(0);
	});
});
