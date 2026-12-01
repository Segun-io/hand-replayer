export interface Point {
	x: number;
	y: number;
}

/** A rectangle by its top-left corner. */
export interface Rect extends Point {
	w: number;
	h: number;
}

/**
 * Sizes of the table's parts as they are drawn, in units of `u`. Each is set
 * here once; the brief (`docs/design/table.md`, "Sizes") lists them.
 */
export const SIZE = {
	plateW: 18.5,
	plateH: 6.8,
	/** Padding left and right of a plate's text. */
	platePad: 1.1,
	/**
	 * The bar down the left edge of the plate of the player to act. The
	 * plate's text starts after it.
	 */
	bar: 0.8,
	/** The least room between a name and the position beside it. */
	nameGap: 0.7,
	holeW: 6,
	holeH: 8.4,
	/** How much of a hole card stands above the plate. */
	holeShow: 5.7,
	holeGap: 0.5,
	boardW: 6.4,
	boardH: 9,
	boardGap: 0.8,
	tagH: 2.6,
	/** How far below the plate's bottom edge the middle of the tag hangs. */
	tagDrop: 0.5,
	/** Height of a bet marker's amount tag. */
	betH: 2.9,
	chipR: 1.4,
	buttonR: 1.35,
	/**
	 * The equity's tab, in a hand whose stacks leave the equity no room
	 * beside them: how much of it stands above the plate, and the padding
	 * left and right of its text.
	 */
	equityShow: 2.3,
	equityPad: 0.4,
	margin: 1.5,
	potH: 3.1,
	sidePotsH: 2.3,
	/** Between the pot tag and the board under it. */
	potGap: 1.1,
	/** The side of a run mark, the square tag that names a run. */
	mark: 2.6,
	/** From one line of a note to the next: 1.3 of the Name level. */
	noteLine: 3.1,
	/**
	 * The to-act callout: padding left and right and top and bottom, the
	 * room between its columns and between its rows, how far below a
	 * label's middle its value's middle is, and the height of a row.
	 */
	calloutPadX: 0.9,
	calloutPadY: 0.7,
	calloutGap: 1.1,
	calloutRowGap: 0.6,
	calloutLine: 2.2,
	calloutRow: 4.3,
	/**
	 * The callout's pointer, on its side towards the seat: how far it
	 * stands out, and how wide its base is.
	 */
	calloutPointer: 1,
	calloutPointerBase: 1.8,
} as const;

/** Type sizes, in units of `u` (the brief's "Type"). */
export const TYPE = {
	/** Stack, pot total, stats values. */
	amount: 2.6,
	/** Bet marker amount, equity. */
	bet: 2.3,
	/** Player name, note text. */
	name: 2.4,
	/** Action tags, run marks, the dealer button's letter. */
	tag: 1.9,
	/** Position, "POT", side pots, stats labels. No text is smaller. */
	label: 1.9,
} as const;

/**
 * The room the layout keeps for each part, in units of `u`. The unit is the
 * largest at which no room touches another, and every part is drawn smaller
 * than its room, in its middle, so there is air around it. The rooms are the
 * sizes the parts had before they were made smaller against the felt (issue
 * #107): the unit, the felt and the place of every seat and bet are as they
 * were, and only the parts shrank.
 */
export const ROOM = {
	/** A seat: plate, cards and tag. Its footprint is 18.5 by 14.3. */
	seatW: 20,
	seatH: 14.8,
	/** A bet marker: chip, gap and an amount of six characters. */
	betW: 12,
	betH: 3.4,
	/** The five board slots with their gaps, and a row of them. */
	boardW: 39.2,
	boardH: 10,
	/** A second row of board cards, in a hand run twice, and the gap above it. */
	secondRow: 10.8,
	/** A run mark beside the rows, and its gap, when the runs share no card. */
	mark: 3.6,
	/** The pot tag: two pots of six characters under the total. */
	potW: 26,
	potH: 5.9,
	statsRow: 6.4,
	noteBand: 14,
	/** The air around the to-act callout in its room. */
	calloutAir: 0.4,
	/** The most a seat's callout room may be from the seat's own room. */
	calloutReach: 6,
	/**
	 * How much of the seat's room the callout's room lies beside, level
	 * with it or before it, at least.
	 */
	calloutShare: 4,
	/**
	 * The sizes a wide amount's extra room is worked out at (`roomFor` in
	 * `render.ts`): the chip's radius and the Amount, Bet and Label levels as
	 * they were before the parts were made smaller. They are kept apart from
	 * `SIZE` and `TYPE` on purpose: a hand whose bet or pot is wider than the
	 * usual room gets the room it had, so its unit and every seat and bet
	 * stand where they stood, and changing a drawn size moves no layout.
	 */
	chipR: 1.6,
	amountType: 3,
	betType: 2.5,
	labelType: 1.9,
} as const;

/** How much taller the board of a hand run twice is than its room for one row. */
const SECOND_ROW = SIZE.boardH + SIZE.boardGap;

export interface SeatSlot {
	plate: Rect;
	cards: [Rect, Rect];
	/** Centre of the action tag, which hangs on the plate's bottom edge. */
	tag: Point;
	/** Centre of the bet marker. */
	bet: Point;
	/** Centre of the dealer button, on the plate corner nearest the felt. */
	button: Point;
	/** Plate, cards and tag together, as drawn. */
	footprint: Rect;
	/** The room kept for the seat, which no other part's room touches. */
	room: Rect;
	/** The room kept for the seat's bet marker, around `bet`. */
	betRoom: Rect;
	/**
	 * Only when the layout was asked for callouts (`LayoutInput.callout`),
	 * which `render` does for every hand with a seat to act on some step:
	 * the room kept for the to-act callout beside the seat, towards the
	 * centre of the table, and the arrangement that has room there. It
	 * touches no other part's room, but may touch another seat's callout
	 * room: only one seat is to act at a time.
	 */
	callout?: { room: Rect; form: CalloutForm };
}

/**
 * The to-act callout's arrangements: three columns, or two, which take a
 * third row.
 */
export type CalloutForm = "wide" | "narrow";

export interface TableLayout {
	/** The unit every size is a multiple of, in px. */
	u: number;
	width: number;
	height: number;
	centre: Point;
	/** Outer edge of the table, a stadium. The felt is this inset by the rail. */
	table: Rect;
	railWidth: number;
	/** Seat slots, clockwise from the bottom centre. */
	seats: SeatSlot[];
	/**
	 * The five board slots, left to right. In a hand run twice these are the
	 * first run's: the slots both runs share at mid-height, the rest in the
	 * upper row.
	 */
	board: Rect[];
	/** Only for a hand run twice (see `LayoutInput.runs`). */
	runs?: {
		/**
		 * The second run's five slots: the shared ones are the first run's, the
		 * rest are in the lower row.
		 */
		board: Rect[];
		/** Top of the one row the board is before it parts into two. */
		row: number;
		/** The run marks of the upper and the lower row. */
		marks: [Rect, Rect];
	};
	/** Centre of the bottom edge of the pot tag; the tag grows upwards. */
	pot: Point;
	/** The rooms kept for the board, with its run marks, and for the pot tag. */
	rooms: { board: Rect; pot: Rect };
	/** Band above the table for the stats strip, when stats are shown. */
	stats: Rect | null;
	/** Band below the table for the note, when the hand has notes. */
	note: Rect | null;
	/** Whether every part found room without touching another. */
	fits: boolean;
}

export interface LayoutInput {
	width: number;
	height: number;
	/** Number of occupied seats, 2 to 9. */
	seats: number;
	/** Rows of stats to leave room for above the table. */
	statRows?: number;
	/** Whether to leave room for a note below the table. */
	note?: boolean;
	/**
	 * Room to keep for a bet marker, in `u`, when the hand's widest bet needs
	 * more than `ROOM.betW`.
	 */
	betW?: number;
	/** The same for the pot tag, when it needs more than `ROOM.potW`. */
	potW?: number;
	/**
	 * Set for a hand run twice, with how many board cards both runs share.
	 * The centre block then has room for a row of cards for each run, and for
	 * the run marks beside the rows when the runs share no card.
	 */
	runs?: { shared: number };
	/**
	 * Set to keep room for the to-act callout beside every seat: the size of
	 * its room, in `u`, in each arrangement. Each seat takes the wide one
	 * where it has room, else the narrow one, and the unit shrinks until
	 * every seat has one or the other.
	 */
	callout?: Record<CalloutForm, { w: number; h: number }>;
}

const rect = (cx: number, cy: number, w: number, h: number): Rect => ({
	x: cx - w / 2,
	y: cy - h / 2,
	w,
	h,
});

export function overlaps(a: Rect, b: Rect, gap = 0): boolean {
	return (
		a.x < b.x + b.w + gap &&
		b.x < a.x + a.w + gap &&
		a.y < b.y + b.h + gap &&
		b.y < a.y + a.h + gap
	);
}

/**
 * A point on a stadium-shaped ring with half extents `rx` and `ry`, at the
 * fraction `f` of its length, starting at the bottom centre and going
 * clockwise (left first). Returns the point relative to the centre and the
 * unit normal pointing into the ring.
 */
export function ringPoint(rx: number, ry: number, f: number) {
	const r = Math.min(rx, ry);
	const ax = rx - r;
	const ay = ry - r;
	const quarter = (Math.PI * r) / 2;
	const lengths = [
		ax,
		quarter,
		2 * ay,
		quarter,
		2 * ax,
		quarter,
		2 * ay,
		quarter,
		ax,
	];
	const total = lengths.reduce((a, b) => a + b, 0);
	let d = (((f % 1) + 1) % 1) * total;
	let part = 0;
	while (part < lengths.length - 1 && d > lengths[part]) d -= lengths[part++];
	const t = d / r;
	const [sin, cos] = [Math.sin(t), Math.cos(t)];
	switch (part) {
		case 0:
			return { x: -d, y: ry, nx: 0, ny: -1, length: total };
		case 1:
			return {
				x: -ax - r * sin,
				y: ay + r * cos,
				nx: sin,
				ny: -cos,
				length: total,
			};
		case 2:
			return { x: -rx, y: ay - d, nx: 1, ny: 0, length: total };
		case 3:
			return {
				x: -ax - r * cos,
				y: -ay - r * sin,
				nx: cos,
				ny: sin,
				length: total,
			};
		case 4:
			return { x: -ax + d, y: -ry, nx: 0, ny: 1, length: total };
		case 5:
			return {
				x: ax + r * sin,
				y: -ay - r * cos,
				nx: -sin,
				ny: cos,
				length: total,
			};
		case 6:
			return { x: rx, y: -ay + d, nx: -1, ny: 0, length: total };
		case 7:
			return {
				x: ax + r * cos,
				y: ay + r * sin,
				nx: -cos,
				ny: -sin,
				length: total,
			};
		default:
			return { x: ax - d, y: ry, nx: 0, ny: -1, length: total };
	}
}

function place(input: LayoutInput, u: number): TableLayout {
	const { width, height, seats: count, runs } = input;
	const S = SIZE;
	const R = ROOM;
	const betW = Math.max(R.betW, input.betW ?? 0);
	const potW = Math.max(R.potW, input.potW ?? 0);
	const top = (input.statRows ?? 0) * R.statsRow * u;
	const bottom = input.note ? R.noteBand * u : 0;
	const areaH = height - top - bottom;
	const centre = { x: width / 2, y: top + areaH / 2 };

	// A seat's footprint: cards above the plate, tag hanging below it. It is
	// drawn in the middle of the seat's room.
	const above = S.plateH / 2 + S.holeShow;
	const below = S.plateH / 2 + S.tagDrop + S.tagH / 2;
	const footH = (above + below) * u;
	const plateDrop = ((above - below) / 2) * u;

	// The ring the seats sit on: as wide and as tall as their rooms allow.
	const roomH = R.seatH * u;
	let rx = Math.max(u, width / 2 - (S.margin + R.seatW / 2) * u);
	let ry = Math.max(u, areaH / 2 - S.margin * u - roomH / 2);
	ry = Math.min(ry, rx * 1.85);
	rx = Math.min(rx, ry * 2.3);

	// The centre block: the pot tag, a gap, then the board, one row of cards
	// or two in a hand run twice, stacked around the centre of the table.
	// `stacked` gives the bottom of the pot tag and the top of the rows for a
	// tag and rows of the given heights. The rooms are stacked the same way
	// around the same centre, so what is drawn is in the middle of its room.
	const stacked = (potH: number, rowsH: number) => {
		const blockTop = centre.y - ((potH + S.potGap + rowsH) / 2) * u;
		return { pot: blockTop + potH * u, rows: blockTop + (potH + S.potGap) * u };
	};
	const rowStep = SECOND_ROW * u;
	const drawn = stacked(
		S.potH + S.sidePotsH,
		S.boardH + (runs ? SECOND_ROW : 0),
	);
	// A hand run twice: the one row is half a row below the top of the two it
	// parts into. The pot tag stays above the upper row for the whole hand.
	const blockTop = drawn.rows;
	const boardTop = runs ? blockTop + rowStep / 2 : blockTop;
	const boardW = (5 * S.boardW + 4 * S.boardGap) * u;
	const board = Array.from({ length: 5 }, (_, i) => ({
		x: centre.x - boardW / 2 + i * (S.boardW + S.boardGap) * u,
		y: runs && i >= runs.shared ? blockTop : boardTop,
		w: S.boardW * u,
		h: S.boardH * u,
	}));
	// A run mark stands before its run's first own card, towards the row's
	// outer edge, where it clears the shared cards at mid-height. With no
	// shared card it is outside the rows, which then need room at their sides.
	const markAt = (y: number): Rect => ({
		x: board[Math.min(runs?.shared ?? 0, 4)].x - (S.boardGap + S.mark) * u,
		y,
		w: S.mark * u,
		h: S.mark * u,
	});
	const markInset = 1.6 * u;
	const pot = { x: centre.x, y: drawn.pot };
	// The rooms of the board and of the pot tag, which seats and bets keep
	// clear of. The room of one row starts 1.5u above the centre.
	const markRoom = runs?.shared === 0 ? R.mark * u : 0;
	const rowTop = centre.y - 1.5 * u;
	const rowsTop = runs ? rowTop - (R.secondRow * u) / 2 : rowTop;
	const boardBlock: Rect = {
		x: centre.x - (R.boardW * u) / 2 - markRoom,
		y: rowsTop,
		w: R.boardW * u + 2 * markRoom,
		h: (runs ? R.secondRow * u : 0) + R.boardH * u,
	};
	const potBlock = rect(
		centre.x,
		rowsTop - S.potGap * u - (R.potH * u) / 2,
		potW * u,
		R.potH * u,
	);

	const slotAt = (f: number): SeatSlot => {
		const p = ringPoint(rx, ry, f);
		const cx = centre.x + p.x;
		const cy = centre.y + p.y;
		const plate = rect(cx, cy + plateDrop, S.plateW * u, S.plateH * u);
		const cardsW = (2 * S.holeW + S.holeGap) * u;
		const cardY = plate.y - S.holeShow * u;
		const card = (i: number): Rect => ({
			x: cx - cardsW / 2 + i * (S.holeW + S.holeGap) * u,
			y: cardY,
			w: S.holeW * u,
			h: S.holeH * u,
		});
		// The bet marker's room sits just clear of the seat's, towards the felt.
		const reach = Math.min(
			(((R.seatW + betW) / 2 + 1) * u) / Math.max(Math.abs(p.nx), 1e-6),
			(roomH / 2 + (R.betH / 2 + 1) * u) / Math.max(Math.abs(p.ny), 1e-6),
		);
		const side = p.nx < -0.2 ? -1 : 1;
		const corner = p.ny > 0.5 ? plate.y + plate.h : plate.y;
		const bet = { x: cx + p.nx * reach, y: cy + p.ny * reach };
		return {
			plate,
			cards: [card(0), card(1)],
			tag: { x: cx, y: plate.y + plate.h + S.tagDrop * u },
			bet,
			// Its middle is 0.75u inside the plate's side, so the button stays
			// inside the seat's room.
			button: { x: cx + side * (plate.w / 2 - 0.75 * u), y: corner },
			footprint: rect(cx, cy, S.plateW * u, footH),
			room: rect(cx, cy, R.seatW * u, roomH),
			betRoom: rect(bet.x, bet.y, betW * u, R.betH * u),
		};
	};
	const betRect = (slot: SeatSlot) => slot.betRoom;
	const hitsBlock = (slot: SeatSlot) =>
		overlaps(betRect(slot), boardBlock, 0.5 * u) ||
		overlaps(betRect(slot), potBlock, 0.5 * u);

	const seats = Array.from({ length: count }, (_, k) => {
		const f = k / count;
		let slot = slotAt(f);
		const p = ringPoint(rx, ry, f);
		// A seat beside the board has no room for its bet: slide it along the
		// ring, away from the board's row, until the bet clears.
		if (Math.abs(p.nx) > 0.7 && hitsBlock(slot)) {
			const up = p.y <= 0 ? 1 : -1;
			const step = ((f < 0.5 ? up : -up) * 0.5 * u) / p.length;
			for (let i = 1; i <= 80 && hitsBlock(slot); i++)
				slot = slotAt(f + i * step);
		}
		return slot;
	});

	const area: Rect = { x: 0, y: top, w: width, h: areaH };
	const inside = (r: Rect) =>
		r.x >= area.x - 0.01 &&
		r.y >= area.y - 0.01 &&
		r.x + r.w <= area.x + area.w + 0.01 &&
		r.y + r.h <= area.y + area.h + 0.01;
	const fits = seats.every(
		(a, i) =>
			inside(a.room) &&
			!hitsBlock(a) &&
			!overlaps(a.room, boardBlock, 0.5 * u) &&
			seats.every(
				(b, j) =>
					i === j ||
					(!overlaps(a.room, b.room, 0.4 * u) &&
						!overlaps(betRect(a), b.room, 0.3 * u) &&
						!overlaps(betRect(a), betRect(b), 0.3 * u)),
			),
	);

	// The callouts' rooms, for a layout that keeps them. A seat whose callout
	// has no room makes the layout not fit, so the unit shrinks.
	let calloutsFit = true;
	if (input.callout && fits) {
		const avoid = [
			...seats.flatMap((s) => [s.room, s.betRoom]),
			boardBlock,
			// The pot tag grows down to the board: the strip between them too.
			{ ...potBlock, h: boardBlock.y - potBlock.y },
		];
		for (const seat of seats) {
			const found = calloutRoom(seat, centre, area, avoid, input.callout, u);
			if (!found) {
				calloutsFit = false;
				break;
			}
			seat.callout = found;
		}
	}

	const tableW = 2 * rx + 4 * u;
	const tableH = 2 * ry + 3 * u;
	return {
		u,
		width,
		height,
		centre,
		table: rect(centre.x, centre.y, tableW, tableH),
		railWidth: 2 * u,
		seats,
		board,
		...(runs && {
			runs: {
				board: board.map((slot, i) =>
					i < runs.shared ? slot : { ...slot, y: blockTop + rowStep },
				),
				row: boardTop,
				marks: [
					markAt(blockTop + markInset),
					markAt(blockTop + rowStep + (S.boardH - S.mark) * u - markInset),
				],
			},
		}),
		pot,
		rooms: { board: boardBlock, pot: potBlock },
		stats: top ? { x: 0, y: 0, w: width, h: top } : null,
		note: bottom ? { x: 0, y: height - bottom, w: width, h: bottom } : null,
		fits: fits && calloutsFit,
	};
}

/**
 * The room for a seat's to-act callout: of the spots beside the seat that
 * are towards the centre of the table, no further than `ROOM.calloutReach`
 * from the seat's room, inside the table's area and touching no room in
 * `avoid`, and level with the seat or over it by `ROOM.calloutShare`, the
 * nearest to the seat in the wide arrangement, or else in the narrow one.
 * Nearest counts the gap between the two rooms, and 4u more for a spot
 * beside the seat than for one straight towards the centre. Spots are tried
 * a unit apart, measured from the middle of the seat's room. Null when
 * there is none.
 */
function calloutRoom(
	seat: SeatSlot,
	centre: Point,
	area: Rect,
	avoid: Rect[],
	sizes: Record<CalloutForm, { w: number; h: number }>,
	u: number,
): { room: Rect; form: CalloutForm } | null {
	const sx = seat.room.x + seat.room.w / 2;
	const sy = seat.room.y + seat.room.h / 2;
	const [ix, iy] = [centre.x - sx, centre.y - sy];
	const inward = Math.hypot(ix, iy) || 1;
	const reach = ROOM.calloutReach;
	let best: { room: Rect; form: CalloutForm; score: number } | null = null;
	for (const form of ["wide", "narrow"] as const) {
		const { w, h } = sizes[form];
		const spanX = Math.ceil((w + seat.room.w / u) / 2 + reach);
		const spanY = Math.ceil((h + seat.room.h / u) / 2 + reach);
		for (let dx = -spanX; dx <= spanX; dx++)
			for (let dy = -spanY; dy <= spanY; dy++) {
				// Towards the centre: the spot's middle is on the centre's side.
				const along = (dx * ix + dy * iy) / inward;
				if (along <= 0) continue;
				// Beside the seat and level with it, or before it and over it,
				// by `ROOM.calloutShare` at least, so that it reads as the seat's
				// and not a neighbour's: never off a corner.
				const share = ROOM.calloutShare;
				const level = Math.abs(dy) <= (h + seat.room.h / u) / 2 - share;
				const over = Math.abs(dx) <= (w + seat.room.w / u) / 2 - share;
				if (!level && !over) continue;
				// How far its room is from the seat's, and how far off the line
				// to the centre it is: straight towards the centre costs nothing,
				// beside the seat costs as much as 4u further away.
				const gapX = Math.max(0, Math.abs(dx) - (w + seat.room.w / u) / 2);
				const gapY = Math.max(0, Math.abs(dy) - (h + seat.room.h / u) / 2);
				const gap = Math.hypot(gapX, gapY);
				if (gap > reach) continue;
				// The narrow arrangement only where the wide one has no spot.
				const score =
					gap +
					4 * (1 - along / Math.hypot(dx, dy)) +
					(form === "narrow" ? 100 : 0);
				if (best && score >= best.score - 1e-9) continue;
				const room = rect(sx + dx * u, sy + dy * u, w * u, h * u);
				const inside =
					room.x >= area.x &&
					room.y >= area.y &&
					room.x + room.w <= area.x + area.w &&
					room.y + room.h <= area.y + area.h;
				if (!inside || avoid.some((other) => overlaps(room, other, 0.3 * u)))
					continue;
				best = { room, form, score };
			}
	}
	return best && { room: best.room, form: best.form };
}

/**
 * The largest unit worth trying for a canvas of this size: the table's height
 * (60u and the bands) fills the canvas, or the rooms of two facing seats and
 * their bets (66u) fill its width. The room for the second row of a hand run
 * twice counts as a band.
 */
export function baseUnit(width: number, height: number, bands = 0): number {
	return Math.min(width / 66, height / (60 + bands));
}

/**
 * Lays the table out for a canvas of any shape. Seats go around a stadium
 * ring, clockwise from the bottom centre and evenly spaced along it. The
 * unit is as large as the canvas allows: it starts at its largest and
 * shrinks 3% at a time until no part's room (`ROOM`) touches another's.
 * Wider bet markers or a wider pot tag (`betW`, `potW`) take their room the
 * same way, and so does the to-act callout beside every seat (`callout`).
 */
export function layoutTable(input: LayoutInput): TableLayout {
	// A layout with callouts searches every seat's surroundings, which is
	// too slow to do on every frame; the same input always gives the same
	// layout, so the last few are kept.
	if (!input.callout) return search(input);
	const key = JSON.stringify(input);
	const kept = laidOut.get(key);
	if (kept) return kept;
	const layout = search(input);
	laidOut.set(key, layout);
	if (laidOut.size > 32) laidOut.delete(laidOut.keys().next().value as string);
	return layout;
}
const laidOut = new Map<string, TableLayout>();

function search(input: LayoutInput): TableLayout {
	const bands =
		(input.statRows ?? 0) * ROOM.statsRow + (input.note ? ROOM.noteBand : 0);
	const u = baseUnit(
		input.width,
		input.height,
		input.runs ? bands + ROOM.secondRow : bands,
	);
	let layout = place(input, u);
	for (let i = 1; i <= 30 && !layout.fits; i++)
		layout = place(input, u * 0.97 ** i);
	return layout;
}
