import { describe, expect, it } from "vitest";
import { drawn, type Mark, within } from "../test/drawn";
import { textWidthEm } from "../test/font";
import { crowdedHand } from "../test/hands";
import { headsUpCash } from "./fixtures";
import { overlaps, type Rect, SIZE, type TableLayout, TYPE } from "./layout";
import { positionNames } from "./positions";
import { layoutFor, type RenderOptions, statsPerRow } from "./render";
import { buildTimeline, type Scene, sceneAt } from "./timeline";

/**
 * The proof that nothing on the table overlaps or leaves the canvas, on what
 * is drawn and not on what the layout meant to draw: every step of a hand
 * that crowds the table (`crowdedHand`) is drawn on a stand-in canvas that
 * keeps the box of every shape and line of text, measured with the font's
 * real widths, and each box has to lie inside the room the layout keeps for
 * its part. The rooms don't touch each other, so nothing in one room can
 * touch anything in another.
 */

/** The shapes the table is drawn in: the three videos, then the page's box. */
const shapes: [name: string, width: number, height: number, video: boolean][] =
	[
		["16:9 video", 1920, 1080, true],
		["9:16 video", 1080, 1920, true],
		["1:1 video", 1080, 1080, true],
		["page at 360px", 360, 479, false],
		["page at 768px", 768, 553, false],
		["page on a desktop", 1040, 648, false],
		["page on a short phone", 360, 320, false],
	];
const seatCounts = [2, 3, 4, 5, 6, 7, 8, 9];

/** What a video adds above the table, as the page's export passes it. */
const stats = [
	{ label: "Pot", value: "$1,467.60" },
	{ label: "Effective", value: "$200.80" },
	{ label: "SPR", value: "13.4" },
	{ label: "To call", value: "$194.80" },
	{ label: "Pot odds", value: "33.3%" },
	{ label: "Bet size", value: "133.3%" },
];
/** An equity for every seat: the widest a plate can show, and a usual one. */
const equity = Object.fromEntries(
	seatCounts
		.concat(1)
		.map((seat) => [seat, seat % 2 ? 0.9994 : 0.7912] as const),
);

/** The rooms of a layout: no part may be drawn outside its own. */
function roomsOf(layout: TableLayout): Rect[] {
	const { board, pot } = layout.rooms;
	return [
		...layout.seats.map((seat) => seat.room),
		...layout.seats.map((seat) => seat.betRoom),
		board,
		// The pot tag grows down to the board: the strip between their rooms is
		// too low for a bet marker, so nothing else can be in it.
		{ ...pot, h: board.y - pot.y },
		...(layout.stats ? [layout.stats] : []),
		...(layout.note ? [layout.note] : []),
	];
}

/** The lines of text drawn wholly on a plate: name, position, stack, equity. */
const plateTexts = (marks: Mark[], plate: Rect) =>
	marks.filter((m) => m.text !== undefined && within(m, plate));

interface Case {
	seats: number;
	allIn: "preflop" | "flop" | "turn";
	twice: boolean;
	button: number;
	units: "chips" | "bb";
	showCards: "shown" | "known";
	theme: "dark" | "light";
}

/**
 * How often the dealer's tag was checked against the button, and how often
 * it was wider than the room beside the button (see `check`).
 */
const counts = { cleared: 0, tooWide: 0 };

/** Fails with `what` unless `ok`. The text is only built for a failure. */
function must(ok: boolean, what: () => string): asserts ok {
	if (!ok) throw new Error(what());
}

/** The rooms of a layout are inside the canvas, and none touches another. */
function checkRooms(layout: TableLayout, where: string) {
	must(layout.fits, () => `${where}: the layout doesn't fit`);
	const rooms = roomsOf(layout);
	const canvas = { x: 0, y: 0, w: layout.width, h: layout.height };
	for (const [i, room] of rooms.entries()) {
		must(within(room, canvas), () => `${where}: room ${i} leaves the canvas`);
		for (const other of rooms.slice(i + 1))
			must(!overlaps(room, other), () => `${where}: room ${i} touches another`);
	}
	return rooms;
}

/** Checks one scene; returns how many boxes it looked at. */
function check(
	scene: Scene,
	options: RenderOptions,
	layout: TableLayout,
	rooms: Rect[],
	where: string,
): number {
	const u = layout.u;
	const inU = (r: Rect) =>
		[r.x, r.y, r.w, r.h].map((n) => (n / u).toFixed(2)).join(", ");
	const marks = drawn(scene, options);
	// The first four boxes are the background, the rail, the felt and the
	// line inside the felt's edge, which everything else is drawn on.
	const parts = marks.slice(4);
	for (const mark of parts)
		must(
			rooms.some((room) => within(mark, room)),
			() =>
				`${where}: ${mark.text ?? "a shape"} (${inU(mark)} u) is in no room`,
		);
	for (const [i, slot] of layout.seats.entries()) {
		const seat = scene.seats[(i + first(scene)) % scene.seats.length];
		// On the plate, the name stops short of the position and the stack of
		// the equity, and all four stay inside the plate's padding.
		const inner = {
			...slot.plate,
			x: slot.plate.x + SIZE.platePad * u,
			w: slot.plate.w - 2 * SIZE.platePad * u,
		};
		const texts = plateTexts(parts, slot.plate);
		must(
			texts.length === (seat.folded ? 3 : 4),
			() => `${where}: seat ${seat.seat}'s plate has ${texts.length} texts`,
		);
		for (const [k, a] of texts.entries()) {
			must(
				within(a, inner),
				() => `${where}: "${a.text}" leaves the plate's padding`,
			);
			// Two texts on one line keep half a unit between them; the lines
			// themselves just don't touch.
			for (const b of texts.slice(k + 1)) {
				const oneLine = a.y < b.y + b.h && b.y < a.y + a.h;
				must(
					!overlaps(a, b, oneLine ? 0.5 * u : 0),
					() => `${where}: "${a.text}" touches "${b.text}"`,
				);
			}
		}
		// The dealer button and the seat's tag don't touch, as long as the tag
		// is no wider than the room beside the button: 16.85u of the seat's 20u.
		if (seat.seat === scene.buttonSeat && seat.tag) {
			const r = SIZE.buttonR * u;
			const button = {
				x: slot.button.x - r,
				y: slot.button.y - r,
				w: 2 * r,
				h: 2 * r,
			};
			const band = {
				x: slot.room.x,
				y: slot.tag.y - (SIZE.tagH * u) / 2,
				w: slot.room.w,
				h: SIZE.tagH * u,
			};
			const tag = parts.filter((m) => m.text === undefined && within(m, band));
			must(tag.length > 0, () => `${where}: the dealer has no tag`);
			const from = Math.min(...tag.map((m) => m.x));
			const to = Math.max(...tag.map((m) => m.x + m.w));
			const beside = slot.room.w - (2 * SIZE.buttonR + 0.15 + 0.3) * u;
			if (to - from <= beside + 0.01) {
				counts.cleared++;
				for (const box of tag)
					must(
						!overlaps(box, button),
						() => `${where}: the dealer's tag touches the button`,
					);
			} else counts.tooWide++;
		}
	}
	return parts.length;
}
/** The index of the seat drawn at the bottom: the hero, or the first seat. */
const first = (scene: Scene) =>
	Math.max(
		0,
		scene.seats.findIndex((s) => s.hero),
	);

/** Every settled step of one hand, in one shape. */
function checkHand(
	[name, width, height, video]: (typeof shapes)[number],
	c: Case,
): number {
	const record = crowdedHand(c.seats, c.allIn, c.twice, c.button);
	const timeline = buildTimeline(record, { showCards: c.showCards });
	const options: RenderOptions = {
		width,
		height,
		theme: c.theme,
		units: c.units,
		overlay: { equity, ...(video && { stats }) },
	};
	const where = `${name}, ${JSON.stringify(c)}`;
	// A hand is laid out once: every step has the same layout.
	const layout = layoutFor(sceneAt(timeline, 0), options);
	const rooms = checkRooms(layout, where);
	let boxes = 0;
	for (const frame of timeline.frames)
		boxes += check(
			sceneAt(timeline, frame.settled),
			options,
			layout,
			rooms,
			`${where}, step ${frame.step} (${frame.kind})`,
		);
	return boxes;
}

/**
 * The hands drawn for each number of seats: all in before the flop, on the
 * flop and on the turn, each with one board and run twice (which share no
 * card, the flop, and the flop and turn). Amounts, the button's seat, the
 * theme and which cards are face up don't depend on the rest, so the six
 * hands take them in turn: the button is on the hero's plate at the bottom,
 * or on a seat across the table, where the tag hangs from its corner.
 */
const hands = (seats: number): Case[] => {
	const across = 1 + Math.floor(seats / 2);
	return [
		["preflop", false, "chips", 1, "known", "dark"],
		["preflop", true, "bb", across, "shown", "light"],
		["flop", false, "bb", 1, "shown", "dark"],
		["flop", true, "chips", across, "known", "light"],
		["turn", false, "chips", across, "shown", "light"],
		["turn", true, "bb", 1, "shown", "dark"],
	].map(
		([allIn, twice, units, button, showCards, theme]) =>
			({ seats, allIn, twice, units, button, showCards, theme }) as Case,
	);
};

describe("everything drawn has room", () => {
	// Each shape draws some 1,000 scenes: about a second on a developer's Mac,
	// several times that on CI's runner, so each has its own limit.
	it.each(shapes)(
		"in a %s (%i x %i), for 2 to 9 seats: long names, a 100.4 BB stack beside an equity, a note, a bet at every seat, a side pot, a hand run twice, cards hidden and shown, both themes",
		{ timeout: 120_000 },
		(...shape) => {
			let boxes = 0;
			for (const seats of seatCounts)
				for (const hand of hands(seats)) boxes += checkHand(shape, hand);
			expect(boxes).toBeGreaterThan(100_000);
		},
	);

	it("kept the dealer's tag clear of the button wherever the tag had the room", () => {
		// Runs after the shapes above. A tag wider than 16.85u can't clear a
		// button on its edge of the plate (`1+2 WINS 200.8 BB` is 18u): it
		// moves as far as the seat's room lets it and is drawn over the button.
		expect(counts.cleared).toBeGreaterThan(3000);
		expect(counts.tooWide).toBeGreaterThan(0);
		expect(counts.tooWide).toBeLessThan(counts.cleared / 50);
	});

	it("checked a video with its stats above the table, in one row and in two", () => {
		expect(Math.ceil(stats.length / statsPerRow(1920, 1080))).toBe(1);
		expect(Math.ceil(stats.length / statsPerRow(1080, 1920))).toBe(2);
	});

	it("draws the same boxes in both themes, and with cards hidden or shown where they are still on the table", () => {
		const record = crowdedHand(9, "flop", true);
		for (const [width, height] of [
			[1920, 1080],
			[1080, 1920],
			[360, 479],
		]) {
			const boxes = (theme: "dark" | "light", showCards: "shown" | "known") => {
				const timeline = buildTimeline(record, { showCards });
				// The deal: every hand is on the table, face up or face down.
				const scene = sceneAt(timeline, timeline.frames[0].settled);
				const options = { width, height, theme, overlay: { equity } };
				const u = layoutFor(scene, options).u;
				const all = drawn(scene, options)
					.filter((m) => m.text === undefined)
					.map(({ x, y, w, h }) => [x, y, w, h]);
				// A card is a box of its own size, face up or face down, and its
				// shadow another, a little lower.
				const cards = new Set(
					all
						.filter(
							([, , w, h]) =>
								Math.abs(w - SIZE.holeW * u) < 0.01 &&
								Math.abs(h - SIZE.holeH * u) < 0.01,
						)
						.map((box) => box.map((n) => n.toFixed(2)).join(" ")),
				);
				return { all, cards };
			};
			const dark = boxes("dark", "shown");
			expect(boxes("light", "shown").all).toEqual(dark.all);
			// Nine hands of two cards, in the same places whichever way up.
			expect(dark.cards.size).toBe(2 * 18);
			expect(boxes("dark", "known").cards).toEqual(dark.cards);
		}
	});
});

describe("the plate's stack line", () => {
	const options: RenderOptions = { width: 360, height: 479 };
	const hand = buildTimeline(headsUpCash);
	/** The second step, with these stacks and equities, in dollars or big blinds. */
	const lineOf = (
		stacks: [number, number],
		shares: [number, number],
		units: "chips" | "bb" = "chips",
	) => {
		const scene = sceneAt(hand, hand.frames[1].settled);
		const seats = scene.seats.map((seat, i) => ({ ...seat, stack: stacks[i] }));
		const full: RenderOptions = {
			...options,
			units,
			overlay: { equity: { 1: shares[0], 2: shares[1] } },
		};
		const drawing = drawn({ ...scene, seats }, full);
		const layout = layoutFor(scene, full);
		// Each plate's second line: what it says, left to right.
		const lines = layout.seats.map((slot) =>
			plateTexts(drawing, slot.plate)
				.filter((m) => m.y > slot.plate.y + slot.plate.h / 2)
				.sort((a, b) => a.x - b.x),
		);
		return {
			texts: lines.map((line) => line.map((m) => m.text)),
			/** The room between the stack and the equity on each plate, in units. */
			gaps: lines.map(
				([stack, share]) => (share.x - stack.x - stack.w) / layout.u,
			),
		};
	};

	it("writes equity to one decimal beside a stack of 100.4 big blinds, at 360px", () => {
		// $1/$2: 100.4 BB is $200.80. The widest percentage is 99.9%, here on
		// the plate of the player to act, whose line is the bar's width shorter.
		const line = lineOf([20080, 20080], [0.9994, 0.7912], "bb");
		expect(line.texts).toEqual([
			["100.4 BB", "99.9%"],
			["100.4 BB", "79.1%"],
		]);
		// The tightest plate there is keeps 0.9u between them; the other 2.1u.
		expect(line.gaps[0]).toBeCloseTo(0.9, 1);
		expect(line.gaps[1]).toBeCloseTo(2.1, 1);
	});

	it("writes whole percents on every plate when one stack leaves no room for the decimal", () => {
		// "$1,234.56" beside "99.9%" would leave 0.65u, under the 0.8u an
		// equity keeps from its stack.
		const line = lineOf([20080, 123456], [0.0006, 0.9994]);
		expect(line.texts).toEqual([
			["$200.80", "0%"],
			["$1,234.56", "100%"],
		]);
		expect(line.gaps[1]).toBeCloseTo(1.5, 1);
		// The same stack has room beside a narrower percentage.
		expect(lineOf([20080, 123456], [0.2088, 0.7912]).texts).toEqual([
			["$200.80", "20.9%"],
			["$1,234.56", "79.1%"],
		]);
	});

	it("cuts no name sooner than the larger plate did", () => {
		// Before the parts were made smaller a plate was 20u wide with 1.5u of
		// padding, a name was set at 2.5u and kept 1u from its position. The
		// room a name has, in its own size, is no less now beside any position.
		const labels = new Set(
			seatCounts.flatMap((seats) =>
				Object.values(positionNames(crowdedHand(seats, "turn", false))),
			),
		);
		// Every position a table of 2 to 9 has, `UTG+2` the widest.
		expect(labels.size).toBeGreaterThanOrEqual(9);
		expect(labels).toContain("UTG+2");
		for (const label of labels) {
			const position = TYPE.label * textWidthEm(label, 600, 0.06);
			// On any plate, and on the plate of the player to act, whose text
			// starts after the bar (0.9u before).
			for (const [barBefore, barNow] of [
				[0, 0],
				[0.9, SIZE.bar],
			]) {
				const before = (20 - 2 * 1.5 - barBefore - 1 - position) / 2.5;
				const now =
					(SIZE.plateW - 2 * SIZE.platePad - barNow - SIZE.nameGap - position) /
					TYPE.name;
				expect(now, label).toBeGreaterThanOrEqual(before);
			}
		}
	});

	it("starts a plate's text after the bar when its seat is to act", () => {
		const scene = sceneAt(hand, hand.frames[1].settled);
		// The hero, on the first plate, is to act on this step.
		expect(scene.seats.map((s) => s.toAct)).toEqual([true, false]);
		const waiting = {
			...scene,
			seats: scene.seats.map((s) => ({ ...s, toAct: false })),
		};
		const layout = layoutFor(scene, options);
		const lefts = (s: Scene) =>
			plateTexts(drawn(s, options), layout.seats[0].plate)
				.filter((m) => m.text !== scene.seats[0].position)
				.map((m) => m.x);
		// The name and the stack, each moved by the bar's width.
		expect(lefts(scene)).toHaveLength(2);
		for (const [n, x] of lefts(scene).entries())
			expect(x - lefts(waiting)[n]).toBeCloseTo(SIZE.bar * layout.u);
	});
});
