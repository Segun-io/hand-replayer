import {
	buildTimeline,
	sceneAt,
	type Timeline,
	turnAt,
	turnCells,
	turnStats,
} from "@hand-replayer/table";
import {
	finalTable,
	foldShows,
	foldShowsLate,
	francs,
	headsUpCash,
	nineHanded,
	runTwice,
	runTwicePreflop,
	sidePotShowdown,
	winnerNotRecorded,
} from "@hand-replayer/table/fixtures";
import { expect, type Page, test } from "@playwright/test";

/**
 * Screenshot tests of the table renderer, read straight from the canvas of
 * the dev route, so they compare the pixels the video export will get.
 *
 * The baselines are made on Linux, where CI runs. Text is rasterised
 * differently on macOS and Windows, so the comparisons run on Linux only;
 * `pnpm screenshots` runs them from any machine in a Linux image with CI's
 * Ubuntu release and browser, and `pnpm screenshots:update` rewrites the
 * baselines there.
 */

type Shot = {
	fixture: string;
	shape: "wide" | "tall" | "square";
	theme: "dark" | "light";
	step?: number;
	t?: number;
	units?: "bb";
	/** Every known hand face up from the deal; left out, cards are hidden until they were shown. */
	cards?: "known";
	anon?: true;
	overlay?: true;
	note?: string;
	/** The width to draw at, where it isn't the shape's usual one. */
	w?: number;
};

/** A note with a word far wider than its bubble: a link. */
const LINK_NOTE =
	"Solver output for this spot: https://example.com/ranges/btn-vs-bb/3bet-pot/turn-shove?stack=55bb&board=Ks7d2c9h&line=check-raise-all-in&note=compare-with-the-population-read then compare.";

/**
 * A note of characters made of several code points: Thai letters with their
 * marks, flags, and a family joined from three emoji, in one run without
 * spaces, so that its lines break inside it and its first page is cut in it.
 */
const CLUSTER_NOTE = `Thai, a family and flags: เล่น${"ผู้เล่นที่ปุ่มเรียกด้วยไพ่ที่ไม่ดี".repeat(2)}${"🇺🇸🇫🇷🇯🇵".repeat(2)}${"👨‍👩‍👧".repeat(20)} end.`;

/** Width each shape is drawn at; half of the video sizes. */
const WIDTH = { wide: 960, tall: 540, square: 720 };

async function open(page: Page, shot: Shot) {
	const query = new URLSearchParams(
		Object.entries({ ...shot, w: shot.w ?? WIDTH[shot.shape] }).map(
			([k, v]) => [k, String(v)],
		),
	);
	await page.goto(`/dev/table?${query}`);
	await expect(page.locator('canvas[data-ready="true"]')).toBeVisible();
}

/**
 * A cold dev server, as `pnpm screenshots` starts, builds the route on its
 * first visits, which every worker makes at once: about 4 s in Docker on a
 * developer's Mac, close to the 5 s a test waits for the canvas, and more on
 * a slower machine. Each worker pays for it once, here, with a wait of its
 * own, so that a test's own 5 s still catches a canvas that has become slow.
 */
const WARM_UP = 60_000;
test.beforeAll(async ({ browser }) => {
	test.setTimeout(WARM_UP + 15_000);
	const page = await browser.newPage();
	await page.goto("/dev/table?fixture=side-pot&shape=tall&theme=light&w=540");
	await expect(page.locator('canvas[data-ready="true"]')).toBeVisible({
		timeout: WARM_UP,
	});
	await page.close();
});

async function canvasPng(page: Page): Promise<Buffer> {
	const url = await page
		.locator("canvas")
		.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL("image/png"));
	return Buffer.from(url.split(",")[1], "base64");
}

const stepOfAction = (timeline: Timeline, action: number) => {
	const frame = timeline.frames.find((f) => f.actions.includes(action));
	if (!frame) throw new Error(`No step shows action ${action}`);
	return frame.step;
};
const stepOfKind = (timeline: Timeline, kind: string, street: string) => {
	const frame = timeline.frames.find(
		(f) => f.kind === kind && f.street === street,
	);
	if (!frame) throw new Error(`No ${kind} step on the ${street}`);
	return frame.step;
};

const sidePot = buildTimeline(sidePotShowdown);
const nine = buildTimeline(nineHanded);
const headsUp = buildTimeline(headsUpCash);
const final = buildTimeline(finalTable);
const noWinner = buildTimeline(winnerNotRecorded);
const twice = buildTimeline(runTwice);
const twicePreflop = buildTimeline(runTwicePreflop);
const swiss = buildTimeline(francs);
/** The step that turns the francs hand's two hands over, all in on the turn. */
const swissShowdown = swiss.frames.findIndex((f) => f.kind === "showdown");
const folds = buildTimeline(foldShows);
/** The step on which the small blind folds and shows. */
const foldAndShow = stepOfAction(
	folds,
	foldShows.actions.findIndex((a) => a.type === "fold" && a.seat === 2),
);
/** The same hand from GGPoker: the showdown, where the folded cards come back. */
const lateShowdown = buildTimeline(foldShowsLate).frames.findIndex(
	(f) => f.kind === "showdown",
);
/** The step of a hand run twice that pays the first run. */
const firstAward = (timeline: Timeline) => {
	const frame = timeline.frames.find((f) => f.kind === "award" && f.run === 1);
	if (!frame) throw new Error("No award for the first run");
	return frame;
};
const flopStreet = sidePot.frames[stepOfKind(sidePot, "street", "flop")];

/** The five moments of the six-handed fixture the issue asks for. */
const moments: [name: string, step: number][] = [
	["preflop", stepOfAction(sidePot, 6)],
	["flop-bet", stepOfAction(sidePot, 10)],
	["turn-all-in", stepOfAction(sidePot, 15)],
	["river-showdown", stepOfKind(sidePot, "street", "river")],
	["pot-awarded", stepOfKind(sidePot, "award", "river")],
];

const shots: [name: string, shot: Shot][] = [
	...moments.flatMap(([moment, step]) =>
		(["wide", "tall"] as const).flatMap((shape) =>
			(["dark", "light"] as const).map((theme): [string, Shot] => [
				`side-pot-${moment}-${shape}-${theme}`,
				{ fixture: "side-pot", step, shape, theme },
			]),
		),
	),
	// Nine seats, with bets in front of most of them.
	...(["wide", "tall"] as const).map((shape): [string, Shot] => [
		`nine-handed-preflop-${shape}-dark`,
		{
			fixture: "nine-handed",
			step: stepOfAction(nine, 21),
			shape,
			theme: "dark",
			overlay: shape === "tall" ? true : undefined,
		},
	]),
	// Nine seats in a square, with the overlay and the first page of a long
	// note, cut after a whole word.
	[
		"nine-handed-squeeze-square-light-overlay",
		{
			fixture: "nine-handed",
			step: stepOfAction(nine, 14),
			shape: "square",
			theme: "light",
			overlay: true,
		},
	],
	// The same note at the end of its step's hold, on its last page, which
	// starts with an ellipsis and ends with the note's last words.
	[
		"nine-handed-squeeze-square-light-overlay-last-page",
		{
			fixture: "nine-handed",
			t: nine.frames[stepOfAction(nine, 14)].end - 1,
			shape: "square",
			theme: "light",
			overlay: true,
		},
	],
	// Heads-up: cash amounts, then big blinds with names hidden.
	[
		"heads-up-turn-bet-tall-dark",
		{
			fixture: "heads-up",
			step: stepOfAction(headsUp, 9),
			shape: "tall",
			theme: "dark",
		},
	],
	[
		"heads-up-flop-raise-wide-light-bb-anon",
		{
			fixture: "heads-up",
			step: stepOfAction(headsUp, 6),
			shape: "wide",
			theme: "light",
			units: "bb",
			anon: true,
		},
	],
	// Seven-figure bets, an eight-figure pot and two seven-figure pots under it.
	...(
		[
			["tall", "dark"],
			["wide", "light"],
		] as const
	).map(([shape, theme]): [string, Shot] => [
		`final-table-flop-call-${shape}-${theme}`,
		{ fixture: "final-table", step: stepOfAction(final, 17), shape, theme },
	]),
	// Stacks too long for an equity beside them (issue #117), with the equity
	// on its tab behind the plate's top edge, at the width of a phone: the
	// last step of the final table, whose winner has `21,925,000` and `100%`.
	[
		"final-table-pot-awarded-phone-dark-equity",
		{
			fixture: "final-table",
			step: final.frames.length - 1,
			shape: "tall",
			theme: "dark",
			overlay: true,
			w: 360,
		},
	],
	// Nine seats in Swiss francs, where every stack is such a one: the hands
	// turned over on the turn with a card to come, then the pot paid.
	...(
		[
			["turn-showdown", swissShowdown, "tall", "dark", 360],
			["turn-showdown", swissShowdown, "wide", "light", undefined],
			["pot-awarded", swiss.frames.length - 1, "tall", "light", 360],
		] as const
	).map(([moment, step, shape, theme, w]): [string, Shot] => [
		`francs-${moment}-${w ? "phone" : shape}-${theme}-equity`,
		{ fixture: "francs", step, shape, theme, overlay: true, ...(w && { w }) },
	]),
	// A hand that is over without the record saying who won.
	[
		"no-winner-showdown-wide-light",
		{
			fixture: "no-winner",
			step: noWinner.frames.length - 1,
			shape: "wide",
			theme: "light",
		},
	],
	// A note with a link in it, which is broken where the bubble's line ends.
	...(
		[
			["tall", "dark"],
			["wide", "light"],
		] as const
	).map(([shape, theme]): [string, Shot] => [
		`note-long-word-${shape}-${theme}`,
		{
			fixture: "side-pot",
			step: stepOfAction(sidePot, 15),
			shape,
			theme,
			note: LINK_NOTE,
		},
	]),
	// A note of Thai, joined emoji and flags, broken and cut only between
	// characters as a reader sees them.
	[
		"note-clusters-tall-light",
		{
			fixture: "side-pot",
			step: stepOfAction(sidePot, 15),
			shape: "tall",
			theme: "light",
			note: CLUSTER_NOTE,
		},
	],
	// A hand run twice from the turn, at its last step: the flop both runs
	// share once, a row for each run, and a different winner on each.
	...(["wide", "tall"] as const).flatMap((shape) =>
		(["dark", "light"] as const).map((theme): [string, Shot] => [
			`run-twice-both-boards-${shape}-${theme}`,
			{
				fixture: "run-twice",
				step: twice.frames.length - 1,
				shape,
				theme,
			},
		]),
	),
	// The same hand before the players are all in: one row, in a centre block
	// that already has room for two, with the bets, the pot and a note.
	[
		"run-twice-flop-call-wide-dark",
		{
			fixture: "run-twice",
			step: stepOfAction(twice, 12),
			shape: "wide",
			theme: "dark",
		},
	],
	// The first run paid and the second not yet dealt: its row is empty and
	// its half of the pot is still in the middle.
	[
		"run-twice-first-run-paid-tall-light",
		{
			fixture: "run-twice",
			step: firstAward(twice).step,
			shape: "tall",
			theme: "light",
		},
	],
	// Part-way through the step that turns the hands over: the empty slots
	// are parting into two rows and the run marks are fading in.
	[
		"run-twice-rows-parting-wide-light",
		{
			fixture: "run-twice",
			t: (() => {
				const parting = twice.frames.find((f) =>
					f.tweens.some((tw) => tw.type === "fork"),
				);
				if (!parting) throw new Error("No step parts the rows");
				return Math.round((parting.start + parting.settled) / 2);
			})(),
			shape: "wide",
			theme: "light",
		},
	],
	// Nine seats and a whole board run twice: two full rows, the pots left
	// after the first run, then a player who won on both runs.
	[
		"run-twice-preflop-first-run-paid-square-dark",
		{
			fixture: "run-twice-preflop",
			step: firstAward(twicePreflop).step,
			shape: "square",
			theme: "dark",
		},
	],
	...(
		[
			["tall", "dark"],
			["wide", "light"],
		] as const
	).map(([shape, theme]): [string, Shot] => [
		`run-twice-preflop-both-boards-${shape}-${theme}`,
		{
			fixture: "run-twice-preflop",
			step: twicePreflop.frames.length - 1,
			shape,
			theme,
		},
	]),
	// A player folds and shows: the cards are face up behind the folded
	// plate, muted, the two other hands still in are face down (one of them
	// known to the record, and mucked later), and the hero's is up.
	...(["wide", "tall"] as const).flatMap((shape) =>
		(["dark", "light"] as const).map((theme): [string, Shot] => [
			`fold-shows-turn-fold-${shape}-${theme}`,
			{ fixture: "fold-shows", step: foldAndShow, shape, theme },
		]),
	),
	// The same step with every known hand shown from the deal: the folded
	// hand has left with the fold, and the hand that mucks later is face up.
	[
		"fold-shows-turn-fold-known-wide-light",
		{
			fixture: "fold-shows",
			step: foldAndShow,
			shape: "wide",
			theme: "light",
			cards: "known",
		},
	],
	// The same hand from GGPoker, where the folded player shows after the
	// betting: on the showdown step the cards are back on the folded seat,
	// muted, over a quiet fold tag, beside the hero's live hand.
	...(
		[
			["wide", "dark"],
			["tall", "light"],
		] as const
	).map(([shape, theme]): [string, Shot] => [
		`fold-shows-late-showdown-${shape}-${theme}`,
		{ fixture: "fold-shows-late", step: lateShowdown, shape, theme },
	]),
	// Part-way through a tween: the flop bets are flying to the pot.
	[
		"side-pot-flop-sweep-wide-dark",
		{
			fixture: "side-pot",
			t: Math.round(
				flopStreet.start + (flopStreet.settled - flopStreet.start) * 0.2,
			),
			shape: "wide",
			theme: "dark",
		},
	],
];

test.describe("table screenshots", () => {
	test.skip(
		process.platform !== "linux",
		"Baselines are made on Linux. Run `pnpm screenshots` to compare in CI's Linux image.",
	);

	for (const [name, shot] of shots)
		test(name, async ({ page }) => {
			await open(page, shot);
			expect(await canvasPng(page)).toMatchSnapshot(`${name}.png`);
		});
});

test("the same scene always draws the same pixels", async ({
	page,
	browser,
}) => {
	const shot: Shot = {
		fixture: "side-pot",
		step: stepOfAction(sidePot, 15),
		shape: "wide",
		theme: "dark",
	};
	await open(page, shot);
	const first = await canvasPng(page);

	// A second page, starting from nothing, draws identical bytes.
	const other = await browser.newPage();
	await open(other, shot);
	expect((await canvasPng(other)).equals(first)).toBe(true);
	await other.close();

	// So does coming back to the step after drawing others.
	await page.getByRole("button", { name: "Step forward" }).click();
	await expect(page.locator("canvas")).toHaveAttribute(
		"data-step",
		String((shot.step ?? 0) + 1),
	);
	expect((await canvasPng(page)).equals(first)).toBe(false);
	await page.getByRole("button", { name: "Step back" }).click();
	await expect(page.locator("canvas")).toHaveAttribute(
		"data-step",
		String(shot.step),
	);
	expect((await canvasPng(page)).equals(first)).toBe(true);

	// And drawing on a context another drawing left its settings on, as the
	// video export will: each of these changes pixels if it gets through.
	await page.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("No 2D context");
		ctx.globalAlpha = 0.4;
		ctx.globalCompositeOperation = "lighter";
		ctx.filter = "blur(3px)";
		ctx.shadowColor = "red";
		ctx.shadowBlur = 12;
		ctx.shadowOffsetX = 6;
		ctx.lineCap = "square";
		ctx.lineJoin = "miter";
		ctx.setLineDash([4, 4]);
		ctx.direction = "rtl";
		ctx.wordSpacing = "9px";
		ctx.fontStretch = "ultra-expanded";
		ctx.fontKerning = "none";
	});
	await page.getByRole("button", { name: "Step forward" }).click();
	await expect(page.locator("canvas")).toHaveAttribute(
		"data-step",
		String((shot.step ?? 0) + 1),
	);
	await page.getByRole("button", { name: "Step back" }).click();
	await expect(page.locator("canvas")).toHaveAttribute(
		"data-step",
		String(shot.step),
	);
	expect(
		await page
			.locator("canvas")
			.evaluate((canvas: HTMLCanvasElement) => [
				canvas.getContext("2d")?.globalAlpha,
				canvas.getContext("2d")?.shadowBlur,
			]),
	).toEqual([0.4, 12]);
	expect((await canvasPng(page)).equals(first)).toBe(true);
});

test("the dev route scrubs a fixture through its timeline", async ({
	page,
}) => {
	await page.goto("/dev/table");
	await expect(
		page.getByRole("heading", { name: "Table renderer" }),
	).toBeVisible();
	const canvas = page.locator('canvas[data-ready="true"]');
	const status = page.getByRole("status");
	const last = sidePot.frames.length;
	await expect(canvas).toHaveAttribute("data-step", "0");
	await expect(status).toContainText(`Step 1 of ${last} · preflop · deal`);

	await page.getByRole("button", { name: "Step forward" }).click();
	await expect(status).toContainText(`Step 2 of ${last} · preflop · posts`);
	await expect(canvas).toHaveAccessibleName(/step 2 of .*Pot 2,500\./);

	// Arrow keys on the scrubber move a whole step.
	const scrubber = page.getByRole("slider", { name: "Timeline" });
	await scrubber.focus();
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("ArrowRight");
	await expect(canvas).toHaveAttribute("data-step", "3");
	await page.keyboard.press("ArrowLeft");
	await expect(canvas).toHaveAttribute("data-step", "2");
	await expect(canvas).toHaveAccessibleName(/Marlow: Fold\./);

	// Dragging lands anywhere in time, including the last step.
	await scrubber.fill(String(sidePot.duration));
	await expect(status).toContainText(`Step ${last} of ${last} · river · award`);
	await expect(
		page.getByRole("button", { name: "Step forward" }),
	).toBeDisabled();
	await expect(canvas).toHaveAccessibleName(/NightOwl88: Wins\./);

	// Play starts again from the top and runs the clock through the tweens.
	await page.getByRole("button", { name: "Play" }).click();
	await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
	await expect(canvas).toHaveAttribute("data-settled", "false");
	await expect(canvas).not.toHaveAttribute("data-step", String(last - 1));
	await page.getByRole("button", { name: "Pause" }).click();

	// Another fixture has its own timeline.
	await page.getByLabel("Fixture").selectOption("heads-up");
	await expect(status).toContainText(`Step 1 of ${headsUp.frames.length} ·`);
	await page.getByLabel("Amounts").selectOption("bb");
	await page.getByLabel("Anonymize").check();
	await page.getByRole("button", { name: "Step forward" }).click();
	await expect(canvas).toHaveAccessibleName(/Pot 1\.5 BB\./);
});

/**
 * Keeps the texts of the table's last picture, as the canvas was asked to
 * draw them, with the step the canvas was on. A picture starts when the
 * whole canvas is painted over, the first thing the table's `render` does.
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

/** The texts of the last picture drawn on step `step`. */
async function textsOn(page: Page, step: number) {
	let texts: string[] = [];
	await expect
		.poll(async () => {
			const pass = await page.evaluate(
				() =>
					(
						window as unknown as {
							tableTexts: { step?: string; texts: string[] };
						}
					).tableTexts,
			);
			texts = pass.texts;
			return pass.step;
		})
		.toBe(String(step));
	return texts;
}

/** Whether `texts` holds `run` one after another. */
const holds = (texts: string[], run: string[]) =>
	texts.some((_, i) => run.every((t, k) => texts[i + k] === t));

/** The callout's labels: none of them is drawn anywhere else on the table. */
const CALLOUT_LABELS = ["EFFECTIVE", "SPR", "TO CALL", "POT ODDS", "BET SIZE"];

test("the dev route draws the to-act stats beside the seat to act on every step that has one, for 2, 6 and 9 seats", async ({
	page,
}) => {
	await recordTableTexts(page);
	const canvas = page.locator('canvas[data-ready="true"]');
	/** The callout's texts on a settled step, label over value, if any. */
	const calloutOf = (timeline: Timeline, step: number) => {
		const figures = turnAt(
			turnStats(timeline),
			sceneAt(timeline, timeline.frames[step].settled),
		);
		return (
			figures &&
			turnCells(figures, timeline.record, "chips")
				.flat()
				.flatMap((c) => [c.label, c.value])
		);
	};
	for (const [fixture, timeline] of [
		["heads-up", headsUp],
		["side-pot", sidePot],
		["nine-handed", nine],
	] as const) {
		await page.goto(`/dev/table?fixture=${fixture}&turn=true&step=0`);
		await expect(page.getByLabel("Stats on the table")).toBeChecked();
		let drawnOn = 0;
		for (const frame of timeline.frames) {
			if (frame.step > 0)
				await page.getByRole("button", { name: "Step forward" }).click();
			await expect(canvas).toHaveAttribute("data-step", String(frame.step));
			await expect(canvas).toHaveAttribute("data-settled", "true");
			const texts = await textsOn(page, frame.step);
			const callout = calloutOf(timeline, frame.step);
			const toAct = sceneAt(timeline, frame.settled).seats.find((s) => s.toAct);
			if (callout && toAct) {
				drawnOn++;
				expect(
					holds(texts, callout),
					`${fixture}, step ${frame.step}: ${callout} in ${texts}`,
				).toBe(true);
				await expect(canvas).toHaveAttribute(
					"data-turn-seat",
					String(toAct.seat),
				);
			} else {
				expect(texts.filter((t) => CALLOUT_LABELS.includes(t))).toEqual([]);
				await expect(canvas).not.toHaveAttribute("data-turn-seat");
			}
		}
		expect(drawnOn).toBeGreaterThan(2);
	}
	// The switch turns it off and on, on a step with a seat to act.
	const step = nine.frames.findIndex(
		(f) => f.step > 0 && calloutOf(nine, f.step) !== null,
	);
	const callout = calloutOf(nine, step) as string[];
	await page.goto(`/dev/table?fixture=nine-handed&step=${step}`);
	await expect(canvas).not.toHaveAttribute("data-turn-seat");
	expect(
		(await textsOn(page, step)).filter((t) => CALLOUT_LABELS.includes(t)),
	).toEqual([]);
	await page.getByLabel("Stats on the table").check();
	await expect(canvas).toHaveAttribute("data-turn-seat", /\d/);
	await expect
		.poll(async () => holds(await textsOn(page, step), callout))
		.toBe(true);
	await page.getByLabel("Stats on the table").uncheck();
	await expect(canvas).not.toHaveAttribute("data-turn-seat");
	await expect
		.poll(async () =>
			(await textsOn(page, step)).filter((t) => CALLOUT_LABELS.includes(t)),
		)
		.toEqual([]);
});

test.describe("with reduced motion", () => {
	test.use({ contextOptions: { reducedMotion: "reduce" } });

	test("Play goes from one settled step to the next, with no tween", async ({
		page,
	}) => {
		await page.goto("/dev/table?fixture=heads-up");
		const canvas = page.locator('canvas[data-ready="true"]');
		await expect(canvas).toHaveAttribute("data-step", "0");
		await page.getByRole("button", { name: "Play" }).click();
		const steps = new Set<string | null>();
		for (let i = 0; i < 25; i++) {
			expect(await canvas.getAttribute("data-settled")).toBe("true");
			steps.add(await canvas.getAttribute("data-step"));
			await page.waitForTimeout(100);
		}
		expect(steps.size).toBeGreaterThanOrEqual(2);
	});
});

test.describe("on a phone", () => {
	test.use({ viewport: { width: 390, height: 844 } });

	for (const shape of ["wide", "tall", "live"])
		test(`the dev route fits a 390px screen with the ${shape} shape`, async ({
			page,
		}) => {
			await page.goto(`/dev/table?shape=${shape}&fixture=nine-handed&step=12`);
			const canvas = page.locator('canvas[data-ready="true"]');
			await expect(canvas).toBeVisible();
			// Nothing scrolls sideways and the canvas stays inside the page gutter.
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth),
			).toBeLessThanOrEqual(390);
			const box = await canvas.boundingBox();
			expect(box?.x).toBeGreaterThanOrEqual(16);
			expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390 - 16);
			// Every control is a touch target of at least 44px.
			for (const control of await page
				.locator(
					"select, button, input[type=range], label:has(input[type=checkbox])",
				)
				.all())
				expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(
					44,
				);
		});
});
