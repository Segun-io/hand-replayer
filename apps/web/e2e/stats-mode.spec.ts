import { readFileSync } from "node:fs";
import { parsePokerStars } from "@hand-replayer/engine";
import {
	buildTimeline,
	sceneAt,
	turnAt,
	turnCells,
	turnStats,
} from "@hand-replayer/table";
import { expect, type Page, test } from "@playwright/test";
import { openPaste } from "./paste";

// Stats mode (issue #145): "Show all cards" and "Stats" are toggle buttons
// on the board, independent of each other (issue #156), and with Stats on the table draws the to-act figures beside
// the seat to act (#144's callout). The test saves nothing.

const text = readFileSync(
	new URL("../../../docs/research/samples/pokerstars_mtt.txt", import.meta.url),
	"utf8",
);
const [mtt] = parsePokerStars(text).hands;
const timeline = buildTimeline(mtt, { showCards: "known" });
/** The first raise, which the next player faces. */
const raise = timeline.frames.find((f) => f.kind === "action");
if (!raise) throw new Error("The hand has no action");
const settled = sceneAt(timeline, raise.settled);
const toAct = settled.seats.find((s) => s.toAct);
const figures = turnAt(turnStats(timeline), settled);
if (!toAct || !figures) throw new Error("Nobody is to act after the raise");
/** The callout's texts, label over value, as the table draws them. */
const callout = turnCells(figures, mtt, "chips")
	.flat()
	.flatMap((c) => [c.label, c.value]);
/** The callout's labels: none of them is drawn anywhere else on the table. */
const LABELS = ["EFFECTIVE", "SPR", "TO CALL", "POT ODDS", "BET SIZE"];

const table = (page: Page) => page.locator('canvas[data-ready="true"]');
const board = (page: Page) =>
	page.getByRole("group", { name: "Cards and stats" });
const showAll = (page: Page) =>
	board(page).getByRole("button", { name: "Show all cards" });
const statsButton = (page: Page) =>
	board(page).getByRole("button", { name: "Stats" });
const faceUp = (page: Page) =>
	expect.poll(async () =>
		((await table(page).getAttribute("data-face-up")) ?? "")
			.split(" ")
			.filter(Boolean)
			.map(Number),
	);

/**
 * Keeps the texts of the table's last picture, with the step the canvas was
 * on. A picture starts when the whole canvas is painted over, the first
 * thing the table's `render` does.
 */
async function recordTableTexts(page: Page) {
	await page.addInitScript(() => {
		const store = window as unknown as {
			tableTexts: { step?: string; texts: string[] };
		};
		store.tableTexts = { texts: [] };
		const proto = CanvasRenderingContext2D.prototype;
		const { fillRect, fillText } = proto;
		proto.fillRect = function (this: CanvasRenderingContext2D, x, y, w, h) {
			if (x === 0 && y === 0 && w >= this.canvas.clientWidth - 1)
				store.tableTexts = { step: this.canvas.dataset.step, texts: [] };
			return fillRect.call(this, x, y, w, h);
		};
		proto.fillText = function (
			this: CanvasRenderingContext2D,
			text: string,
			x: number,
			y: number,
			maxWidth?: number,
		) {
			store.tableTexts.texts.push(String(text));
			return maxWidth === undefined
				? fillText.call(this, text, x, y)
				: fillText.call(this, text, x, y, maxWidth);
		};
	});
}

/** The texts of the table's last picture. */
const drawn = (page: Page) =>
	page.evaluate(
		() =>
			(window as unknown as { tableTexts: { texts: string[] } }).tableTexts
				.texts,
	);
/** Whether `texts` holds `run` one after another. */
const holds = (texts: string[], run: string[]) =>
	texts.some((_, i) => run.every((t, k) => texts[i + k] === t));
const calloutDrawn = (page: Page) =>
	expect.poll(async () => holds(await drawn(page), callout));
const noCallout = (page: Page) =>
	expect.poll(async () =>
		(await drawn(page)).filter((t) => LABELS.includes(t)),
	);

for (const [name, viewport] of [
	["360px", { width: 360, height: 740 }],
	["1440px", { width: 1440, height: 900 }],
] as const) {
	test(`at ${name}, Show all cards and Stats are buttons on the board, and Stats draws the to-act figures beside the seat to act`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		await recordTableTexts(page);
		const box = await openPaste(page);
		await box.fill(text);
		await page.getByRole("button", { name: "Replay hand" }).click();
		await page.getByRole("slider", { name: "Step" }).fill(String(raise.step));
		await expect(table(page)).toHaveAttribute("data-step", String(raise.step));
		await expect(table(page)).toHaveAttribute("data-settled", "true");

		// The board has Show all cards and Stats, both off; the row of
		// switches has no Show all cards.
		await expect(showAll(page)).toHaveAttribute("aria-pressed", "false");
		await expect(statsButton(page)).toHaveAttribute("aria-pressed", "false");
		await expect(
			page.getByRole("switch", { name: "Show all cards" }),
		).toHaveCount(0);
		await expect(table(page)).not.toHaveAttribute("data-turn-seat");
		await noCallout(page).toEqual([]);
		await faceUp(page).toEqual([8]);
		await expect(table(page)).toHaveAccessibleName(
			new RegExp(` To act: ${toAct.name}, UTG\\+1\\.$`),
		);

		// The right column has no Stats box: the players and the log.
		const column = page.getByRole("complementary");
		await expect(column.locator("[data-stat]")).toHaveCount(0);
		await expect(column.getByRole("region", { name: "Stats" })).toHaveCount(0);
		await expect(column.getByRole("region", { name: "Players" })).toBeVisible();
		await expect(
			column.getByRole("region", { name: "Action log" }),
		).toBeVisible();

		// Stats with the cards hidden (issue #156): the callout beside the
		// seat to act and its figures in the description, while the villain's
		// cards stay face down and Show all cards stays off.
		await statsButton(page).click();
		await expect(statsButton(page)).toHaveAttribute("aria-pressed", "true");
		await expect(showAll(page)).toHaveAttribute("aria-pressed", "false");
		await expect(table(page)).toHaveAttribute(
			"data-turn-seat",
			String(toAct.seat),
		);
		await calloutDrawn(page).toBe(true);
		await expect(table(page)).toHaveAccessibleName(/ Effective [\d,]+, /);
		await expect(table(page)).toHaveAccessibleName(/, to call 1,100, /);
		await faceUp(page).toEqual([8]);

		// Show all cards on and off: the cards turn up and down, and Stats
		// stays on, its callout drawn.
		await showAll(page).click();
		await expect(showAll(page)).toHaveAttribute("aria-pressed", "true");
		await faceUp(page).toEqual([5, 8]);
		await expect(statsButton(page)).toHaveAttribute("aria-pressed", "true");
		await calloutDrawn(page).toBe(true);
		await showAll(page).click();
		await expect(showAll(page)).toHaveAttribute("aria-pressed", "false");
		await faceUp(page).toEqual([8]);
		await expect(statsButton(page)).toHaveAttribute("aria-pressed", "true");
		await expect(table(page)).toHaveAttribute(
			"data-turn-seat",
			String(toAct.seat),
		);
		await calloutDrawn(page).toBe(true);

		// The other way round: Stats off and on leaves the cards as they are.
		await showAll(page).click();
		await faceUp(page).toEqual([5, 8]);
		await statsButton(page).click();
		await expect(statsButton(page)).toHaveAttribute("aria-pressed", "false");
		await expect(table(page)).not.toHaveAttribute("data-turn-seat");
		await noCallout(page).toEqual([]);
		await expect(showAll(page)).toHaveAttribute("aria-pressed", "true");
		await faceUp(page).toEqual([5, 8]);
		await expect(table(page)).toHaveAccessibleName(
			new RegExp(` To act: ${toAct.name}, UTG\\+1\\.$`),
		);
		await statsButton(page).click();
		await expect(statsButton(page)).toHaveAttribute("aria-pressed", "true");
		await expect(showAll(page)).toHaveAttribute("aria-pressed", "true");
		await calloutDrawn(page).toBe(true);
		// Both off again.
		await statsButton(page).click();
		await showAll(page).click();
		await faceUp(page).toEqual([8]);
		await noCallout(page).toEqual([]);

		// By keyboard: Show all cards, then Stats, each pressed with Space.
		// Both are 44px targets inside the page.
		await showAll(page).focus();
		await page.keyboard.press("Space");
		await expect(showAll(page)).toHaveAttribute("aria-pressed", "true");
		await expect(showAll(page)).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(statsButton(page)).toBeFocused();
		await page.keyboard.press("Space");
		await expect(statsButton(page)).toHaveAttribute("aria-pressed", "true");
		await expect(table(page)).toHaveAttribute("data-step", String(raise.step));
		for (const button of [showAll(page), statsButton(page)]) {
			const at = await button.boundingBox();
			if (!at) throw new Error("The button is not on the page");
			expect(at.height).toBeGreaterThanOrEqual(44);
			expect(at.x).toBeGreaterThanOrEqual(0);
			expect(at.x + at.width).toBeLessThanOrEqual(viewport.width);
		}
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(viewport.width);
	});
}
