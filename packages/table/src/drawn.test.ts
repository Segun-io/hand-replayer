import {
	CASH_CURRENCIES,
	formatAmount,
	formatRatio,
} from "@hand-replayer/engine";
import { describe, expect, it } from "vitest";
import { drawn, type Mark, within } from "../test/drawn";
import { textWidthEm } from "../test/font";
import { crowdedHand } from "../test/hands";
import { fixtures, headsUpCash } from "./fixtures";
import { overlaps, type Rect, SIZE, type TableLayout, TYPE } from "./layout";
import { positionNames } from "./positions";
import {
	layoutFor,
	type PlateForm,
	plateForm,
	type RenderOptions,
	statsPerRow,
} from "./render";
import { buildTimeline, type Scene, sceneAt, type Tag } from "./timeline";
import { type TurnStats, turnAt, turnCells, turnStats } from "./turn";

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

/**
 * The lines of text drawn wholly on a plate: name, position and stack, and
 * the equity where the hand writes it beside the stack.
 */
const plateTexts = (marks: Mark[], plate: Rect) =>
	marks.filter((m) => m.text !== undefined && within(m, plate));

interface Case {
	seats: number;
	allIn: "preflop" | "flop" | "turn";
	twice: boolean;
	button: number;
	units: "chips" | "bb";
	/**
	 * What the hand is played in: one of the currencies the editor offers
	 * (`CASH_CURRENCIES`), or `chips`. It sets the text of every amount drawn
	 * in chips, and so where the equity is written: beside `$200.80`, and on
	 * its tab in a hand with `200.80 CHF`.
	 */
	currency: string;
	showCards: "shown" | "known";
	theme: "dark" | "light";
	/** Whether the to-act callout is asked for (`turn` in `render`'s options). */
	turn?: boolean;
	/**
	 * Whether the record names who won. Without it no pot is paid, so no
	 * stack grows past 100.4 big blinds; with it the winner's stack is a
	 * longer text, which in dollars and in big blinds takes the decimal from
	 * every equity of the hand, and in Australian dollars sends them to
	 * their tabs.
	 */
	decided: boolean;
}

/**
 * How often the dealer's tag was checked against the button, and how often
 * it was wider than the room beside the button (see `check`); how many
 * equities were checked in each form, by the currency of their hand; and
 * how many tabs stood in front of the edge of a hole card.
 */
const counts = {
	cleared: 0,
	tooWide: 0,
	decimal: 0,
	whole: 0,
	tab: 0,
	overCard: 0,
	/** Boxes and words of tags wider than their seat's whole room. */
	widerThanRoom: 0,
	/** The most the pot tag was wider than its room, in units. */
	potOver: 0,
	/** `whole in AUD`, `tab in CHF, to act` and so on. */
	seen: new Set<string>(),
	/** Callouts checked, and in which arrangement and currency. */
	callouts: 0,
	calloutsSeen: new Set<string>(),
};

/** How far the pot tag may reach past its room, in units (see `check`). */
const POT_SLACK = 0.02;

/** Fails with `what` unless `ok`. The text is only built for a failure. */
function must(ok: boolean, what: () => string): asserts ok {
	if (!ok) throw new Error(what());
}

/**
 * The rooms of a layout are inside the canvas, and none touches another.
 * So is each seat's callout room, which every hand here keeps whether the
 * callout is asked for or not (issue #161), and which may touch only the
 * callout rooms of other seats: one seat is to act at a time.
 */
function checkRooms(layout: TableLayout, where: string) {
	must(layout.fits, () => `${where}: the layout doesn't fit`);
	const rooms = roomsOf(layout);
	const canvas = { x: 0, y: 0, w: layout.width, h: layout.height };
	for (const [i, room] of rooms.entries()) {
		must(within(room, canvas), () => `${where}: room ${i} leaves the canvas`);
		for (const other of rooms.slice(i + 1))
			must(!overlaps(room, other), () => `${where}: room ${i} touches another`);
	}
	for (const [i, seat] of layout.seats.entries()) {
		if (!seat.callout)
			throw new Error(`${where}: seat ${i} has no callout room`);
		const room = seat.callout.room;
		must(
			within(room, canvas),
			() => `${where}: seat ${i}'s callout room leaves the canvas`,
		);
		for (const other of rooms)
			must(
				!overlaps(room, other),
				() => `${where}: seat ${i}'s callout room touches another room`,
			);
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
	// The pot tag's room, the last but the bands: see `roomsOf`.
	const potRoom = rooms[2 * layout.seats.length + 1];
	// The callout of the seat to act, when it is asked for, has its room.
	const figures = options.turn && turnAt(options.turn, scene);
	const toAct = figures
		? layout.seats[
				(scene.seats.findIndex((s) => s.seat === figures.seat) -
					first(scene) +
					scene.seats.length) %
					scene.seats.length
			].callout?.room
		: undefined;
	// What the callout draws: the marks this scene has over the same scene
	// drawn with the same rooms and nobody's figures (`unclaimed`), which are
	// one run in drawing order. Each of them, texts and shapes alike, has to
	// be in the callout's own room, wherever else it might fit.
	const callout = figures
		? calloutMarks(
				parts,
				drawn(scene, {
					...options,
					turn: unclaimed(options.turn as TurnStats),
				}).slice(4),
				where,
			)
		: [];
	if (figures) {
		must(
			toAct !== undefined,
			() => `${where}: the seat to act has no callout room`,
		);
		checkCallout(scene, options, figures, toAct, callout, u, where);
	} else
		for (const seat of layout.seats)
			must(
				!seat.callout ||
					!parts.some((m) => within(m, seat.callout?.room as Rect)),
				() => `${where}: a callout is drawn with nobody to act`,
			);
	const rest = new Set(parts);
	for (const mark of callout) rest.delete(mark);
	for (const mark of rest) {
		if (rooms.some((room) => within(mark, room))) continue;
		// The pot tag's room is worked out with no character wider than 0.55em
		// (`widthOf` in `render.ts`), which the marks of some currencies are:
		// `€`, and the `M` and `X` of `MX$`. In those the tag can be a
		// hundredth of a unit wider than its room, 0.04px at 360px, half a unit
		// short of anything else. The room is the layout's, which stays as it
		// is here, so the tag is given that hundredth.
		if (within(mark, potRoom, POT_SLACK * u)) {
			counts.potOver = Math.max(counts.potOver, (mark.w - potRoom.w) / u);
			continue;
		}
		// The one thing drawn that may leave its room: a tag wider than its
		// seat's whole room of 20u, which hangs centred under its plate and
		// reaches past the room by the same on each side. It is a win on both
		// runs with a long amount (`1+2 WINS 407.60 CHF` is 20.1u), and it
		// touches nothing else that is drawn.
		const slot = layout.seats.find(
			(seat) =>
				Math.abs(mark.y + mark.h / 2 - seat.tag.y) < (SIZE.tagH / 2) * u &&
				Math.abs(mark.x + mark.w / 2 - seat.tag.x) < seat.room.w,
		);
		const band = slot && {
			x: slot.room.x - 3 * u,
			y: slot.tag.y - (SIZE.tagH * u) / 2,
			w: slot.room.w + 6 * u,
			h: SIZE.tagH * u,
		};
		const tag = band
			? parts.filter((m) => m.text === undefined && within(m, band))
			: [];
		const from = Math.min(...tag.map((m) => m.x));
		const to = Math.max(...tag.map((m) => m.x + m.w));
		must(
			slot !== undefined &&
				band !== undefined &&
				within(mark, band) &&
				to - from > slot.room.w &&
				Math.abs((from + to) / 2 - slot.tag.x) < 0.01 * u,
			() =>
				`${where}: ${mark.text ?? "a shape"} (${inU(mark)} u) is in no room`,
		);
		counts.widerThanRoom++;
		for (const other of parts)
			must(
				within(other, slot.room) ||
					within(other, band) ||
					!overlaps(mark, other),
				() =>
					`${where}: a tag wider than its seat's room touches ${other.text ?? "a shape"} (${inU(other)} u)`,
			);
	}
	const form = options.plates;
	must(form !== undefined, () => `${where}: no plate form was passed`);
	const units = options.units ?? "chips";
	const shares = options.overlay?.equity ?? {};
	for (const [i, slot] of layout.seats.entries()) {
		const seat = scene.seats[(i + first(scene)) % scene.seats.length];
		const share = seat.folded ? undefined : shares[seat.seat];
		// On the plate, the name stops short of the position and the stack of
		// the equity beside it, and all of them stay inside the plate's padding.
		const inner = {
			...slot.plate,
			x: slot.plate.x + SIZE.platePad * u,
			w: slot.plate.w - 2 * SIZE.platePad * u,
		};
		const texts = plateTexts(parts, slot.plate);
		const onLine = typeof share === "number" && form.equity !== "tab";
		must(
			texts.length === (onLine ? 4 : 3),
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
		// The stack is whole, in the hand's one size, and as wide as the font
		// sets it: never cut and never narrowed.
		const stack = formatAmount(seat.stack, scene, units);
		const stacks = texts.filter((m) => m.text === stack);
		must(stacks.length === 1, () => `${where}: no stack reads ${stack}`);
		must(
			Math.abs((stacks[0].size ?? 0) - form.stack * u) < 1e-6 * u &&
				Math.abs(stacks[0].w - textWidthEm(stack, 700) * form.stack * u) <
					1e-6 * u,
			() => `${where}: ${stack} is not set at ${form.stack}u`,
		);
		// No text of the seat touches another: the cards' ranks, the plate's
		// lines, the equity on its tab, the tag and the button's letter.
		const words = parts.filter(
			(m) => m.text !== undefined && within(m, slot.room),
		);
		// (A folded player's shown card is drawn twice, the muted face over
		// the card's own: the same rank in the same place is one text.)
		const same = (a: Mark, b: Mark) =>
			a.text === b.text && a.x === b.x && a.y === b.y;
		for (const [k, a] of words.entries())
			for (const b of words.slice(k + 1))
				must(
					same(a, b) || !overlaps(a, b),
					() => `${where}: "${a.text}" touches "${b.text}"`,
				);
		if (typeof share === "number") {
			// The equity is in the hand's one form, whatever the step.
			const decimal = formatRatio(share * 100, "percent");
			const text =
				form.equity === "decimal" ? decimal : `${Math.round(share * 100)}%`;
			const drawnShares = words.filter((m) => m.text?.endsWith("%"));
			must(
				drawnShares.length === 1 && drawnShares[0].text === text,
				() =>
					`${where}: seat ${seat.seat}'s equity reads ${drawnShares.map((m) => m.text)}, not ${text}`,
			);
			counts[form.equity]++;
			counts.seen.add(
				`${form.equity} in ${units === "bb" ? "BB" : scene.currency}${seat.toAct ? ", to act" : ""}`,
			);
			if (form.equity === "tab")
				checkTab(drawnShares[0], seat, slot, parts, u, where);
		}
		// The dealer button and the seat's tag don't touch, as long as the tag
		// is no wider than the room beside the button: 16.85u of the seat's 20u.
		// A wider tag stays centred under its plate and takes the button's
		// place: no part of the button is drawn on that step.
		if (seat.seat === scene.buttonSeat) {
			const r = SIZE.buttonR * u;
			const button = {
				x: slot.button.x - r,
				y: slot.button.y - r,
				w: 2 * r,
				h: 2 * r,
			};
			// What is drawn of the button: its disc and border, and its letter.
			const disc = parts.filter(
				(m) =>
					m.text === undefined &&
					within(m, button) &&
					Math.abs(m.w - 2 * r) < 0.2 * u,
			);
			const letter = words.filter((m) => m.text === "D" && within(m, button));
			const whole = disc.length === 2 && letter.length === 1;
			const none = disc.length === 0 && letter.length === 0;
			// A tag can be wider than its seat's room (see above).
			const band = {
				x: slot.room.x - 3 * u,
				y: slot.tag.y - (SIZE.tagH * u) / 2,
				w: slot.room.w + 6 * u,
				h: SIZE.tagH * u,
			};
			const tag = parts.filter(
				(m) => m.text === undefined && within(m, band) && !within(m, button),
			);
			// The button is on the edge the tag hangs from along the top of the
			// table; anywhere else nothing can reach it.
			const onTagEdge = slot.button.y > slot.plate.y;
			if (!seat.tag || !onTagEdge) {
				must(whole, () => `${where}: the dealer button is not whole`);
				continue;
			}
			must(tag.length > 0, () => `${where}: the dealer has no tag`);
			const from = Math.min(...tag.map((m) => m.x));
			const to = Math.max(...tag.map((m) => m.x + m.w));
			const beside = slot.room.w - (2 * SIZE.buttonR + 0.15 + 0.3) * u;
			if (to - from <= beside + 0.01) {
				counts.cleared++;
				must(whole, () => `${where}: the dealer button is not whole`);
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
				must(
					none,
					() => `${where}: a part of the dealer button shows by a wide tag`,
				);
			}
		}
	}
	return parts.length;
}

/**
 * The same figures with nobody's seat on them: the layout keeps the same
 * callout rooms (they come from the figures alone), and no callout is drawn.
 */
function unclaimed(turn: TurnStats): TurnStats {
	const known = unclaimedOf.get(turn);
	if (known) return known;
	const made = {
		steps: turn.steps.map((step) => step && { ...step, seat: -1 }),
	};
	unclaimedOf.set(turn, made);
	return made;
}
const unclaimedOf = new WeakMap<TurnStats, TurnStats>();

const sameMark = (a: Mark, b: Mark) =>
	a.x === b.x &&
	a.y === b.y &&
	a.w === b.w &&
	a.h === b.h &&
	a.color === b.color &&
	a.text === b.text &&
	a.size === b.size;

/**
 * The marks `withIt` has over `without`: one run of them, everything before
 * and after it the same in both.
 */
function calloutMarks(withIt: Mark[], without: Mark[], where: string) {
	const extra = withIt.length - without.length;
	must(extra > 0, () => `${where}: the callout draws nothing`);
	let from = 0;
	while (from < without.length && sameMark(withIt[from], without[from])) from++;
	for (let i = from; i < without.length; i++)
		must(
			sameMark(withIt[i + extra], without[i]),
			() => `${where}: the callout moves something else on the table`,
		);
	return withIt.slice(from, from + extra);
}

/**
 * The to-act callout: everything it draws, its shadow, surface, border,
 * pointer and texts, is in its room; its texts are the step's cells, label
 * over value, each as wide as the font sets it (never narrowed), and no two
 * touch.
 */
function checkCallout(
	scene: Scene,
	options: RenderOptions,
	figures: NonNullable<ReturnType<typeof turnAt>>,
	room: Rect,
	marks: Mark[],
	u: number,
	where: string,
) {
	const inU = (r: Rect) =>
		[r.x, r.y, r.w, r.h].map((n) => (n / u).toFixed(2)).join(", ");
	for (const m of marks)
		must(
			within(m, room),
			() =>
				`${where}: the callout's ${m.text ?? "shape"} (${inU(m)} u) leaves its room (${inU(room)} u)`,
		);
	// Its shadow, surface and border, and its pointer's fill and outline.
	const shapes = marks.filter((m) => m.text === undefined).length;
	must(shapes === 5, () => `${where}: the callout draws ${shapes} shapes`);
	const units = options.units ?? "chips";
	const cells = turnCells(figures, scene, units).flat();
	const texts = marks.filter((m) => m.text !== undefined);
	must(
		texts.map((m) => m.text).join("|") ===
			cells.flatMap((c) => [c.label, c.value]).join("|"),
		() =>
			`${where}: the callout reads ${texts.map((m) => m.text)}, not ${cells.map((c) => `${c.label} ${c.value}`)}`,
	);
	for (const [k, m] of texts.entries()) {
		const isLabel = k % 2 === 0;
		const full =
			(isLabel
				? textWidthEm(m.text ?? "", 600, 0.06)
				: textWidthEm(m.text ?? "", 700)) * (m.size ?? 0);
		must(
			Math.abs(m.w - full) < 1e-6 * u &&
				Math.abs((m.size ?? 0) - (isLabel ? TYPE.label : TYPE.bet) * u) <
					1e-6 * u,
			() => `${where}: "${m.text}" in the callout is narrowed or resized`,
		);
		for (const other of texts.slice(k + 1))
			must(
				!overlaps(m, other),
				() => `${where}: "${m.text}" touches "${other.text}" in the callout`,
			);
	}
	counts.callouts++;
	counts.calloutsSeen.add(units === "bb" ? "BB" : scene.currency);
}

/**
 * The equity's tab, in a hand whose stacks leave the equity no room beside
 * them: it stands behind the plate's top edge at the end away from the
 * dealer button's corner, inside the seat's footprint, as wide as its text
 * and its padding, and in front of nothing but the margin of a hole card.
 */
function checkTab(
	share: Mark,
	seat: Scene["seats"][number],
	slot: TableLayout["seats"][number],
	parts: Mark[],
	u: number,
	where: string,
) {
	const { plate } = slot;
	const top = plate.y - SIZE.equityShow * u;
	const who = `${where}: seat ${seat.seat}'s equity tab`;
	must(
		Math.abs((share.size ?? 0) - TYPE.label * u) < 1e-6 * u,
		() => `${who} is not set at the smallest size`,
	);
	// Its box: the shape that starts where the tab does and holds the text.
	const boxes = parts.filter(
		(m) =>
			m.text === undefined &&
			Math.abs(m.y - top) < 0.01 * u &&
			m.x <= share.x &&
			m.x + m.w >= share.x + share.w,
	);
	must(boxes.length > 0, () => `${who} has no box`);
	const box = boxes[0];
	must(within(box, slot.footprint), () => `${who} leaves the seat's footprint`);
	// The text is above the plate's edge, with its padding on each side.
	must(
		share.y >= top && share.y + share.h <= plate.y,
		() => `${who} has its text behind the plate`,
	);
	for (const pad of [share.x - box.x, box.x + box.w - share.x - share.w])
		must(
			Math.abs(pad - SIZE.equityPad * u) < 0.01 * u,
			() => `${who} is not as wide as its text and padding`,
		);
	// Flush with the plate's side, away from the button's corner.
	const left = slot.button.x > plate.x + plate.w / 2;
	must(
		Math.abs(left ? box.x - plate.x : box.x + box.w - plate.x - plate.w) <
			0.01 * u,
		() => `${who} is not at the plate's end away from the button`,
	);
	const r = SIZE.buttonR * u;
	must(
		!overlaps(box, {
			x: slot.button.x - r,
			y: slot.button.y - r,
			w: 2 * r,
			h: 2 * r,
		}),
		() => `${who} touches the dealer button`,
	);
	// It covers no rank and no suit: a card's rank is a text, and its suit
	// the one shape on the card that is narrower than half of it.
	for (const card of slot.cards) {
		if (overlaps(box, card)) counts.overCard++;
		for (const m of parts)
			if (
				within(m, card) &&
				(m.text !== undefined || m.w < card.w / 2) &&
				m !== share
			)
				must(
					!overlaps(box, m),
					() => `${who} covers the ${m.text ?? "suit"} of a hole card`,
				);
	}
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
	const record = { ...(c.decided ? whole : open), currency: c.currency };
	const timeline = buildTimeline(record, { showCards: c.showCards });
	const options: RenderOptions = {
		width,
		height,
		theme: c.theme,
		units: c.units,
		plates: plateForm(timeline, c.units),
		overlay: { equity, ...(video && { stats }) },
		...(c.turn && { turn: turnStats(timeline) }),
	};
	const where = `${name}, ${JSON.stringify(c)}`;
	// A hand is laid out once: every step has the same layout.
	const layout = layoutFor(sceneAt(timeline, 0), options);
	const rooms = checkRooms(layout, where);
	// Asking for the callout moves nothing.
	const other = layoutFor(sceneAt(timeline, 0), {
		...options,
		turn: c.turn ? undefined : turnStats(timeline),
	});
	must(
		JSON.stringify(other) === JSON.stringify(layout),
		() => `${where}: the layout differs with the callout and without it`,
	);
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

/** What a hand is played in here: every currency the editor offers, and chips. */
const currencies = [...CASH_CURRENCIES.map((c) => c.code), "chips"];

/**
 * The hands drawn for each number of seats: all in before the flop, on the
 * flop and on the turn, each with one board and run twice (which share no
 * card, the flop, and the flop and turn). Amounts, the button's seat, the
 * theme and which cards are face up don't depend on the rest, so the six
 * hands take them in turn: the button is on the hero's plate at the bottom,
 * or on a seat across the table, where the tag hangs from its corner. Two
 * more are the same hand with no winner on record, in dollars and in big
 * blinds, whose plates write equity to one decimal (see `Case.decided`).
 *
 * Those eight are in US dollars. Every other currency the editor offers,
 * and chips, then has a hand of its own with amounts in chips, which takes
 * the rest in turn too: with a winner on record for every other number of
 * seats, and both ways at nine seats, where the winner's stack has four
 * figures. A stack of 100 big blinds, `200.80 CHF`, sends the equity to its
 * tab from the deal, and `A$200.80` keeps a whole percent beside it until a
 * winner has `A$1,467.60`, so in such a hand the tabs stand from the first
 * step.
 */
const hands = (seats: number): Case[] => {
	const across = 1 + Math.floor(seats / 2);
	const dollars = (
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
			currency: "USD",
			button,
			showCards,
			theme,
			decided,
		}),
	);
	const others = currencies
		.filter((currency) => currency !== "USD")
		.flatMap((currency, k): Case[] =>
			(seats === 9 ? [true, false] : [(seats + k) % 2 === 0]).map(
				(decided, d): Case => {
					// A different mix for each currency and each number of seats.
					const n = seats + k + d;
					return {
						seats,
						allIn: (["preflop", "flop", "turn"] as const)[n % 3],
						// At nine seats the winner of one board has four figures.
						twice: decided && seats < 9 && (seats + k) % 4 < 2,
						units: "chips",
						currency,
						button: n % 2 ? 1 : across,
						showCards: n % 4 < 2 ? "known" : "shown",
						theme: k % 2 ? "dark" : "light",
						decided,
					};
				},
			),
		);
	return [...dollars, ...others];
};

describe("everything drawn has room", () => {
	// Each shape draws some 1,000 scenes: about a second on a developer's Mac,
	// several times that on CI's runner, so each has its own limit.
	it.each(shapes)(
		"in a %s (%i x %i), for 2 to 9 seats, in every currency the editor offers, in chips and in big blinds: long names, a 100.4 BB stack beside an equity, a note, a bet at every seat, a side pot, a hand run twice, cards hidden and shown, both themes",
		{ timeout: 120_000 },
		(...shape) => {
			let boxes = 0;
			for (const seats of seatCounts)
				for (const hand of hands(seats)) boxes += checkHand(shape, hand);
			expect(boxes).toBeGreaterThan(200_000);
		},
	);

	// The same hands with the to-act callout: every seat has a room for it,
	// and every step with a seat to act draws it there.
	it.each(shapes)(
		"with the to-act callout, in a %s (%i x %i), for 2 to 9 seats, in every currency the editor offers, in chips and in big blinds",
		{ timeout: 120_000 },
		(...shape) => {
			const before = counts.callouts;
			let boxes = 0;
			for (const seats of seatCounts)
				for (const hand of hands(seats))
					boxes += checkHand(shape, { ...hand, turn: true });
			expect(boxes).toBeGreaterThan(200_000);
			expect(counts.callouts - before).toBeGreaterThan(1000);
		},
	);

	it("drew a callout in every currency the editor offers, and in big blinds", () => {
		// Runs after the shapes above.
		expect([...counts.calloutsSeen].sort()).toEqual(
			[...currencies, "BB"].sort(),
		);
	});

	it("kept the dealer's tag clear of the button wherever the tag had the room, and drew no button under a tag that hadn't", () => {
		// Runs after the shapes above. A tag wider than 16.85u can't clear a
		// button on its edge of the plate (`1+2 WINS 200.8 BB` is 18u): it
		// stays centred under its plate and the button is not drawn.
		expect(counts.cleared).toBeGreaterThan(3000);
		expect(counts.tooWide).toBeGreaterThan(0);
		expect(counts.tooWide).toBeLessThan(counts.cleared / 5);
	});

	it("checked equity in all three forms: one decimal beside 100.4 BB, whole percents, and on its tab", () => {
		// Runs after the shapes above too.
		expect(counts.decimal).toBeGreaterThan(10_000);
		expect(counts.whole).toBeGreaterThan(10_000);
		expect(counts.tab).toBeGreaterThan(10_000);
		// A tab wider than the room beside the cards stood in front of a
		// card's edge, clear of its rank and suit.
		expect(counts.overCard).toBeGreaterThan(1000);
	});

	it("found two things past their rooms, and neither touching anything: a win tag wider than its seat's room, and the pot tag by a hundredth of a unit", () => {
		// Runs after the shapes above too (see `check`). A hand run twice in
		// francs or rupees has a win tag wider than its seat's room.
		expect(counts.widerThanRoom).toBeGreaterThan(0);
		// Two pots in euros, where the pot tag is a hair wider than its room:
		// five players all in before the flop, with no winner on record.
		checkHand(shapes[1], {
			seats: 5,
			allIn: "preflop",
			twice: false,
			units: "chips",
			currency: "EUR",
			button: 3,
			showCards: "shown",
			theme: "light",
			decided: false,
		});
		expect(counts.potOver).toBeGreaterThan(0);
		expect(counts.potOver).toBeLessThan(0.01);
	});

	it("checked every currency the editor offers, on a plate to act and one not", () => {
		// Runs after the shapes above too. The form each currency's hands take
		// with stacks of 100.4 big blinds at 1/2 (`$200.80`), and once a
		// winner has some 635 big blinds (`$1,270.80`).
		const forms: Record<string, PlateForm["equity"][]> = {
			USD: ["decimal", "whole"],
			EUR: ["decimal", "whole"],
			GBP: ["decimal", "whole"],
			AUD: ["whole", "tab"],
			BRL: ["whole", "tab"],
			CAD: ["whole", "tab"],
			INR: ["tab"],
			MXN: ["tab"],
			CHF: ["tab"],
			chips: ["decimal"],
			BB: ["decimal", "whole"],
		};
		expect(Object.keys(forms).sort()).toEqual([...currencies, "BB"].sort());
		const expected = Object.entries(forms).flatMap(([currency, list]) =>
			list.flatMap((form) => [
				`${form} in ${currency}`,
				`${form} in ${currency}, to act`,
			]),
		);
		expect([...counts.seen].sort()).toEqual(expected.sort());
	});

	/**
	 * The last step of a six-handed hand run twice, with the button across
	 * the table, on the edge its tag hangs from, and this tag on the dealer:
	 * what is drawn of the tag and of the button, in two shapes.
	 */
	const dealerWith = (tag: Tag, record = crowdedHand(6, "turn", true, 4)) => {
		const timeline = buildTimeline(record);
		const last = sceneAt(timeline, timeline.duration);
		const dealer = last.seats.findIndex((s) => s.seat === last.buttonSeat);
		const scene = {
			...last,
			seats: last.seats.map((s, i) => (i === dealer ? { ...s, tag } : s)),
		};
		return (
			[
				[1920, 1080],
				[360, 479],
			] as const
		).map(([width, height]) => {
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
			const band = {
				x: 0,
				y: slot.tag.y - (SIZE.tagH * u) / 2,
				w: width,
				h: SIZE.tagH * u,
			};
			const r = SIZE.buttonR * u;
			const disc = {
				x: slot.button.x - r,
				y: slot.button.y - r,
				w: 2 * r,
				h: 2 * r,
			};
			// The tag's boxes: those in its band that reach under its words.
			const boxes = marks.filter(
				(m) =>
					m.text === undefined &&
					within(m, band) &&
					!within(m, disc) &&
					Math.abs(m.x + m.w / 2 - slot.tag.x) < 12 * u,
			);
			const from = Math.min(...boxes.map((m) => m.x));
			const to = Math.max(...boxes.map((m) => m.x + m.w));
			return {
				texts: marks.map((m) => m.text),
				/** The tag's width, and how far its middle is from the plate's. */
				width: (to - from) / u,
				offCentre: ((from + to) / 2 - slot.tag.x) / u,
				/** How far it reaches past the seat's room on each side. */
				over: [(slot.room.x - from) / u, (to - slot.room.x - slot.room.w) / u],
				/** What is drawn of the button: its disc, its border, its letter. */
				button: marks.filter(
					(m) =>
						within(m, disc) &&
						(m.text === "D" || Math.abs(m.w - 2 * r) < 0.2 * u),
				).length,
				/** Whether the tag's boxes lie over where the button is. */
				onButton: boxes.some((m) => overlaps(m, disc)),
			};
		});
	};
	const win = (amount: number, runs?: (1 | 2)[]): Tag => ({
		label: "Wins",
		tone: "win",
		fresh: true,
		amount,
		...(runs && { runs }),
	});

	it("draws no button under a dealer's tag of 17u to 19u, which could only cover a part of it", () => {
		// Between 16.85u, the widest tag that can move aside, and some 19.7u,
		// from which a centred tag covers the whole button, a tag centred over
		// the button would leave a sliver of the disc and half its `D` beside
		// it. The button is not drawn on that step.
		for (const [tag, text, width] of [
			[win(23456789), "WINS $234,567.89", 17.0],
			[win(12345, [1, 2]), "WINS $123.45", 17.1],
			[win(123456789), "WINS $1,234,567.89", 18.2],
			[win(123456, [1, 2]), "WINS $1,234.56", 18.6],
			[win(234567, [1, 2]), "WINS $2,345.67", 18.9],
			// The controls: tags with the room beside the button.
			[win(1234567), "WINS $12,345.67", 15.7],
			[win(12345678), "WINS $123,456.78", 16.7],
		] as const)
			for (const view of dealerWith(tag)) {
				expect(view.texts).toContain(text);
				expect(view.width).toBeCloseTo(width, 1);
				if (width <= 16.85) {
					// The control: a tag with the room moves aside, and the button
					// is whole beside it.
					expect(view.button).toBe(3);
					expect(view.onButton).toBe(false);
					expect(Math.abs(view.offCentre)).toBeGreaterThan(0.1);
					continue;
				}
				expect(view.width).toBeGreaterThanOrEqual(17);
				expect(view.width).toBeLessThanOrEqual(19);
				// A centred tag this wide lies over a part of where the button is,
				expect(view.onButton).toBe(true);
				expect(view.offCentre).toBeCloseTo(0, 2);
				// and nothing of the button is drawn: no disc, no border, no `D`.
				expect(view.button).toBe(0);
				expect(view.texts).not.toContain("D");
			}
	});

	it("leaves a dealer's tag wider than its seat's room centred under the plate, with no button", () => {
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
		const tag = scene.seats.find((s) => s.seat === scene.buttonSeat)?.tag;
		expect(tag).toMatchObject({ tone: "win", runs: [1, 2] });
		if (!tag) throw new Error("The dealer has no tag");
		for (const view of dealerWith(tag, record)) {
			expect(view.texts).toContain("WINS $5,343,841.60");
			// Wider than the room, and the same distance over it on each side.
			expect(view.width).toBeGreaterThan(22);
			expect(view.width).toBeLessThan(22.6);
			expect(view.over[0]).toBeCloseTo(view.over[1], 2);
			expect(view.offCentre).toBeCloseTo(0, 2);
			expect(view.button).toBe(0);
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
				const options = {
					width,
					height,
					theme,
					plates: plateForm(timeline),
					overlay: { equity },
				};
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
		const plates = plateForm(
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
			plates,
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
			form: plates.equity,
			decimals: plates.equity === "decimal",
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
		// than `44.4%`, which `plateForm` keeps room for.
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
		expect(line.form).toBe("whole");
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
		// Every stack here keeps its equity beside it.
		for (const [stack, units] of [
			[99999, "chips"],
			[44444, "chips"],
			[100000, "chips"],
			[24250, "bb"],
			[240000, "bb"],
		] as const)
			expect(lineOf([stack, stack], [1, 1], units).form).not.toBe("tab");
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
		expect(lineOf([240000, 240000], [0.5, 0.5], "bb").form).toBe("decimal");
		expect(
			plateForm(
				{
					record: headsUpCash,
					stills: [{ seats: { 1: { stack: 240000 } } }],
				},
				"chips",
			).equity,
		).toBe("tab");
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

describe("a stack of any length on its plate", () => {
	const whole = TYPE.amount;
	/**
	 * Stacks of 3 to 17 characters: the currency, the stack in minor units,
	 * its text, where the hand's equity is then written, and the size the
	 * hand's stacks are set in.
	 */
	const stacks = [
		["chips", 100, "100", "decimal", whole],
		["USD", 20080, "$200.80", "decimal", whole],
		["USD", 123456, "$1,234.56", "whole", whole],
		["chips", 1000000, "1,000,000", "whole", whole],
		// Ten characters: the stacks of issue #117.
		["chips", 21925000, "21,925,000", "tab", whole],
		["chips", 12345678, "12,345,678", "tab", whole],
		["USD", 1234567, "$12,345.67", "tab", whole],
		["CHF", 20080, "200.80 CHF", "tab", whole],
		["AUD", 1234550, "A$12,345.50", "tab", whole],
		["CHF", 200000, "2,000.00 CHF", "tab", whole],
		["MXN", 1234550, "MX$12,345.50", "tab", whole],
		// Thirteen: the widest that keeps the Amount level on every plate.
		["USD", 123451840, "$1,234,518.40", "tab", whole],
		["AUD", 123451840, "A$1,234,518.40", "tab", TYPE.bet],
		// Fifteen: wider than the line, so set at the Bet level.
		["USD", 12345678900, "$123,456,789.00", "tab", TYPE.bet],
		["MXN", 123451840, "MX$1,234,518.40", "tab", TYPE.bet],
		["chips", 123456789000, "123,456,789,000", "tab", TYPE.bet],
		["MXN", 99999999999, "MX$999,999,999.99", "tab", TYPE.label],
	] as const;
	/**
	 * A step of the crowded hand with a player to act and nobody folded yet,
	 * with every hand face up, every stack set to `stack` and the hand played
	 * in `currency`.
	 */
	const sceneWith = (seats: number, currency: string, stack: number) => {
		const record = { ...crowdedHand(seats, "turn", false), currency };
		const timeline = buildTimeline(record, { showCards: "known" });
		const frame = timeline.frames.find((f) => {
			const scene = sceneAt(timeline, f.settled);
			return (
				scene.seats.some((s) => s.toAct) && !scene.seats.some((s) => s.folded)
			);
		});
		if (!frame) throw new Error("No step has a player to act");
		const scene = sceneAt(timeline, frame.settled);
		return {
			...scene,
			seats: scene.seats.map((s) => ({ ...s, stack })),
		};
	};
	const formOf = (scene: Scene) =>
		plateForm({ record: scene, stills: [{ seats: scene.seats }] });

	it("says where a hand writes its equity, and in what size its stacks, by the width of its widest stack", () => {
		for (const [currency, stack, text, equity, size] of stacks) {
			const scene = sceneWith(2, currency, stack);
			expect(formatAmount(stack, scene)).toBe(text);
			expect(formOf(scene), text).toEqual({ equity, stack: size });
		}
		// The lengths the issue names: 10, 13 and 15 characters, and 3 to 17.
		const lengths = new Set(stacks.map(([, , text]) => text.length));
		for (const length of [3, 7, 9, 10, 11, 12, 13, 14, 15, 17])
			expect(lengths).toContain(length);
	});

	it.each(shapes)(
		"keeps stacks of 3 to 17 characters whole and clear of `100%` and of a two-digit equity, on a plate to act and one not, for 2 to 9 seats, in a %s (%i x %i)",
		{ timeout: 120_000 },
		(name, width, height) => {
			/** Which equities stood where: `tab, 100%, to act` and so on. */
			const seen = new Set<string>();
			for (const [currency, stack, text] of stacks)
				for (const seats of seatCounts) {
					const scene = sceneWith(seats, currency, stack);
					const plates = formOf(scene);
					// `100%` and the widest two-digit percentage, on every other
					// seat, and then the other way round.
					for (const turn of [0, 1]) {
						const shares = Object.fromEntries(
							scene.seats.map((s, i) => [s.seat, (i + turn) % 2 ? 1 : 0.44]),
						);
						const options: RenderOptions = {
							width,
							height,
							plates,
							overlay: { equity: shares },
						};
						const layout = layoutFor(scene, options);
						const where = `${name}, ${seats} seats, ${text}, turn ${turn}`;
						check(scene, options, layout, checkRooms(layout, where), where);
						for (const s of scene.seats)
							seen.add(
								`${plates.equity}, ${shares[s.seat] === 1 ? "100%" : "44%"}${s.toAct ? ", to act" : ""}`,
							);
					}
				}
			expect([...seen].sort()).toEqual(
				["decimal", "whole", "tab"]
					.flatMap((form) =>
						["100%", "44%"].flatMap((share) => [
							`${form}, ${share}`,
							`${form}, ${share}, to act`,
						]),
					)
					.sort(),
			);
		},
	);

	/** The stack and the equity of the first plate, as drawn at 360px. */
	const firstPlate = (scene: Scene, plates?: PlateForm) => {
		const options: RenderOptions = {
			width: 360,
			height: 479,
			...(plates && { plates }),
			overlay: { equity: { 1: 1, 2: 0.44 } },
		};
		const layout = layoutFor(scene, options);
		const slot = layout.seats[0];
		const marks = drawn(scene, options);
		const inRoom = marks.filter(
			(m) => m.text !== undefined && within(m, slot.room),
		);
		const stack = inRoom.find(
			(m) => m.text === formatAmount(scene.seats[0].stack, scene),
		);
		const share = inRoom.find((m) => m.text?.endsWith("%"));
		if (!stack || !share) throw new Error("No stack or no equity");
		return { stack, share, slot, u: layout.u };
	};

	it("sets a stack wider than its line at the Bet level, and then at the smallest size, for the whole hand", () => {
		// One long stack sets the size of every stack of the hand.
		const scene = sceneWith(2, "USD", 20080);
		const long = {
			...scene,
			seats: scene.seats.map((s, i) => (i ? { ...s, stack: 12345678900 } : s)),
		};
		expect(formOf(long)).toEqual({ equity: "tab", stack: TYPE.bet });
		const { stack, u } = firstPlate(long, formOf(long));
		expect(stack.text).toBe("$200.80");
		expect((stack.size ?? 0) / u).toBeCloseTo(TYPE.bet);
		// No text on the table is set smaller than the smallest level.
		for (const [currency, amount] of [
			["MXN", 99999999999],
			["CHF", Number.MAX_SAFE_INTEGER],
		] as const)
			expect(formOf(sceneWith(2, currency, amount)).stack).toBe(TYPE.label);
	});

	it("narrows a stack too wide for its line at the smallest size to the line, whole and on its plate", () => {
		// Where the rule stops: the widest amount a record can hold, in a
		// currency written after it. 25 characters, 20.6u at the smallest size.
		const scene = sceneWith(2, "CHF", Number.MAX_SAFE_INTEGER);
		const text = formatAmount(Number.MAX_SAFE_INTEGER, scene);
		expect(text).toMatch(/^90,071,992,547,409\.\d\d CHF$/);
		expect(TYPE.label * textWidthEm(text, 700)).toBeGreaterThan(20);
		const { stack, share, slot, u } = firstPlate(scene, formOf(scene));
		expect(stack.text).toBe(text);
		expect((stack.size ?? 0) / u).toBeCloseTo(TYPE.label);
		// The first plate is the hero's, who is to act: its line starts after
		// the bar, and the stack is exactly as wide as the line.
		expect(scene.seats[0].toAct).toBe(true);
		const line = SIZE.plateW - 2 * SIZE.platePad - SIZE.bar;
		expect(stack.w / u).toBeCloseTo(line, 5);
		expect((slot.plate.x + slot.plate.w - stack.x - stack.w) / u).toBeCloseTo(
			SIZE.platePad,
			5,
		);
		// The equity is on its tab, above the plate.
		expect(share.y + share.h).toBeLessThanOrEqual(slot.plate.y);
	});

	it("asks the scene alone when no form is passed, and then writes no decimal", () => {
		// A caller with one picture and no hand: francs send the equity to its
		// tab, dollars keep it beside the stack, in whole percents.
		const francs = firstPlate(sceneWith(2, "CHF", 20080));
		expect(francs.share.text).toBe("100%");
		expect(francs.share.y + francs.share.h).toBeLessThanOrEqual(
			francs.slot.plate.y,
		);
		const dollars = firstPlate(sceneWith(2, "USD", 20080));
		expect(formOf(sceneWith(2, "USD", 20080)).equity).toBe("decimal");
		expect(dollars.share.text).toBe("100%");
		expect(within(dollars.share, dollars.slot.plate)).toBe(true);
		expect(dollars.share.y).toBeLessThan(dollars.stack.y + dollars.stack.h);
		expect(dollars.share.y + dollars.share.h).toBeGreaterThan(dollars.stack.y);
	});

	it("puts the tab at the plate's end away from the dealer button's corner, on every seat of a nine-seat table", () => {
		const scene = sceneWith(9, "CHF", 20080);
		const options: RenderOptions = {
			width: 1920,
			height: 1080,
			plates: formOf(scene),
			overlay: {
				equity: Object.fromEntries(scene.seats.map((s) => [s.seat, 0.44])),
			},
		};
		const layout = layoutFor(scene, options);
		const marks = drawn(scene, options);
		const ends = layout.seats.map((slot) => {
			const share = marks.find((m) => m.text === "44%" && within(m, slot.room));
			if (!share) throw new Error("No equity");
			const middle = slot.plate.x + slot.plate.w / 2;
			return [share.x + share.w / 2 < middle, slot.button.x < middle];
		});
		// Both ends of a plate are used around the table, and never the
		// button's.
		expect(new Set(ends.map(([tab]) => tab))).toEqual(new Set([true, false]));
		for (const [tab, button] of ends) expect(tab).toBe(!button);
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
	/**
	 * Every equity drawn at a seat, at each settled step and in motion: what
	 * it says, whether it stands above its plate, on a tab, and the size of
	 * the seat's stack, in units.
	 */
	const placed = (
		timeline: ReturnType<typeof buildTimeline>,
		units: "chips" | "bb",
		[width, height]: [number, number],
	) => {
		const options: RenderOptions = {
			width,
			height,
			units,
			plates: plateForm(timeline, units),
			overlay: { equity: shares },
		};
		const layout = layoutFor(sceneAt(timeline, 0), options);
		return timeline.frames.flatMap((frame) =>
			[0, 0.25, 0.5, 0.75, 1].flatMap((part) => {
				const t = frame.start + part * (frame.settled - frame.start);
				const marks = drawn(sceneAt(timeline, t), options);
				return layout.seats.flatMap((slot) => {
					// The plate's second line starts with the stack.
					const [stack] = plateTexts(marks, slot.plate)
						.filter((m) => m.y > slot.plate.y + slot.plate.h / 2)
						.sort((a, b) => a.x - b.x);
					return marks
						.filter((m) => m.text?.endsWith("%") && within(m, slot.room))
						.map((m) => ({
							text: m.text,
							tab: m.y + m.h <= slot.plate.y,
							stack: Math.round(((stack.size ?? 0) / layout.u) * 100) / 100,
						}));
				});
			}),
		);
	};
	const equities = (...args: Parameters<typeof placed>) =>
		placed(...args).map((m) => m.text);
	/** The same question about one step alone, as the plates once asked it. */
	const stepAlone = (
		timeline: ReturnType<typeof buildTimeline>,
		step: number,
		units: "chips" | "bb",
	) =>
		plateForm(
			{ record: timeline.record, stills: [timeline.stills[step]] },
			units,
		).equity;

	it("is one for every frame of a hand whose stacks cross the line between the two mid-hand", () => {
		// Six players with 100.4 BB each, which has room for the decimal, until
		// the winner collects on the last step and has 434.6 BB, which doesn't.
		const timeline = buildTimeline(crowdedHand(6, "turn", false));
		const alone = timeline.frames.map((frame) =>
			stepAlone(timeline, frame.step, "bb"),
		);
		expect(alone.at(-1)).toBe("whole");
		expect(new Set(alone.slice(0, -1))).toEqual(new Set(["decimal"]));
		expect(plateForm(timeline, "bb").equity).toBe("whole");
		for (const shape of shapes) {
			const drawnEquities = equities(timeline, "bb", shape);
			// Five moments of every step, and at least two plates on each.
			expect(drawnEquities.length).toBeGreaterThan(10 * timeline.frames.length);
			expect(new Set(drawnEquities)).toEqual(new Set(["79%"]));
		}
	});

	it("is one for every frame of a hand whose stacks cross the line the other way", () => {
		// The fixture with no winner on record: its stacks are too long for an
		// equity beside them until the last two steps, when the chips are in.
		const record = fixtures.find((f) => f.id === "no-winner")?.record;
		if (!record) throw new Error("No such fixture");
		const timeline = buildTimeline(record, { showCards: "known" });
		const alone = timeline.frames.map((frame) =>
			stepAlone(timeline, frame.step, "chips"),
		);
		expect(alone[0]).toBe("tab");
		expect(alone.at(-1)).toBe("decimal");
		const all = placed(timeline, "chips", shapes[0]);
		expect(new Set(all.map((m) => m.text))).toEqual(new Set(["79%"]));
		expect(new Set(all.map((m) => m.tab))).toEqual(new Set([true]));
	});

	it("is one decimal for every frame of a hand whose stacks all have the room", () => {
		// The same six players with no winner on record: no stack ever grows.
		const { showdown: _, ...open } = crowdedHand(6, "turn", false);
		const timeline = buildTimeline(open);
		expect(plateForm(timeline, "bb").equity).toBe("decimal");
		for (const shape of shapes)
			expect(new Set(equities(timeline, "bb", shape))).toEqual(
				new Set(["79.1%"]),
			);
	});

	it("is on its tab on every frame of a hand in Australian dollars whose stacks have room beside a whole percent until the winner collects", () => {
		// `A$200.80` keeps a whole percent beside it, and a stack of four
		// figures doesn't: the winner of nine players has `A$1,467.60`.
		const timeline = buildTimeline({
			...crowdedHand(9, "preflop", false),
			currency: "AUD",
		});
		const alone = timeline.frames.map((frame) =>
			stepAlone(timeline, frame.step, "chips"),
		);
		expect(alone.at(-1)).toBe("tab");
		expect(new Set(alone.slice(0, -1))).toEqual(new Set(["whole"]));
		expect(plateForm(timeline)).toEqual({ equity: "tab", stack: TYPE.amount });
		for (const shape of shapes) {
			const all = placed(timeline, "chips", shape);
			expect(all.length).toBeGreaterThan(10 * timeline.frames.length);
			// In motion and standing still: on the tab, in whole percents,
			// beside stacks of one size.
			expect(new Set(all.map((m) => `${m.text} ${m.tab} ${m.stack}`))).toEqual(
				new Set([`79% true ${TYPE.amount}`]),
			);
		}
	});

	it("sets every stack of a hand at one size on every frame, when only the winner's is wider than its line", () => {
		// Stacks of `$12,345,184.00` have the line to themselves at the Amount
		// level (15.45u of 15.5u); the winner of three of them has
		// `$24,813,328.00` (15.8u), which is set at the Bet level, and so is
		// every stack from the deal.
		const base = crowdedHand(3, "preflop", false);
		const times = (n: number) => n * 61480;
		const timeline = buildTimeline({
			...base,
			sb: times(base.sb),
			bb: times(base.bb),
			seats: base.seats.map((s) => ({ ...s, stack: times(s.stack) })),
			actions: base.actions.map((a) =>
				"amount" in a ? { ...a, amount: times(a.amount) } : a,
			),
		});
		const sizes = timeline.frames.map(
			(frame) =>
				plateForm({
					record: timeline.record,
					stills: [timeline.stills[frame.step]],
				}).stack,
		);
		expect(sizes[0]).toBe(TYPE.amount);
		expect(sizes.at(-1)).toBe(TYPE.bet);
		expect(plateForm(timeline)).toEqual({ equity: "tab", stack: TYPE.bet });
		const all = placed(timeline, "chips", shapes[0]);
		expect(new Set(all.map((m) => m.stack))).toEqual(new Set([TYPE.bet]));
	});

	it("is the same whichever cards are face up, on every table fixture", () => {
		const forms = new Set<string>();
		for (const { record } of fixtures)
			for (const units of ["chips", "bb"] as const) {
				const shown = buildTimeline(record, { showCards: "shown" });
				const known = buildTimeline(record, { showCards: "known" });
				expect(plateForm(known, units)).toEqual(plateForm(shown, units));
				forms.add(plateForm(shown, units).equity);
			}
		// The fixtures have hands of all three forms.
		expect(forms).toEqual(new Set(["decimal", "whole", "tab"]));
	});
});
