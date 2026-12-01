import { formatAmount, formatRatio } from "@hand-replayer/engine";
import {
	type Ctx,
	drawCard,
	drawCardFace,
	drawChip,
	drawText,
	fillLeftBar,
	fillRect,
	fitText,
	inset,
	mutedCard,
	pageAt,
	pageText,
	roundRect,
	strokeRect,
	type TextStyle,
	textWidth,
} from "./draw";
import {
	type CalloutForm,
	type LayoutInput,
	layoutTable,
	type Point,
	type Rect,
	ROOM,
	SIZE,
	type TableLayout,
	TYPE,
} from "./layout";
import { boldWidth } from "./metrics";
import { type TableTheme, type ThemeName, themes } from "./theme";
import {
	type Anchor,
	READING,
	readingTime,
	type Scene,
	type SceneBoardCard,
	type SceneSeat,
	type Tag,
	type Timeline,
} from "./timeline";
import { type TurnCell, type TurnStats, turnAt, turnCells } from "./turn";

/** Amounts are drawn in chips (or the hand's currency) or in big blinds. */
export type Units = "chips" | "bb";

/**
 * What the caller adds on top of the hand. The renderer only gives these a
 * place; it computes none of them.
 */
export interface Overlay {
	/** Label and value pairs for the strip above the table, such as SPR. */
	stats?: readonly { label: string; value: string }[];
	/**
	 * Equity by seat number, from 0 to 1. Shown on the seat's plate, where
	 * the hand's `PlateForm` puts it. Pass it through `equityInSight` with
	 * the timeline and the scene drawn, so that no equity is drawn while a
	 * hand it rests on is face down on the table.
	 */
	equity?: Readonly<Record<number, number | null | undefined>>;
	/**
	 * Text for the note bubble. Leave it out to show the note the record has
	 * on the current action; pass null to show none.
	 */
	note?: string | null;
}

/**
 * The equity a caller may draw on `scene`, a scene of `timeline`: all of
 * `equity` when every hand it is for has been seen and none that `scene`'s
 * step turns face up is still face down or turning, otherwise none.
 *
 * A caller works equity out for a step, and a step's equity holds from the
 * moment the step starts, while the hands the step turns over (a showdown, a
 * fold that shows) are still face down and then turning. Drawn then, a number
 * would tell what the cards don't show yet: the equity of the hand being
 * turned, and the hero's new one, which moves because of it. So every plate
 * waits until the last of those cards is face up, and then all of them show
 * their equity at once. The hands turned up on the step are the seats whose
 * cards are face up from it in this view (`Timeline.faceUpFrom`), folded or
 * not: the shown cards a folded player keeps count among the dead cards from
 * that step. A hand seen on an earlier step that has since left the table,
 * mucked at the showdown, tells nothing new, so its number and the others'
 * stay.
 */
export function equityInSight(
	timeline: Pick<Timeline, "faceUpFrom">,
	scene: Scene,
	equity: Overlay["equity"],
): Overlay["equity"] {
	if (!equity) return undefined;
	const seats = Object.keys(equity)
		.map(Number)
		.filter((seat) => typeof equity[seat] === "number");
	return handsInSight(timeline, scene, seats) ? equity : undefined;
}

/** Whether every card of `seat` is face up on its scene. */
const faceUp = (seat: SceneSeat) =>
	seat.cards.length > 0 && seat.cards.every((c) => c.face >= 1);

/**
 * Whether an equity between `seats` may be shown on `scene`, by the rule of
 * `equityInSight`: every one of them still in is seen, and no hand that
 * `scene`'s step turns face up is still face down or turning. The page's
 * table of players asks it too, with the seats its figures are for, so that
 * the plates and the table show a step's equity from the same moment.
 */
export function handsInSight(
	timeline: Pick<Timeline, "faceUpFrom">,
	scene: Scene,
	seats: readonly number[],
): boolean {
	const from = (seat: SceneSeat) => timeline.faceUpFrom[seat.seat] ?? null;
	const seen = (seat: SceneSeat) => {
		const step = from(seat);
		return (
			faceUp(seat) ||
			(seat.cards.length === 0 && step !== null && step < scene.step)
		);
	};
	const turning = handsTurning(timeline, scene).length > 0;
	const named = scene.seats.filter((s) => !s.folded && seats.includes(s.seat));
	return named.every(seen) && !turning;
}

/**
 * The seats whose hands `scene`'s step turns face up in this view
 * (`Timeline.faceUpFrom`) and that are not face up yet on `scene`: not yet
 * dealt, face down or turning. While there is one, `handsInSight` holds for
 * no equity. The list changes only when one of those hands is face up, not
 * on every frame of a move.
 */
export function handsTurning(
	timeline: Pick<Timeline, "faceUpFrom">,
	scene: Scene,
): number[] {
	return scene.seats
		.filter(
			(s) => (timeline.faceUpFrom[s.seat] ?? null) === scene.step && !faceUp(s),
		)
		.map((s) => s.seat);
}

export interface RenderOptions {
	/** Size of the drawing in the context's own units. */
	width: number;
	height: number;
	/** Defaults to `dark`. */
	theme?: ThemeName | TableTheme;
	/** Defaults to `chips`. */
	units?: Units;
	/** Replaces player names with "Hero" and "Player 3". */
	anonymize?: boolean;
	/**
	 * How the hand's plates are written: pass what `plateForm` gives for the
	 * hand's timeline and units on every scene of it, so that no step of a
	 * replay writes its plates another way than the step before. Left out,
	 * `render` asks the scene alone, which is right for one picture and never
	 * writes a decimal.
	 */
	plates?: PlateForm;
	overlay?: Overlay;
	/**
	 * Draws the to-act callout: the figures of the player whose turn it is,
	 * beside that player's seat. Pass what `turnStats` gives for the hand's
	 * timeline on every scene of it, as `plates` is passed. The layout keeps
	 * a room for the callout beside every seat for the whole hand whether or
	 * not this is passed (from the hand's own figures, `HandAmounts.turn`),
	 * so passing it or leaving it out draws or hides the callout and moves
	 * nothing else.
	 */
	turn?: TurnStats;
}

/** What the pot tag says when a hand is over and the record names no winner. */
const UNDECIDED = "WINNER NOT RECORDED";

/** How many stats sit side by side above the table: six when wide, else four. */
export function statsPerRow(width: number, height: number): number {
	return width >= height * 1.2 ? 6 : 4;
}

/** The line under the pot total: main and side pots, when there are several. */
const sidePotsText = (
	pots: readonly number[],
	amount: (n: number) => string,
) =>
	pots.length > 1
		? pots
				.map(
					(n, i) =>
						`${i === 0 ? "MAIN" : pots.length > 2 ? `SIDE ${i}` : "SIDE"} ${amount(n)}`,
				)
				.join("  ·  ")
		: "";

/**
 * The most room a text can take in the table's font, in em. No digit or
 * capital an amount is written with is wider than 0.55em in Barlow Semi
 * Condensed, and no separator wider than 0.25em. Working from these keeps
 * the layout a matter of numbers: it needs no context and no loaded font.
 */
const widthOf = (text: string, tracking = 0) =>
	[...text].reduce(
		(w, c) => w + (/[,.\s·]/.test(c) ? 0.25 : 0.55) + tracking,
		0,
	);
const widest = (texts: string[], tracking = 0) =>
	Math.max(0, ...texts.map((text) => widthOf(text, tracking)));

/**
 * Room for the hand's widest bet marker and pot tag, in `u`. The layout's
 * own room covers a bet of six characters and two pots of six characters;
 * an amount wider than that adds the width it is wider by. The amounts are
 * the whole hand's, in the units they are drawn in, so every step of a hand
 * gets the same layout.
 *
 * The widths are worked out at the room's own sizes (`ROOM.chipR` and its
 * three type levels), not at the sizes the parts are drawn at (`SIZE`,
 * `TYPE`), which are smaller: a wide amount keeps the room it had before
 * the parts were made smaller (issue #107), so the unit and every seat and
 * bet of such a hand stand where they stood. `render.test.ts` pins layouts
 * of wide-amount hands to the numbers they had then.
 */
function roomFor(scene: Scene, units: Units) {
	const amount = (n: number) => formatAmount(n, scene, units);
	const { bets, pots } = scene.amounts;
	const total = widest(
		pots.map((list) => amount(list.reduce((a, b) => a + b, 0))),
	);
	const potLine =
		2 * ROOM.chipR +
		0.8 +
		ROOM.labelType * widthOf("POT", 0.06) +
		0.9 +
		ROOM.amountType * total;
	const underLine =
		ROOM.labelType *
		widest(
			pots.map((list) => sidePotsText(list, amount)),
			0.06,
		);
	return {
		betW:
			ROOM.betW +
			ROOM.betType * Math.max(0, widest(bets.map(amount)) - BET_ROOM),
		potW: ROOM.potW + Math.max(0, Math.max(potLine, underLine) - POT_ROOM),
	};
}
/** What `ROOM.betW` and `ROOM.potW` have room for. */
const BET_ROOM = widthOf("00,000");
const POT_ROOM = ROOM.labelType * widthOf("MAIN 00,000  ·  SIDE 00,000", 0.06);

/**
 * How the plates of a hand are written, decided once for the hand, as its
 * room for amounts is (`roomFor`): a replay keeps one arrangement from its
 * first step to its last, in motion and standing still, and the page, an
 * embed and a video of the same hand agree.
 */
export interface PlateForm {
	/**
	 * Where the equity is written, and how: beside the stack to one decimal
	 * (`decimal`) or to a whole percent (`whole`), or, in a hand with a stack
	 * that leaves no room beside it, to a whole percent on a tab of its own
	 * behind the plate's top edge (`tab`).
	 */
	equity: "decimal" | "whole" | "tab";
	/**
	 * The size the stacks are set in, in `u`: the Amount level, or a smaller
	 * one in a hand with a stack wider than the stack line itself.
	 */
	stack: number;
}

/**
 * The least an equity keeps from the stack beside it, in `u`, when it is
 * written to one decimal and to a whole percent, and the widest text of
 * each: the room a hand's stacks are asked for (`plateForm`).
 */
const EQUITY_ROOM = {
	decimal: { gap: 0.4, widest: "44.4%" },
	whole: { gap: 0.5, widest: "100%" },
} as const;

/** The sizes a stack may be set in, largest first; the last is the floor. */
const STACK_SIZES = [TYPE.amount, TYPE.bet, TYPE.label] as const;

/**
 * How the plates of a hand are written (`PlateForm`), from every stack the
 * hand shows on a settled step, written in `units`.
 *
 * The stack is what a viewer reads most, so it is never cut and keeps its
 * size, and the equity gives way: it is written beside the stack to one
 * decimal, as the page's table of players writes it, while the widest
 * stack leaves `EQUITY_ROOM.decimal` on the shortest stack line there is
 * (the plate of a player to act, whose text starts after the bar); else to
 * a whole percent while it leaves `EQUITY_ROOM.whole`; else on a tab of its
 * own, off the stack line. Only a stack wider than the whole line is set
 * smaller: at the largest of `STACK_SIZES` at which the widest fits.
 *
 * Whose stack it is, whether that seat is to act or has folded, and what
 * the equity is don't count, so the answer depends on the record and the
 * units alone: not on the step, not on which hands are face up
 * (`showCards`), not on the equity the caller has worked out so far, and
 * not on the canvas. It may differ between chips and big blinds, since the
 * same stack is another text in each.
 *
 * The widths are the font's advances (`metrics.ts`), which a canvas draws
 * at or a little under, so the room is never less than worked out here.
 */
export function plateForm(
	hand: {
		record: Pick<Timeline["record"], "currency" | "bb">;
		stills: readonly { seats: Readonly<Record<number, { stack: number }>> }[];
	},
	units: Units = "chips",
): PlateForm {
	const line = SIZE.plateW - 2 * SIZE.platePad - SIZE.bar;
	const stacks = new Set(
		hand.stills.flatMap((still) =>
			Object.values(still.seats).map((seat) => seat.stack),
		),
	);
	/** The widest stack of the hand, as a share of the font size. */
	const widest = Math.max(
		0,
		...[...stacks].map((stack) =>
			boldWidth(formatAmount(stack, hand.record, units)),
		),
	);
	const beside = ({ gap, widest: text }: { gap: number; widest: string }) =>
		TYPE.amount * widest <= line - gap - TYPE.bet * boldWidth(text);
	return {
		equity: beside(EQUITY_ROOM.decimal)
			? "decimal"
			: beside(EQUITY_ROOM.whole)
				? "whole"
				: "tab",
		stack:
			STACK_SIZES.find((size) => size * widest <= line) ??
			STACK_SIZES[STACK_SIZES.length - 1],
	};
}
/** Where the middle of a plate's two lines is, in `u` below its top edge. */
const PLATE_LINES = { name: 2.1, stack: 4.55 };

/**
 * The cells of the callout in an arrangement, in rows: the wide one has the
 * depth on one row and the price on the next; the narrow one puts a row's
 * cells two to a row.
 */
const calloutRows = (rows: TurnCell[][], form: CalloutForm) =>
	form === "wide"
		? rows
		: rows.flatMap((row) =>
				Array.from({ length: Math.ceil(row.length / 2) }, (_, i) =>
					row.slice(2 * i, 2 * i + 2),
				),
			);

/** How wide a cell's label and value are, in `u`, from the font's advances. */
const cellWidth = (cell: TurnCell) =>
	Math.max(
		TYPE.label * (boldWidth(cell.label) + 0.06 * cell.label.length),
		TYPE.bet * boldWidth(cell.value),
	);

/**
 * The callout's columns in each arrangement, in `u`: each as wide as the
 * widest label or value it holds on any step of the hand, in `units`, so
 * the callout keeps one grid for the whole hand. Its rows: the most any
 * step has. Null when nobody is to act on any step.
 *
 * The widths are the font's advances at weight 700 (`metrics.ts`), which a
 * canvas draws at or a little under, and the labels are drawn at 600, which
 * is narrower still, so nothing drawn is wider than its column.
 */
function calloutGrid(
	turn: TurnStats,
	record: Pick<Scene, "currency" | "bb">,
	units: Units,
): CalloutGrid | null {
	// Asked on every frame, and the same for the whole hand: worked out once
	// for each hand's figures in each way of writing them.
	const key = `${units} ${record.currency} ${record.bb}`;
	const known = grids.get(turn) ?? new Map<string, CalloutGrid | null>();
	grids.set(turn, known);
	if (!known.has(key)) known.set(key, workOutGrid(turn, record, units));
	return known.get(key) ?? null;
}
type CalloutGrid = Record<CalloutForm, { columns: number[]; rows: number }>;
const grids = new WeakMap<TurnStats, Map<string, CalloutGrid | null>>();

function workOutGrid(
	turn: TurnStats,
	record: Pick<Scene, "currency" | "bb">,
	units: Units,
): CalloutGrid | null {
	const hands = turn.steps.flatMap((figures) =>
		figures ? [turnCells(figures, record, units)] : [],
	);
	if (!hands.length) return null;
	const grid = (form: CalloutForm) => {
		const columns: number[] = [];
		let rows = 0;
		for (const cells of hands) {
			const laid = calloutRows(cells, form);
			rows = Math.max(rows, laid.length);
			for (const row of laid)
				for (const [i, cell] of row.entries())
					columns[i] = Math.max(columns[i] ?? 0, cellWidth(cell));
		}
		return { columns, rows };
	};
	return { wide: grid("wide"), narrow: grid("narrow") };
}

/** The size of a callout with these columns and rows, in `u`. */
const calloutSize = (columns: readonly number[], rows: number) => ({
	w:
		2 * SIZE.calloutPadX +
		columns.reduce((a, b) => a + b, 0) +
		Math.max(0, columns.length - 1) * SIZE.calloutGap,
	h:
		2 * SIZE.calloutPadY +
		rows * SIZE.calloutRow +
		Math.max(0, rows - 1) * SIZE.calloutRowGap,
});

/**
 * The room a callout takes in the layout, in `u`: its size, its pointer
 * (which may be on any side, so the room has its length both ways) and its
 * air.
 */
function calloutRooms(
	grid: Record<CalloutForm, { columns: number[]; rows: number }>,
) {
	const room = ({ columns, rows }: { columns: number[]; rows: number }) => {
		const { w, h } = calloutSize(columns, rows);
		const more = SIZE.calloutPointer + 2 * ROOM.calloutAir;
		return { w: w + more, h: h + more };
	};
	return { wide: room(grid.wide), narrow: room(grid.narrow) };
}

/** The layout `render` uses for a scene, for callers that need its geometry. */
export function layoutFor(scene: Scene, options: RenderOptions): TableLayout {
	return layoutTable(layoutInput(scene, options));
}

/** What `layoutFor` asks `layoutTable` for. */
export function layoutInput(scene: Scene, options: RenderOptions): LayoutInput {
	const stats = options.overlay?.stats?.length ?? 0;
	// The callout's room is kept from the hand's own figures, whether or not
	// the caller asks for the callout (`turn`): turning it on or off draws or
	// hides it and moves nothing else (issue #161).
	const grid = calloutGrid(scene.amounts.turn, scene, options.units ?? "chips");
	return {
		width: options.width,
		height: options.height,
		seats: scene.seats.length,
		statRows: Math.ceil(stats / statsPerRow(options.width, options.height)),
		note: scene.hasNotes || typeof options.overlay?.note === "string",
		...roomFor(scene, options.units ?? "chips"),
		...(scene.runs && { runs: { shared: scene.runs.shared } }),
		...(grid && { callout: calloutRooms(grid) }),
	};
}

/**
 * Puts every drawing setting that changes pixels back to a known value, so a
 * caller that also draws on the context can't change the table. `render`
 * sets fill, stroke, line width, font, alignment, baseline and letter
 * spacing itself before each use. The transform and the clip stay the
 * caller's: they are how the caller places the table.
 */
function resetState(ctx: Ctx) {
	ctx.globalAlpha = 1;
	ctx.globalCompositeOperation = "source-over";
	ctx.filter = "none";
	ctx.shadowColor = "transparent";
	ctx.shadowBlur = 0;
	ctx.shadowOffsetX = 0;
	ctx.shadowOffsetY = 0;
	ctx.lineCap = "butt";
	ctx.lineJoin = "round";
	ctx.miterLimit = 10;
	ctx.setLineDash([]);
	ctx.lineDashOffset = 0;
	ctx.direction = "ltr";
	ctx.fontKerning = "auto";
	ctx.fontStretch = "normal";
	ctx.fontVariantCaps = "normal";
	ctx.textRendering = "auto";
	ctx.wordSpacing = "0px";
}

const lerp = (a: Point, b: Point, t: number): Point => ({
	x: a.x + (b.x - a.x) * t,
	y: a.y + (b.y - a.y) * t,
});
const centreOf = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/**
 * Draws one scene. The drawing depends only on its arguments: the same
 * scene and options always give the same pixels, which the screenshot tests
 * and the video export rely on. It reads no clock and keeps no state, and
 * it does not depend on drawing settings the caller left on the context:
 * only the caller's transform and clip apply. The context comes back as it
 * was given.
 *
 * The font must be loaded before the first call (see `loadTableFonts`),
 * otherwise the browser draws with a fallback until it is.
 */
export function render(ctx: Ctx, scene: Scene, options: RenderOptions): void {
	const theme =
		typeof options.theme === "object"
			? options.theme
			: themes[options.theme ?? "dark"];
	const layout = layoutFor(scene, options);
	const { u, width, height } = layout;
	const amount = (n: number) =>
		formatAmount(n, scene, options.units ?? "chips");
	const radius = 0.5 * u;
	const hairline = Math.max(1, 0.12 * u);
	const label = (color: string): TextStyle => ({
		size: TYPE.label * u,
		weight: 600,
		color,
		tracking: 0.06,
	});

	ctx.save();
	resetState(ctx);
	ctx.fillStyle = theme.bg;
	ctx.fillRect(0, 0, width, height);

	// The table: rail, felt and the line inside the felt's edge.
	const stadium = (r: Rect) => roundRect(ctx, r, Math.min(r.w, r.h) / 2);
	stadium(layout.table);
	ctx.fillStyle = theme.rail;
	ctx.fill();
	stadium(inset(layout.table, layout.railWidth));
	ctx.fillStyle = theme.felt;
	ctx.fill();
	stadium(inset(layout.table, layout.railWidth + 1.4 * u));
	ctx.strokeStyle = theme.feltLine;
	ctx.lineWidth = 0.18 * u;
	ctx.stroke();

	// Seats take slots clockwise, the hero (or the first seat) at the bottom.
	const first = Math.max(
		0,
		scene.seats.findIndex((s) => s.hero),
	);
	const slotOf = (index: number) =>
		layout.seats[(index - first + scene.seats.length) % scene.seats.length];
	const slotBySeat = new Map(scene.seats.map((s, i) => [s.seat, slotOf(i)]));

	// The board: a slot's outline until its card has landed, then the card.
	const boardSlot = (slot: Rect, card: SceneBoardCard | undefined) => {
		if (!card || card.alpha < 1)
			strokeRect(ctx, slot, slot.w * 0.11, theme.feltLine, 0.18 * u);
		if (!card) return;
		ctx.globalAlpha = card.alpha;
		drawCard(
			ctx,
			{ ...slot, y: slot.y - card.drop * slot.h * 0.5 },
			card.card,
			1,
			theme,
			u,
		);
		ctx.globalAlpha = 1;
	};
	/** The tag level, which the run marks are set in too. */
	const tagStyle = (color: string): TextStyle => ({
		size: TYPE.tag * u,
		weight: 700,
		color,
		tracking: 0.04,
		align: "center",
	});
	if (scene.runs && layout.runs) {
		// A hand run twice. The cards both runs share are drawn once, where
		// they were dealt; the slots after them are one row until the hands
		// are turned over, and then a row for each run with its mark.
		const { shared, fork } = scene.runs;
		const { row, marks } = layout.runs;
		const parted = (slot: Rect): Rect => ({
			...slot,
			y: row + (slot.y - row) * fork,
		});
		for (const [i, slot] of layout.board.entries())
			boardSlot(parted(slot), scene.board[i]);
		if (fork > 0) {
			for (const [i, slot] of layout.runs.board.entries())
				if (i >= shared) boardSlot(parted(slot), scene.runs.board[i - shared]);
			ctx.globalAlpha = fork;
			// The marks fade in where they stand, clear of the shared cards
			// and of the slots while those part.
			for (const [k, box] of marks.entries()) {
				fillRect(ctx, box, radius, theme.tag);
				drawText(
					ctx,
					String(k + 1),
					box.x + box.w / 2,
					box.y + box.h / 2,
					tagStyle(theme.text),
				);
			}
			ctx.globalAlpha = 1;
		}
	} else
		for (const [i, slot] of layout.board.entries())
			boardSlot(slot, scene.board[i]);

	// The pot tag: the total, and main and side pots under it when there are several.
	const chipR = SIZE.chipR * u;
	let potChip: Point = {
		x: layout.pot.x,
		y: layout.pot.y - (SIZE.potH * u) / 2,
	};
	if (scene.potTotal > 0) {
		const total = amount(scene.potTotal);
		const big: TextStyle = {
			size: TYPE.amount * u,
			weight: 700,
			color: theme.text,
		};
		const sides = sidePotsText(
			scene.pots.map((p) => p.amount),
			amount,
		);
		// A hand that is over with no winner on record says so here, in place
		// of the side pots.
		const under = scene.undecided ? UNDECIDED : sides;
		const chipW = scene.potChips > 0 ? 2 * chipR + 0.8 * u : 0;
		const labelW = textWidth(ctx, "POT", label(theme.muted));
		const lineW = chipW + labelW + 0.9 * u + textWidth(ctx, total, big);
		const underW = under ? textWidth(ctx, under, label(theme.muted)) : 0;
		const w = Math.max(lineW, underW) + 2.4 * u;
		const h = (SIZE.potH + (under ? SIZE.sidePotsH : 0)) * u;
		const box = { x: layout.pot.x - w / 2, y: layout.pot.y - h, w, h };
		fillRect(ctx, { ...box, y: box.y + 0.3 * u }, radius, theme.shadow);
		fillRect(ctx, box, radius, theme.plate);
		strokeRect(ctx, box, radius, theme.plateBorder, hairline);
		const midY = box.y + (SIZE.potH * u) / 2;
		let x = layout.pot.x - lineW / 2;
		potChip = { x: x + chipR, y: midY };
		if (chipW) drawChip(ctx, potChip, chipR, theme, u);
		x += chipW;
		drawText(ctx, "POT", x, midY, label(theme.muted));
		drawText(ctx, total, x + labelW + 0.9 * u, midY, big);
		if (under)
			drawText(
				ctx,
				under,
				layout.pot.x,
				box.y + (SIZE.potH + SIZE.sidePotsH / 2 - 0.35) * u,
				{ ...label(theme.muted), align: "center" },
			);
	}

	// Hole cards go down first, so each plate covers the foot of its cards.
	for (const [i, seat] of scene.seats.entries()) {
		const slot = slotOf(i);
		for (const [j, card] of seat.cards.entries()) {
			const home = slot.cards[j];
			const at = lerp(centreOf(home), layout.centre, card.travel);
			const box = { ...home, x: at.x - home.w / 2, y: at.y - home.h / 2 };
			const visible = SIZE.holeShow / SIZE.holeH;
			ctx.globalAlpha = card.alpha;
			drawCard(ctx, box, card.card, card.face, theme, u, visible);
			// The shown cards of a player who has folded: the same face over the
			// card in the fold tag's colours, so the hand never reads as live.
			if (card.muted) {
				ctx.globalAlpha = card.alpha * card.muted;
				drawCardFace(
					ctx,
					box,
					card.card,
					card.face,
					theme,
					u,
					visible,
					mutedCard(theme),
				);
			}
			ctx.globalAlpha = 1;
		}
	}

	const tagBox = (
		tag: Tag,
	): { fill: string; color: string; text: string; outline?: string } => {
		const text = (
			tag.amount === undefined
				? tag.label
				: `${tag.label} ${amount(tag.amount)}`
		).toUpperCase();
		// The action of the current step is the one tag with a solid colour:
		// danger for an all-in, the accent for anything else.
		if (tag.tone === "win" || tag.fresh)
			return tag.tone === "danger"
				? { fill: theme.danger, color: theme.onDanger, text }
				: { fill: theme.accent, color: theme.onAccent, text };
		// Every earlier tag is quiet. An earlier all-in keeps a danger outline,
		// so the player still reads as all in without looking like the actor.
		return {
			fill: theme.tag,
			color: tag.tone === "muted" ? theme.muted : theme.text,
			text,
			outline: tag.tone === "danger" ? theme.danger : undefined,
		};
	};

	// How the plates are written is the hand's (`plateForm`), passed by the
	// caller on every scene of it. A caller with one picture passes nothing:
	// the scene's own stacks then decide, and no equity has a decimal.
	const alone = (): PlateForm => {
		const form = plateForm(
			{ record: scene, stills: [{ seats: scene.seats }] },
			options.units ?? "chips",
		);
		return form.equity === "decimal" ? { ...form, equity: "whole" } : form;
	};
	const plates = options.plates ?? alone();
	const stackStyle = (color: string): TextStyle => ({
		size: plates.stack * u,
		weight: 700,
		color,
	});
	const equityStyle: TextStyle = {
		size: (plates.equity === "tab" ? TYPE.label : TYPE.bet) * u,
		weight: 700,
		color: theme.accent,
		align: plates.equity === "tab" ? "center" : "right",
	};
	/** The equity a plate shows: a folded seat's is left out. */
	const equityOf = (seat: SceneSeat) => {
		const equity = options.overlay?.equity?.[seat.seat];
		return typeof equity === "number" && !seat.folded ? equity : null;
	};
	// Equity is written in the hand's one form: to one decimal, as the page's
	// table of players has it, or to a whole percent.
	const equityText =
		plates.equity === "decimal"
			? (equity: number) => formatRatio(equity * 100, "percent")
			: (equity: number) => `${Math.round(equity * 100)}%`;

	const drawSeat = (seat: SceneSeat, i: number) => {
		const slot = slotOf(i);
		const { plate } = slot;
		const lit = seat.toAct || seat.tag?.tone === "win";
		const equity = equityOf(seat);
		// The equity's tab stands behind the plate's top edge, as the hole
		// cards do, so it is drawn before the plate: beside the cards, at the
		// plate's end away from the dealer button's corner, and as wide as
		// its text. Its foot is hidden behind the plate.
		if (equity !== null && plates.equity === "tab") {
			const text = equityText(equity);
			const w = textWidth(ctx, text, equityStyle) + 2 * SIZE.equityPad * u;
			const shows = SIZE.equityShow * u;
			const box = {
				x:
					slot.button.x > plate.x + plate.w / 2
						? plate.x
						: plate.x + plate.w - w,
				y: plate.y - shows,
				w,
				h: shows + 2 * radius,
			};
			fillRect(ctx, box, radius, theme.plate);
			strokeRect(ctx, box, radius, theme.plateBorder, hairline);
			drawText(ctx, text, box.x + w / 2, plate.y - shows / 2, equityStyle);
		}
		fillRect(ctx, { ...plate, y: plate.y + 0.3 * u }, radius, theme.shadow);
		fillRect(ctx, plate, radius, theme.plate);
		strokeRect(
			ctx,
			plate,
			radius,
			lit ? theme.accent : theme.plateBorder,
			lit ? 0.4 * u : hairline,
		);
		// The player to act also gets a bar, so the cue is not colour alone.
		const bar = seat.toAct ? SIZE.bar * u : 0;
		if (bar) fillLeftBar(ctx, plate, radius, bar, theme.accent);
		const left = plate.x + bar + SIZE.platePad * u;
		const right = plate.x + plate.w - SIZE.platePad * u;
		const ink = seat.folded ? theme.muted : theme.text;
		const position = label(theme.muted);
		const positionW = textWidth(ctx, seat.position, position);
		const nameStyle: TextStyle = {
			size: TYPE.name * u,
			weight: 500,
			color: ink,
		};
		const nameY = plate.y + PLATE_LINES.name * u;
		const stackY = plate.y + PLATE_LINES.stack * u;
		const name = options.anonymize
			? seat.hero
				? "Hero"
				: `Player ${seat.seat}`
			: seat.name;
		drawText(ctx, seat.position, right, nameY, {
			...position,
			align: "right",
		});
		drawText(
			ctx,
			fitText(
				ctx,
				name,
				nameStyle,
				right - left - positionW - SIZE.nameGap * u,
			),
			left,
			nameY,
			nameStyle,
		);
		// The stack is never cut. One too wide for the line at the smallest
		// size it may be set in is drawn narrower, to stay on its plate.
		drawText(
			ctx,
			amount(seat.stack),
			left,
			stackY,
			stackStyle(ink),
			right - left,
		);
		if (equity !== null && plates.equity !== "tab")
			drawText(ctx, equityText(equity), right, stackY, equityStyle);

		// Where the seat's tag hangs, and whether it leaves the dealer button
		// in sight: under a plate that has the button on the tag's edge, the
		// tag moves aside as far as it must to clear the button, when it then
		// still lies in the seat's room. A tag too wide for the room beside
		// the button stays centred under its plate, where every other tag
		// hangs, and takes the button's place: the button is not drawn on that
		// step, so that no part of it sticks out beside the tag.
		const look = seat.tag ? tagBox(seat.tag) : null;
		const tag = look && {
			...look,
			style: tagStyle(look.color),
			w: textWidth(ctx, look.text, tagStyle(look.color)) + 2 * u,
		};
		// A win in a hand run twice starts with the mark of its run, or of
		// both. The mark and the tag are centred under the plate together.
		const runs = seat.tag?.runs?.join("+");
		const mark = tagStyle(theme.text);
		const markW = runs
			? Math.max(SIZE.mark * u, textWidth(ctx, runs, mark) + 1.2 * u)
			: 0;
		let aside = 0;
		let covered = false;
		if (tag && seat.seat === scene.buttonSeat && slot.button.y > plate.y) {
			const reach = (SIZE.buttonR + 0.3) * u;
			const [from, to] = [
				slot.tag.x - (tag.w + markW) / 2,
				slot.tag.x + (tag.w + markW) / 2,
			];
			const clear =
				slot.button.x > slot.tag.x
					? Math.min(0, slot.button.x - reach - to)
					: Math.max(0, slot.button.x + reach - from);
			const slack = 0.001 * u;
			if (
				from + clear >= slot.room.x - slack &&
				to + clear <= slot.room.x + slot.room.w + slack
			)
				aside = clear;
			else covered = true;
		}

		if (seat.seat === scene.buttonSeat && !covered) {
			const r = SIZE.buttonR * u;
			ctx.beginPath();
			ctx.arc(slot.button.x, slot.button.y, r, 0, 2 * Math.PI);
			ctx.fillStyle = theme.chip;
			ctx.fill();
			// The border lies inside the disc, as a chip's does.
			ctx.beginPath();
			ctx.arc(slot.button.x, slot.button.y, r - hairline / 2, 0, 2 * Math.PI);
			ctx.strokeStyle = theme.cardBorder;
			ctx.lineWidth = hairline;
			ctx.stroke();
			drawText(ctx, "D", slot.button.x, slot.button.y, {
				size: TYPE.tag * u,
				weight: 700,
				color: theme.cardBorder,
				align: "center",
			});
		}

		if (tag) {
			const { fill, text, outline, style, w } = tag;
			const centre = slot.tag.x + aside + markW / 2;
			const box = {
				x: centre - w / 2,
				y: slot.tag.y - (SIZE.tagH * u) / 2,
				w,
				h: SIZE.tagH * u,
			};
			if (runs) {
				// It reaches under the tag's rounded corners, so the two are one.
				const under = { ...box, x: box.x - markW, w: markW + radius };
				fillRect(ctx, under, radius, theme.tag);
				strokeRect(ctx, under, radius, theme.plate, hairline);
				drawText(ctx, runs, box.x - markW / 2, slot.tag.y, mark);
			}
			fillRect(ctx, box, radius, fill);
			if (outline) strokeRect(ctx, box, radius, outline, 0.3 * u);
			else strokeRect(ctx, box, radius, theme.plate, hairline);
			drawText(ctx, text, centre, slot.tag.y, style);
		}
	};
	scene.seats.forEach(drawSeat);

	// Bets in front of the seats.
	for (const [i, seat] of scene.seats.entries()) {
		if (seat.bet <= 0) continue;
		const slot = slotOf(i);
		const style: TextStyle = {
			size: TYPE.bet * u,
			weight: 700,
			color: theme.text,
		};
		const text = amount(seat.bet);
		const tagW = textWidth(ctx, text, style) + 1.8 * u;
		const w = 2 * chipR + 0.6 * u + tagW;
		const x = slot.bet.x - w / 2;
		const box = {
			x: x + 2 * chipR + 0.6 * u,
			y: slot.bet.y - (SIZE.betH * u) / 2,
			w: tagW,
			h: SIZE.betH * u,
		};
		fillRect(ctx, box, radius, theme.tag);
		drawText(ctx, text, box.x + 0.9 * u, slot.bet.y, style);
		drawChip(ctx, { x: x + chipR, y: slot.bet.y }, chipR, theme, u);
	}

	// The to-act callout, beside the seat whose turn it is, in its room.
	const figures = options.turn && turnAt(options.turn, scene);
	const turnSlot = figures && slotBySeat.get(figures.seat);
	// Its columns are the hand's, the ones its room was kept for.
	const grid =
		figures && calloutGrid(scene.amounts.turn, scene, options.units ?? "chips");
	if (figures && turnSlot?.callout && grid) {
		const { room, form } = turnSlot.callout;
		const { columns } = grid[form];
		const rows = calloutRows(
			turnCells(figures, scene, options.units ?? "chips"),
			form,
		);
		const used = columns.slice(0, Math.max(...rows.map((r) => r.length)));
		const size = calloutSize(used, rows.length);
		const [w, h] = [size.w * u, size.h * u];
		// At the end of its room nearest the seat's plate, with its pointer
		// on the side towards the plate, pointing at the plate's middle as
		// near as that side allows.
		const air = ROOM.calloutAir * u;
		const reach = SIZE.calloutPointer * u;
		const { plate } = turnSlot;
		const mid = centreOf(plate);
		const clampTo = (n: number, from: number, to: number) =>
			Math.min(Math.max(n, from), to);
		const inner = inset(room, air);
		const placed = (r: Rect) => ({
			x: clampTo(mid.x - w / 2, r.x, r.x + r.w - w),
			y: clampTo(mid.y - h / 2, r.y, r.y + r.h - h),
			w,
			h,
		});
		const first = placed(inner);
		const side =
			first.y + h <= plate.y
				? "bottom"
				: first.y >= plate.y + plate.h
					? "top"
					: first.x + w <= plate.x
						? "right"
						: "left";
		const box = placed({
			x: inner.x + (side === "left" ? reach : 0),
			y: inner.y + (side === "top" ? reach : 0),
			w: inner.w - (side === "left" || side === "right" ? reach : 0),
			h: inner.h - (side === "top" || side === "bottom" ? reach : 0),
		});
		// The pointer: a triangle on that side, its base on the box's edge,
		// clear of the rounded corners.
		const half = (SIZE.calloutPointerBase * u) / 2;
		const across = side === "top" || side === "bottom";
		const at = across
			? clampTo(mid.x, box.x + radius + half, box.x + w - radius - half)
			: clampTo(mid.y, box.y + radius + half, box.y + h - radius - half);
		const edge = {
			top: box.y,
			bottom: box.y + h,
			left: box.x,
			right: box.x + w,
		}[side];
		const out = side === "top" || side === "left" ? -reach : reach;
		const pointer: [Point, Point, Point] = across
			? [
					{ x: at - half, y: edge },
					{ x: at, y: edge + out },
					{ x: at + half, y: edge },
				]
			: [
					{ x: edge, y: at - half },
					{ x: edge + out, y: at },
					{ x: edge, y: at + half },
				];
		fillRect(ctx, { ...box, y: box.y + 0.3 * u }, radius, theme.shadow);
		fillRect(ctx, box, radius, theme.plate);
		strokeRect(ctx, box, radius, theme.accent, hairline);
		// Its fill covers the box's border along its base, and its two other
		// sides take the border on.
		// The fill starts a hairline inside the box, so that it covers the
		// whole width of the border there.
		const back = (p: Point): Point =>
			across
				? { x: p.x, y: p.y - Math.sign(out) * hairline }
				: { x: p.x - Math.sign(out) * hairline, y: p.y };
		const path = (points: Point[]) => {
			ctx.beginPath();
			ctx.moveTo(points[0].x, points[0].y);
			for (const p of points.slice(1)) ctx.lineTo(p.x, p.y);
		};
		path([
			back(pointer[0]),
			pointer[0],
			pointer[1],
			pointer[2],
			back(pointer[2]),
		]);
		ctx.closePath();
		ctx.fillStyle = theme.plate;
		ctx.fill();
		path(pointer);
		ctx.strokeStyle = theme.accent;
		ctx.lineWidth = hairline;
		ctx.stroke();
		const valueStyle: TextStyle = {
			size: TYPE.bet * u,
			weight: 700,
			color: theme.text,
		};
		for (const [r, row] of rows.entries()) {
			const labelY =
				box.y +
				(SIZE.calloutPadY +
					r * (SIZE.calloutRow + SIZE.calloutRowGap) +
					TYPE.label / 2) *
					u;
			let x = box.x + SIZE.calloutPadX * u;
			for (const [i, cell] of row.entries()) {
				const columnW = columns[i] * u;
				drawText(ctx, cell.label, x, labelY, label(theme.muted), columnW);
				drawText(
					ctx,
					cell.value,
					x,
					labelY + SIZE.calloutLine * u,
					valueStyle,
					columnW,
				);
				x += columnW + SIZE.calloutGap * u;
			}
		}
	}

	// Chips in flight, above everything on the table.
	const anchor = (a: Anchor): Point => {
		if (a.at === "pot") return potChip;
		const slot = slotBySeat.get(a.seat);
		if (!slot) return layout.centre;
		return a.at === "bet" ? slot.bet : centreOf(slot.plate);
	};
	for (const flight of scene.flights)
		drawChip(
			ctx,
			lerp(anchor(flight.from), anchor(flight.to), flight.progress),
			chipR,
			theme,
			u,
		);

	// The overlay slots.
	const stats = options.overlay?.stats;
	if (layout.stats && stats?.length) {
		const perRow = statsPerRow(width, height);
		const rowH = ROOM.statsRow * u;
		for (let row = 0; row * perRow < stats.length; row++) {
			const cells = stats.slice(row * perRow, (row + 1) * perRow);
			const cellW = Math.min(22 * u, (width - 3 * u) / perRow);
			const startX = width / 2 - (cells.length * cellW) / 2;
			for (const [i, stat] of cells.entries()) {
				const cx = startX + (i + 0.5) * cellW;
				const top = layout.stats.y + row * rowH;
				drawText(ctx, stat.label.toUpperCase(), cx, top + 2 * u, {
					...label(theme.muted),
					align: "center",
				});
				drawText(
					ctx,
					stat.value,
					cx,
					top + 4.5 * u,
					{
						size: TYPE.amount * u,
						weight: 700,
						color: theme.text,
						align: "center",
					},
					cellW - u,
				);
			}
		}
	}

	const note =
		options.overlay?.note === undefined ? scene.note : options.overlay.note;
	const noteStyle: TextStyle = {
		size: TYPE.name * u,
		weight: 500,
		color: theme.text,
	};
	// A note too long for three lines turns its pages while its step holds.
	const pages =
		layout.note && note
			? pageText(
					ctx,
					note,
					noteStyle,
					Math.min(width - 3 * u, 90 * u) - 5.6 * u,
					3,
				)
			: [];
	// A note of only white space has nothing to show.
	if (layout.note && pages.length) {
		const style = noteStyle;
		const lineH = SIZE.noteLine * u;
		// Each page is shown for its share of the note's reading time, and for
		// at least `READING.page` of it, so a short last page can be read too.
		const least = READING.page / readingTime(note);
		const lines = pages[pageAt(pages, scene.noteRead ?? 0, least)].lines;
		const w =
			Math.max(...lines.map((line) => textWidth(ctx, line, style))) + 5.6 * u;
		const h = lines.length * lineH + 3 * u;
		const box = {
			x: width / 2 - w / 2,
			y: layout.note.y + (layout.note.h - h) / 2,
			w,
			h,
		};
		fillRect(ctx, box, radius, theme.plate);
		strokeRect(ctx, box, radius, theme.plateBorder, hairline);
		fillLeftBar(ctx, box, radius, 0.6 * u, theme.accent);
		for (const [i, line] of lines.entries())
			drawText(
				ctx,
				line,
				box.x + 3.1 * u,
				box.y + 1.5 * u + (i + 0.5) * lineH,
				style,
			);
	}
	ctx.restore();
}
