import { formatRatio } from "@hand-replayer/engine";
import { describe, expect, it } from "vitest";
import { drawn, type Mark, within } from "../test/drawn";
import { textWidthEm } from "../test/font";
import { crowdedHand } from "../test/hands";
import { fixtures, headsUpCash } from "./fixtures";
import { overlaps, type Rect, SIZE, type TableLayout, TYPE } from "./layout";
import { positionNames } from "./positions";
import {
	equityDecimals,
	layoutFor,
	type RenderOptions,
	statsPerRow,
} from "./render";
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
	/**
	 * Whether the record names who won. Without it no pot is paid, so no
	 * stack grows past 100.4 big blinds and the plates write equity to one
	 * decimal for the whole hand; with it the winner's stack is too long for
	 * that and they write whole percents.
	 */
	decided: boolean;
}

/**
 * How often the dealer's tag was checked against the button, and how often
 * it was wider than the room beside the button (see `check`); and how many
 * equities were checked on their plates in each form.
 */
const counts = { cleared: 0, tooWide: 0, decimal: 0, whole: 0 };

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
		// The equity is in the hand's one form, whatever the step.
		for (const text of texts.map((m) => m.text ?? ""))
			if (text.endsWith("%")) {
				const decimal = equity[seat.seat] === 0.9994 ? "99.9%" : "79.1%";
				const form = options.overlay?.equityDecimals ? decimal : "";
				must(
					text === (form || `${Math.round(equity[seat.seat] * 100)}%`),
					() => `${where}: seat ${seat.seat}'s equity reads ${text}`,
				);
				counts[form ? "decimal" : "whole"]++;
			}
		// The dealer button and the seat's tag don't touch, as long as the tag
		// is no wider than the room beside the button: 16.85u of the seat's 20u.
		// A wider tag stays centred under its plate, over the button.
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
			} else {
				counts.tooWide++;
				must(
					Math.abs((from + to) / 2 - slot.tag.x) < 0.01 * u,
					() => `${where}: the dealer's wide tag is not centred`,
				);
			}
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
	const whole = crowdedHand(c.seats, c.allIn, c.twice, c.button);
	// With no showdown on record and two hands known at most, nobody can be
	// said to have won: the hand stops with its pots in the middle.
	const { showdown: _, ...open } = whole;
	const record = c.decided ? whole : open;
	const timeline = buildTimeline(record, { showCards: c.showCards });
	const options: RenderOptions = {
		width,
		height,
		theme: c.theme,
		units: c.units,
		overlay: {
			equity,
			equityDecimals: equityDecimals(timeline, c.units),
			...(video && { stats }),
		},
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
 * or on a seat across the table, where the tag hangs from its corner. Two
 * more are the same hand with no winner on record, in dollars and in big
 * blinds, whose plates write equity to one decimal (see `Case.decided`).
 */
const hands = (seats: number): Case[] => {
	const across = 1 + Math.floor(seats / 2);
	return (
		[
			["preflop", false, "chips", 1, "known", "dark", true],
			["preflop", true, "bb", across, "shown", "light", true],
			["flop", false, "bb", 1, "shown", "dark", true],
			["flop", true, "chips", across, "known", "light", true],
			["turn", false, "chips", across, "shown", "light", true],
			["turn", true, "bb", 1, "shown", "dark", true],
			["flop", false, "bb", across, "known", "light", false],
			["turn", false, "chips", 1, "known", "dark", false],
		] as const
	).map(
		([allIn, twice, units, button, showCards, theme, decided]): Case => ({
			seats,
			allIn,
			twice,
			units,
			button,
			showCards,
			theme,
			decided,
		}),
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
		// stays centred under its plate and is drawn over the button.
		expect(counts.cleared).toBeGreaterThan(3000);
		expect(counts.tooWide).toBeGreaterThan(0);
		expect(counts.tooWide).toBeLessThan(counts.cleared / 50);
	});

	it("checked equity on the plates in both forms: one decimal beside 100.4 BB, and whole percents", () => {
		// Runs after the shapes above too.
		expect(counts.decimal).toBeGreaterThan(10_000);
		expect(counts.whole).toBeGreaterThan(10_000);
	});

	it("leaves a dealer's tag wider than its seat's room centred under the plate", () => {
		// A seven-figure win on both runs, on the dealer's plate along the top
		// of the table: `1+2 WINS $5,343,841.60` is 22.3u wide, in a room of
		// 20u. Moving it aside for the button would push it further out on the
		// other side, so it hangs where every other tag does: centred, 1.15u
		// over the room on each side, as before the parts were made smaller.
		const base = crowdedHand(6, "turn", true, 4);
		const times = (n: number) => n * 6148;
		const record = {
			...base,
			sb: times(base.sb),
			bb: times(base.bb),
			seats: base.seats.map((s) => ({ ...s, stack: times(s.stack) })),
			actions: base.actions.map((a) =>
				"amount" in a ? { ...a, amount: times(a.amount) } : a,
			),
		};
		const timeline = buildTimeline(record);
		const scene = sceneAt(timeline, timeline.duration);
		const dealer = scene.seats.findIndex((s) => s.seat === scene.buttonSeat);
		expect(scene.seats[dealer].tag).toMatchObject({
			tone: "win",
			runs: [1, 2],
		});
		for (const [width, height] of [
			[1920, 1080],
			[360, 479],
		]) {
			const options = { width, height };
			const layout = layoutFor(scene, options);
			const u = layout.u;
			const slot =
				layout.seats[
					(dealer - first(scene) + scene.seats.length) % scene.seats.length
				];
			// The button is on the edge the tag hangs from.
			expect(slot.button.y).toBeGreaterThan(slot.plate.y);
			const marks = drawn(scene, options);
			expect(marks.map((m) => m.text)).toContain("WINS $5,343,841.60");
			const band = {
				x: 0,
				y: slot.tag.y - (SIZE.tagH * u) / 2,
				w: width,
				h: SIZE.tagH * u,
			};
			// The tag's boxes: those in its band that reach under its words.
			const tag = marks.filter(
				(m) =>
					m.text === undefined &&
					within(m, band) &&
					Math.abs(m.x + m.w / 2 - slot.tag.x) < 12 * u,
			);
			const from = Math.min(...tag.map((m) => m.x));
			const to = Math.max(...tag.map((m) => m.x + m.w));
			// Wider than the room, and the same distance over it on each side.
			expect((to - from) / u).toBeGreaterThan(22);
			expect((to - from) / u).toBeLessThan(22.6);
			expect((slot.room.x - from) / u).toBeCloseTo(
				(to - slot.room.x - slot.room.w) / u,
				2,
			);
			expect(((from + to) / 2 - slot.tag.x) / u).toBeCloseTo(0, 2);
		}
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
	/**
	 * The second step of a hand whose two stacks are these for its whole
	 * length, with these equities, in dollars or big blinds: what each plate's
	 * second line says, and the room on it.
	 */
	const lineOf = (
		stacks: [number, number],
		shares: [number, number],
		units: "chips" | "bb" = "chips",
	) => {
		const scene = sceneAt(hand, hand.frames[1].settled);
		const seats = scene.seats.map((seat, i) => ({ ...seat, stack: stacks[i] }));
		const decimals = equityDecimals(
			{
				record: headsUpCash,
				stills: [
					{ seats: { 1: { stack: stacks[0] }, 2: { stack: stacks[1] } } },
				],
			},
			units,
		);
		const full: RenderOptions = {
			...options,
			units,
			overlay: {
				equity: { 1: shares[0], 2: shares[1] },
				equityDecimals: decimals,
			},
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
			decimals,
			texts: lines.map((line) => line.map((m) => m.text)),
			/** The room between the stack and the equity on each plate, in units. */
			gaps: lines.map(
				([stack, share]) => (share.x - stack.x - stack.w) / layout.u,
			),
		};
	};

	it("writes equity to one decimal beside a stack of 100.4 big blinds, at 360px", () => {
		// $1/$2: 100.4 BB is $200.80. `99.9%` is on the plate of the player to
		// act, whose line is the bar's width shorter.
		const line = lineOf([20080, 20080], [0.9994, 0.7912], "bb");
		expect(line.texts).toEqual([
			["100.4 BB", "99.9%"],
			["100.4 BB", "79.1%"],
		]);
		expect(line.gaps[0]).toBeCloseTo(0.9, 1);
		expect(line.gaps[1]).toBeCloseTo(2.1, 1);
		// The widest percentage there is, on the same plate: the least room an
		// equity with a decimal ever has is just over the 0.4u it is promised.
		const widest = lineOf([20080, 20080], [0.4444, 0.5556], "bb");
		expect(widest.texts[0]).toEqual(["100.4 BB", "44.4%"]);
		expect(widest.gaps[0]).toBeGreaterThanOrEqual(0.4);
		expect(widest.gaps[0]).toBeCloseTo(0.45, 2);
	});

	it("asks the room for the widest percentage one decimal can write", () => {
		// Every percentage from 0% to 100% in steps of a tenth: none is wider
		// than `44.4%`, which `equityDecimals` keeps room for.
		const width = (text: string) => textWidthEm(text, 700);
		let widest = "";
		for (let tenths = 0; tenths <= 1000; tenths++) {
			const text = formatRatio(tenths / 10, "percent");
			if (width(text) > width(widest)) widest = text;
		}
		expect(widest).toBe("44.4%");
	});

	it("writes whole percents on every plate of a hand in which one stack leaves no room for the decimal", () => {
		// "$1,234.56" is 9.9u: beside "44.4%" on the plate of a player to act
		// it would overlap, so the hand's plates write whole percents.
		const line = lineOf([20080, 123456], [0.0006, 0.9994]);
		expect(line.decimals).toBe(false);
		expect(line.texts).toEqual([
			["$200.80", "0%"],
			["$1,234.56", "100%"],
		]);
		expect(line.gaps[1]).toBeCloseTo(1.5, 1);
		// Also where a narrower percentage would have had the room: the form
		// is the hand's, not the step's.
		expect(lineOf([20080, 123456], [0.2088, 0.7912]).texts).toEqual([
			["$200.80", "21%"],
			["$1,234.56", "79%"],
		]);
	});

	it("draws the line between one decimal and whole percents by the width of the stack", () => {
		const form = (stack: number, units: "chips" | "bb") =>
			lineOf([stack, stack], [0.5, 0.5], units).decimals;
		// At $1/$2. The line is a width, not a number of digits: `$999.99`
		// (8.2u) has the room, `$444.44` doesn't (a 4 is wider than a 9; 9.04u
		// against 8.95u), and no stack of four figures does.
		expect(form(99999, "chips")).toBe(true);
		expect(form(44444, "chips")).toBe(false);
		expect(form(100000, "chips")).toBe(false);
		// In big blinds: 100.4 and 99.75 have it, 121.25 doesn't.
		expect(form(20080, "bb")).toBe(true);
		expect(form(19950, "bb")).toBe(true);
		expect(form(24250, "bb")).toBe(false);
		// The same stack can have the room in one unit and not in the other.
		expect([form(240000, "chips"), form(240000, "bb")]).toEqual([false, true]);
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

describe("the form of equity on the plates", () => {
	const shapes: [number, number][] = [
		[360, 479],
		[1080, 1920],
	];
	/** An equity for every seat that reads differently in the two forms. */
	const shares = Object.fromEntries(
		seatCounts.concat(1).map((seat) => [seat, 0.7912] as const),
	);
	/** Every equity drawn on a plate, at each settled step and in motion. */
	const equities = (
		timeline: ReturnType<typeof buildTimeline>,
		units: "chips" | "bb",
		[width, height]: [number, number],
	) => {
		const options: RenderOptions = {
			width,
			height,
			units,
			overlay: {
				equity: shares,
				equityDecimals: equityDecimals(timeline, units),
			},
		};
		const layout = layoutFor(sceneAt(timeline, 0), options);
		return timeline.frames.flatMap((frame) =>
			[0, 0.25, 0.5, 0.75, 1].flatMap((part) => {
				const t = frame.start + part * (frame.settled - frame.start);
				const marks = drawn(sceneAt(timeline, t), options);
				return layout.seats.flatMap((slot) =>
					plateTexts(marks, slot.plate).flatMap((m) =>
						m.text?.endsWith("%") ? [m.text] : [],
					),
				);
			}),
		);
	};
	/** The same question about one step alone, as the plates once asked it. */
	const stepAlone = (
		timeline: ReturnType<typeof buildTimeline>,
		step: number,
		units: "chips" | "bb",
	) =>
		equityDecimals(
			{ record: timeline.record, stills: [timeline.stills[step]] },
			units,
		);

	it("is one for every frame of a hand whose stacks cross the line between the two mid-hand", () => {
		// Six players with 100.4 BB each, which has room for the decimal, until
		// the winner collects on the last step and has 434.6 BB, which doesn't.
		const timeline = buildTimeline(crowdedHand(6, "turn", false));
		const alone = timeline.frames.map((frame) =>
			stepAlone(timeline, frame.step, "bb"),
		);
		expect(alone.at(-1)).toBe(false);
		expect(alone.slice(0, -1).every(Boolean)).toBe(true);
		expect(equityDecimals(timeline, "bb")).toBe(false);
		for (const shape of shapes) {
			const drawnEquities = equities(timeline, "bb", shape);
			// Five moments of every step, and at least two plates on each.
			expect(drawnEquities.length).toBeGreaterThan(10 * timeline.frames.length);
			expect(new Set(drawnEquities)).toEqual(new Set(["79%"]));
		}
	});

	it("is one for every frame of a hand whose stacks cross the line the other way", () => {
		// The fixture with no winner on record: its stacks are too long for
		// the decimal until the last two steps, when the chips are in.
		const record = fixtures.find((f) => f.id === "no-winner")?.record;
		if (!record) throw new Error("No such fixture");
		const timeline = buildTimeline(record, { showCards: "known" });
		const alone = timeline.frames.map((frame) =>
			stepAlone(timeline, frame.step, "chips"),
		);
		expect(alone[0]).toBe(false);
		expect(alone.at(-1)).toBe(true);
		expect(new Set(equities(timeline, "chips", shapes[0]))).toEqual(
			new Set(["79%"]),
		);
	});

	it("is one decimal for every frame of a hand whose stacks all have the room", () => {
		// The same six players with no winner on record: no stack ever grows.
		const { showdown: _, ...open } = crowdedHand(6, "turn", false);
		const timeline = buildTimeline(open);
		expect(equityDecimals(timeline, "bb")).toBe(true);
		for (const shape of shapes)
			expect(new Set(equities(timeline, "bb", shape))).toEqual(
				new Set(["79.1%"]),
			);
	});

	it("is the same whichever cards are face up, on every table fixture", () => {
		const forms = new Set<boolean>();
		for (const { record } of fixtures)
			for (const units of ["chips", "bb"] as const) {
				const shown = buildTimeline(record, { showCards: "shown" });
				const known = buildTimeline(record, { showCards: "known" });
				expect(equityDecimals(known, units)).toBe(equityDecimals(shown, units));
				forms.add(equityDecimals(shown, units));
			}
		// The fixtures have hands of both forms.
		expect(forms).toEqual(new Set([true, false]));
	});
});
