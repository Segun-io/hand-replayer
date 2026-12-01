import { exportPokerStars, type HandRecord } from "@hand-replayer/engine";
import { buildTimeline } from "@hand-replayer/table";
import { foldShows } from "@hand-replayer/table/fixtures";
import { expect, type Page, test } from "@playwright/test";
import { openPaste } from "./paste";

// The marks on the step scrubber (issue #159): a tick where each street the
// hand reaches begins, and a smaller one on each bet, raise and all-in, each
// where the thumb's centre is at its step. Their look is in
// docs/design/replayer.md under "Scrubber marks".

/**
 * A four-handed cash hand to the river, built in code: limped before the
 * flop, a bet on the flop, a bet and a raise on the turn, checked on the
 * river. Its only marks are the flop bet, the turn bet and the turn raise.
 */
const hand: HandRecord = {
	...foldShows,
	actions: [
		...foldShows.actions.slice(0, 3),
		{ seat: 1, street: "preflop", type: "call", amount: 100 },
		{ seat: 2, street: "preflop", type: "call", amount: 50 },
		{ seat: 3, street: "preflop", type: "check" },
		{ seat: 2, street: "flop", type: "check" },
		{ seat: 3, street: "flop", type: "bet", amount: 200 },
		{ seat: 1, street: "flop", type: "call", amount: 200 },
		{ seat: 2, street: "flop", type: "fold" },
		{ seat: 3, street: "turn", type: "bet", amount: 500 },
		{ seat: 1, street: "turn", type: "raise", amount: 1500 },
		{ seat: 3, street: "turn", type: "call", amount: 1000 },
		{ seat: 3, street: "river", type: "check" },
		{ seat: 1, street: "river", type: "check" },
	],
	showdown: [
		{ seat: 1, type: "show", cards: ["9h", "9c"] },
		{ seat: 3, type: "muck" },
	],
	rake: 100,
};
/** The same hand folded to the raiser before the flop: no street to mark. */
const preflop: HandRecord = {
	...foldShows,
	actions: [
		...foldShows.actions.slice(0, 4),
		{ seat: 2, street: "preflop", type: "fold" },
		{ seat: 3, street: "preflop", type: "fold" },
	],
	board: {},
	showdown: [],
	rake: 0,
};

/** The step of the `index`th action of the record. */
const stepOfAction = (record: HandRecord, index: number) => {
	const frame = buildTimeline(record).frames.find((f) =>
		f.actions.includes(index),
	);
	if (!frame) throw new Error(`No step shows action ${index}`);
	return frame.step;
};
const stepOfStreet = (record: HandRecord, kind: string, street?: string) => {
	const frame = buildTimeline(record).frames.find(
		(f) => f.kind === kind && (!street || f.street === street),
	);
	if (!frame) throw new Error(`No ${kind} step`);
	return frame.step;
};

const slider = (page: Page) => page.getByRole("slider", { name: "Step" });
const table = (page: Page) => page.locator('canvas[data-ready="true"]');

async function replayHand(page: Page, record: HandRecord) {
	const box = await openPaste(page);
	await box.fill(exportPokerStars(record));
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
}

/** The marks on the scrubber, in order: kind, street and step. */
const marks = (page: Page) =>
	page
		.locator(".scrub-mark")
		.evaluateAll((spans) =>
			spans.map((span) => [
				(span as HTMLElement).dataset.kind,
				(span as HTMLElement).dataset.street ?? null,
				Number((span as HTMLElement).dataset.step),
			]),
		);

/**
 * How far each mark's centre is from where the thumb's centre is at its
 * step, in CSS pixels. The thumb is 20px wide and stays inside the input,
 * so its centre runs from 10px in at the first step to 10px in from the
 * right at the last, in every browser.
 */
const offsets = (page: Page) =>
	page.locator(".scrub").evaluate((scrub) => {
		const input = scrub.querySelector("input") as HTMLInputElement;
		const box = input.getBoundingClientRect();
		const last = Number(input.max);
		return [...scrub.querySelectorAll<HTMLElement>(".scrub-mark")].map(
			(mark) => {
				const at = Number(mark.dataset.step) / last;
				const thumb = box.left + 10 + (box.width - 20) * at;
				const own = mark.getBoundingClientRect();
				return Math.abs(own.left + own.width / 2 - thumb);
			},
		);
	});

test("marks the streets, the bets and the raise where the thumb is at their steps", async ({
	page,
}, info) => {
	await replayHand(page, hand);
	const expected = [
		["street", "flop", stepOfStreet(hand, "street", "flop")],
		["action", null, stepOfAction(hand, 7)],
		["street", "turn", stepOfStreet(hand, "street", "turn")],
		["action", null, stepOfAction(hand, 10)],
		["action", null, stepOfAction(hand, 11)],
		["street", "river", stepOfStreet(hand, "street", "river")],
		["street", "showdown", stepOfStreet(hand, "showdown")],
	];
	expect(await marks(page)).toEqual(expected);

	for (const width of [375, 1280]) {
		await page.setViewportSize({ width, height: 800 });
		for (const offset of await offsets(page))
			expect(offset).toBeLessThanOrEqual(0.5);
		// On the turn raise: the thumb covers its mark.
		const raise = stepOfAction(hand, 11);
		await slider(page).fill(String(raise));
		await expect(table(page)).toHaveAttribute("data-step", String(raise));
		const shot = await page.locator(".scrub").screenshot();
		await info.attach(`scrubber at ${width}px`, {
			body: shot,
			contentType: "image/png",
		});
	}
});

/** Where each mark's centre is, in page pixels, by step. */
const centres = (page: Page) =>
	page.locator(".scrub-mark").evaluateAll((spans) =>
		spans.map((span) => {
			const box = span.getBoundingClientRect();
			return {
				step: Number((span as HTMLElement).dataset.step),
				x: box.left + box.width / 2,
			};
		}),
	);

test("a click at a mark's centre goes to that mark's step", async ({
	page,
}) => {
	await replayHand(page, hand);
	const last = Number(await slider(page).getAttribute("max"));
	for (const width of [375, 1280]) {
		await page.setViewportSize({ width, height: 800 });
		await slider(page).scrollIntoViewIfNeeded();
		const input = await slider(page).boundingBox();
		if (!input) throw new Error("The scrubber has no box");
		const y = input.y + input.height / 2;
		for (const { step, x } of await centres(page)) {
			// From another step: the first, or the last for the early marks.
			const from = step < last / 2 ? last : 0;
			await slider(page).fill(String(from));
			await expect(table(page)).toHaveAttribute("data-step", String(from));
			await page.mouse.click(x, y);
			await expect(table(page)).toHaveAttribute("data-step", String(step));
		}
	}
});

/**
 * The colours drawn at the given points of the page, as "r,g,b", read from
 * a screenshot, so they are what forced colours leave on screen.
 */
async function colours(page: Page, points: { x: number; y: number }[]) {
	const shot = await page.screenshot();
	return page.evaluate(
		async ({ png, points }) => {
			const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
			const image = await createImageBitmap(
				new Blob([bytes], { type: "image/png" }),
			);
			const canvas = new OffscreenCanvas(image.width, image.height);
			const context = canvas.getContext("2d");
			if (!context) throw new Error("No 2D context");
			context.drawImage(image, 0, 0);
			const scale = image.width / window.innerWidth;
			return points.map(({ x, y }) => {
				const [r, g, b] = context.getImageData(
					Math.round(x * scale),
					Math.round(y * scale),
					1,
					1,
				).data;
				return `${r},${g},${b}`;
			});
		},
		{ png: shot.toString("base64"), points },
	);
}

test("in forced colours the track, its fill, both marks, the thumb and the focus ring stay apart", async ({
	page,
}) => {
	await page.emulateMedia({ forcedColors: "active" });
	await replayHand(page, hand);
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.mouse.move(0, 0);
	const flop = stepOfStreet(hand, "street", "flop");
	const raise = stepOfAction(hand, 11);
	const river = stepOfStreet(hand, "street", "river");
	// On the turn raise: the flop's marks are on the fill, the river's on
	// the rest of the track.
	await slider(page).fill(String(raise));
	await expect(table(page)).toHaveAttribute("data-step", String(raise));
	const input = await slider(page).boundingBox();
	if (!input) throw new Error("The scrubber has no box");
	const y = input.y + input.height / 2;
	const byStep = new Map((await centres(page)).map((m) => [m.step, m.x]));
	const at = (step: number) => byStep.get(step) as number;
	const flopX = at(flop);
	const betX = at(stepOfAction(hand, 7));
	const turnX = at(stepOfStreet(hand, "street", "turn"));
	const [page_, fill, rest, street, action, aboveStreet, aboveAction, thumb] =
		await colours(page, [
			{ x: flopX, y: y - 20 }, // the page, above the track
			{ x: (flopX + betX) / 2, y }, // the fill, between two marks
			{ x: (at(raise) + 14 + at(river)) / 2, y }, // the track past the thumb
			{ x: flopX, y }, // a street mark
			{ x: betX, y }, // an action mark
			{ x: turnX, y: y - 5 }, // a street mark's top, above the track
			{ x: betX, y: y - 5 }, // above an action mark: the page
			{ x: at(raise), y }, // the thumb's middle
		]);
	expect(new Set([page_, fill, rest, street]).size).toBe(4);
	expect(action).toBe(street);
	expect(aboveStreet).toBe(street);
	expect(aboveAction).toBe(page_);
	expect(thumb).not.toBe(page_);
	expect(thumb).not.toBe(rest);
	expect(thumb).not.toBe(street);

	// Keyboard focus draws a ring around the input in a colour of its own
	// on the page.
	const left = { x: input.x - 3, y };
	const [unfocused] = await colours(page, [left]);
	expect(unfocused).toBe(page_);
	await slider(page).focus();
	await page.keyboard.press("ArrowRight");
	await expect(table(page)).toHaveAttribute("data-step", String(raise + 1));
	expect(
		await slider(page).evaluate((el) => el.matches(":focus-visible")),
	).toBe(true);
	const [focused] = await colours(page, [left]);
	expect(focused).not.toBe(page_);
});

test("a hand that ends before the flop has no street marks", async ({
	page,
}) => {
	await replayHand(page, preflop);
	expect(await marks(page)).toEqual([
		["action", null, stepOfAction(preflop, 3)],
	]);
});

test("the editor's preview has the same marks", async ({ page }) => {
	await page.goto("/new");
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await page.getByRole("tab", { name: "Actions" }).click();
	const composer = page.getByRole("region", { name: "Next" });
	await page.getByLabel("Raise to", { exact: true }).fill("3");
	await composer.getByRole("button", { name: /^Raise to / }).click();
	const preview = page.locator("#editor-preview");
	await expect(preview.locator(".scrub-mark")).toHaveCount(1);
	await expect(preview.locator(".scrub-mark")).toHaveAttribute(
		"data-kind",
		"action",
	);
	for (const offset of await offsets(page))
		expect(offset).toBeLessThanOrEqual(0.5);
});
