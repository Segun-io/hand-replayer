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

// While Play holds the bar on the player who just acted (issue #166), the
// canvas's label, the callout's figures in it and the players table name
// that player too, and after the hand-off the next player. Under reduced
// motion the bar stays on the player who acted for the whole step, so the
// test can read the page while Play stands on the raise.
test.describe("with reduced motion, while Play holds the bar on the player who acted", () => {
	test.use({ contextOptions: { reducedMotion: "reduce" } });

	test("the label and the players table name whom the bar is on, before and after the hand-off", async ({
		page,
	}) => {
		const held = sceneAt(timeline, raise.settled, {
			speed: 0.5,
			reduced: true,
		});
		const actor = held.seats.find((s) => s.toAct);
		const actorFigures = turnAt(turnStats(timeline), held);
		if (!actor || !actorFigures || actor.seat === toAct.seat)
			throw new Error("The bar doesn't wait on the raise");
		const toCall = (f: typeof figures) =>
			turnCells(f, mtt, "chips")
				.flat()
				.find((c) => c.id === "to-call")?.value;
		const players = page
			.getByRole("complementary")
			.getByRole("region", { name: "Players" });
		const marked = () =>
			expect.poll(() =>
				players
					.locator("tr[data-seat]")
					.filter({ hasText: "to act" })
					.evaluateAll((rows) => rows.map((r) => r.getAttribute("data-seat"))),
			);

		const box = await openPaste(page);
		await box.fill(text);
		await page.getByRole("button", { name: "Replay hand" }).click();
		await statsButton(page).click();
		await page
			.getByRole("slider", { name: "Step" })
			.fill(String(raise.step - 1));
		await expect(table(page)).toHaveAttribute(
			"data-step",
			String(raise.step - 1),
		);
		// At half speed the raise stands for over 3 s.
		await page.getByLabel("Speed").selectOption("0.5");
		await page.getByRole("button", { name: "Play", exact: true }).click();
		await expect(table(page)).toHaveAttribute("data-step", String(raise.step));
		await page.getByRole("button", { name: "Pause" }).click();
		await expect(table(page)).toHaveAttribute("data-step", String(raise.step));
		await expect(table(page)).toHaveAttribute(
			"data-turn-seat",
			String(actor.seat),
		);
		await expect(table(page)).toHaveAccessibleName(
			new RegExp(
				` To act: ${actor.name}, ${actor.position.replace("+", "\\+")}\\. Effective [\\d,]+, SPR [\\d.]+, to call ${toCall(actorFigures)}, `,
			),
		);
		await marked().toEqual([String(actor.seat)]);

		// Put on the raise settled, the bar has moved on, and so have the
		// label and the table.
		await page.getByRole("button", { name: "Step back" }).click();
		await page.getByRole("button", { name: "Step forward" }).click();
		await expect(table(page)).toHaveAttribute("data-step", String(raise.step));
		await expect(table(page)).toHaveAttribute(
			"data-turn-seat",
			String(toAct.seat),
		);
		await expect(table(page)).toHaveAccessibleName(
			new RegExp(
				` To act: ${toAct.name}, UTG\\+1\\. Effective [\\d,]+, SPR [\\d.]+, to call ${toCall(figures)}, `,
			),
		);
		await marked().toEqual([String(toAct.seat)]);
	});
});

// One layout whether Stats is on or off (issue #161): the table keeps the
// callout's room beside every seat for the whole hand either way, so
// turning Stats on draws the callout and moves nothing else. The test
// records the outline of the rail and the felt (the first two paths of a
// picture, drawn with `arcTo`) and every text with where it is drawn.
test("at 1280px with nine seats, turning Stats on or off leaves the felt and everything on it where they were", async ({
	page,
}) => {
	expect(mtt.seats).toHaveLength(9);
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.addInitScript(() => {
		type Picture = { arcs: number[][]; texts: string[] };
		const store = window as unknown as { picture: Picture };
		store.picture = { arcs: [], texts: [] };
		const proto = CanvasRenderingContext2D.prototype;
		const { fillRect, fillText, arcTo } = proto;
		proto.fillRect = function (this: CanvasRenderingContext2D, x, y, w, h) {
			if (x === 0 && y === 0 && w >= this.canvas.clientWidth - 1)
				store.picture = { arcs: [], texts: [] };
			return fillRect.call(this, x, y, w, h);
		};
		proto.arcTo = function (this: CanvasRenderingContext2D, ...args) {
			if (store.picture.arcs.length < 8)
				store.picture.arcs.push(args.map((n) => Math.round(n * 100) / 100));
			return arcTo.apply(this, args);
		};
		proto.fillText = function (
			this: CanvasRenderingContext2D,
			text: string,
			x: number,
			y: number,
			maxWidth?: number,
		) {
			store.picture.texts.push(
				`${text} @ ${x.toFixed(2)}, ${y.toFixed(2)} ${this.font}`,
			);
			return maxWidth === undefined
				? fillText.call(this, text, x, y)
				: fillText.call(this, text, x, y, maxWidth);
		};
	});
	const picture = () =>
		page.evaluate(
			() =>
				(
					window as unknown as {
						picture: { arcs: number[][]; texts: string[] };
					}
				).picture,
		);
	const box = await openPaste(page);
	await box.fill(text);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await page.getByRole("slider", { name: "Step" }).fill(String(raise.step));
	await expect(table(page)).toHaveAttribute("data-step", String(raise.step));
	await expect(table(page)).toHaveAttribute("data-settled", "true");
	await expect(statsButton(page)).toHaveAttribute("aria-pressed", "false");
	await expect.poll(async () => (await picture()).arcs.length).toBe(8);
	const off = await picture();
	expect(off.texts.filter((t) => LABELS.includes(t.split(" @ ")[0]))).toEqual(
		[],
	);

	await statsButton(page).click();
	await expect(table(page)).toHaveAttribute(
		"data-turn-seat",
		String(toAct.seat),
	);
	/** The picture's texts without the callout's, which are one run. */
	const withoutCallout = (texts: string[]) => {
		const words = texts.map((t) => t.split(" @ ")[0]);
		const at = words.findIndex((_, i) =>
			callout.every((c, k) => words[i + k] === c),
		);
		return at < 0
			? null
			: [...texts.slice(0, at), ...texts.slice(at + callout.length)];
	};
	await expect
		.poll(async () => withoutCallout((await picture()).texts))
		.toEqual(off.texts);
	expect((await picture()).arcs).toEqual(off.arcs);
	// The felt is as wide as most of the canvas, not a stand-in shape.
	const canvas = await table(page).boundingBox();
	if (!canvas) throw new Error("The table is not on the page");
	expect(off.arcs[0][2] - off.arcs[2][0]).toBeGreaterThan(canvas.width * 0.6);

	// And off again: the same picture as before it was on.
	await statsButton(page).click();
	await expect(table(page)).not.toHaveAttribute("data-turn-seat");
	await expect.poll(async () => (await picture()).texts).toEqual(off.texts);
	expect((await picture()).arcs).toEqual(off.arcs);
});
