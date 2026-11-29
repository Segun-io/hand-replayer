export interface Point {
	x: number;
	y: number;
}

/** A rectangle by its top-left corner. */
export interface Rect extends Point {
	w: number;
	h: number;
}

/** Sizes of the table's parts, in units of `u`. */
export const SIZE = {
	plateW: 20,
	plateH: 7.5,
	holeW: 6,
	holeH: 8.4,
	/** How much of a hole card stands above the plate. */
	holeShow: 5.4,
	holeGap: 0.5,
	boardW: 7.2,
	boardH: 10,
	boardGap: 0.8,
	tagH: 2.8,
	/** How far below the plate's bottom edge the middle of the tag hangs. */
	tagDrop: 0.5,
	/** Room kept for a bet marker: chip, gap and an amount of six characters. */
	betW: 12,
	betH: 3.4,
	/** Room kept for the pot tag: two pots of six characters under the total. */
	potW: 26,
	chipR: 1.6,
	buttonR: 1.5,
	margin: 1.5,
	potH: 3.5,
	sidePotsH: 2.4,
	statsRow: 6.4,
	noteBand: 14,
	/** The side of a run mark, the square tag that names a run. */
	mark: 2.8,
} as const;

/**
 * How much taller the centre block of a hand run twice is: a second row of
 * board cards and the gap above it.
 */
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
	/** Plate, cards and tag together. */
	footprint: Rect;
}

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
	 * more than `SIZE.betW`.
	 */
	betW?: number;
	/** The same for the pot tag, when it needs more than `SIZE.potW`. */
	potW?: number;
	/**
	 * Set for a hand run twice, with how many board cards both runs share.
	 * The centre block then has room for a row of cards for each run, and for
	 * the run marks beside the rows when the runs share no card.
	 */
	runs?: { shared: number };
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
	const { width, height, seats: count } = input;
	const S = SIZE;
	const betW = Math.max(S.betW, input.betW ?? 0);
	const potW = Math.max(S.potW, input.potW ?? 0);
	const top = (input.statRows ?? 0) * S.statsRow * u;
	const bottom = input.note ? S.noteBand * u : 0;
	const areaH = height - top - bottom;
	const centre = { x: width / 2, y: top + areaH / 2 };

	// A seat's footprint: cards above the plate, tag hanging below it.
	const above = S.plateH / 2 + S.holeShow;
	const below = S.plateH / 2 + S.tagDrop + S.tagH / 2;
	const footH = (above + below) * u;
	const plateDrop = ((above - below) / 2) * u;

	let rx = Math.max(u, width / 2 - (S.margin + S.plateW / 2) * u);
	let ry = Math.max(u, areaH / 2 - S.margin * u - footH / 2);
	ry = Math.min(ry, rx * 1.85);
	rx = Math.min(rx, ry * 2.3);

	// The pot tag and the board, stacked around the centre of the table.
	const boardW = (5 * S.boardW + 4 * S.boardGap) * u;
	const boardTop = centre.y - 1.5 * u;
	const board = Array.from({ length: 5 }, (_, i) => ({
		x: centre.x - boardW / 2 + i * (S.boardW + S.boardGap) * u,
		y: boardTop,
		w: S.boardW * u,
		h: S.boardH * u,
	}));
	// A hand run twice: the one row is where it always is, and the rows it
	// parts into are half a row above and below it. The pot tag stays above
	// the upper row for the whole hand.
	const { runs } = input;
	const rowStep = SECOND_ROW * u;
	const blockTop = runs ? boardTop - rowStep / 2 : boardTop;
	if (runs)
		for (const [i, slot] of board.entries())
			if (i >= runs.shared) slot.y = blockTop;
	// A run mark stands before its run's first own card, towards the row's
	// outer edge, where it clears the shared cards at mid-height. With no
	// shared card it is outside the rows, which then need room at their sides.
	const markRoom = runs?.shared === 0 ? (S.boardGap + S.mark) * u : 0;
	const markAt = (y: number): Rect => ({
		x: board[Math.min(runs?.shared ?? 0, 4)].x - (S.boardGap + S.mark) * u,
		y,
		w: S.mark * u,
		h: S.mark * u,
	});
	const markInset = 1.8 * u;
	const pot = { x: centre.x, y: blockTop - 1.1 * u };
	const boardBlock = runs
		? {
				x: board[0].x - markRoom,
				y: blockTop,
				w: boardW + 2 * markRoom,
				h: rowStep + S.boardH * u,
			}
		: { x: board[0].x, y: boardTop, w: boardW, h: S.boardH * u };
	const potBlock = rect(
		centre.x,
		pot.y - ((S.potH + S.sidePotsH) * u) / 2,
		potW * u,
		(S.potH + S.sidePotsH) * u,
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
		// The bet marker sits just clear of the footprint, towards the felt.
		const reach = Math.min(
			(((S.plateW + betW) / 2 + 1) * u) / Math.max(Math.abs(p.nx), 1e-6),
			(footH / 2 + (S.betH / 2 + 1) * u) / Math.max(Math.abs(p.ny), 1e-6),
		);
		const side = p.nx < -0.2 ? -1 : 1;
		const corner = p.ny > 0.5 ? plate.y + plate.h : plate.y;
		return {
			plate,
			cards: [card(0), card(1)],
			tag: { x: cx, y: plate.y + plate.h + S.tagDrop * u },
			bet: { x: cx + p.nx * reach, y: cy + p.ny * reach },
			button: { x: cx + side * (plate.w / 2 - 0.4 * u), y: corner },
			footprint: rect(cx, cy, S.plateW * u, footH),
		};
	};
	const betRect = (slot: SeatSlot) =>
		rect(slot.bet.x, slot.bet.y, betW * u, S.betH * u);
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
			inside(a.footprint) &&
			!hitsBlock(a) &&
			!overlaps(a.footprint, boardBlock, 0.5 * u) &&
			seats.every(
				(b, j) =>
					i === j ||
					(!overlaps(a.footprint, b.footprint, 0.4 * u) &&
						!overlaps(betRect(a), b.footprint, 0.3 * u) &&
						!overlaps(betRect(a), betRect(b), 0.3 * u)),
			),
	);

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
		stats: top ? { x: 0, y: 0, w: width, h: top } : null,
		note: bottom ? { x: 0, y: height - bottom, w: width, h: bottom } : null,
		fits,
	};
}

/**
 * The largest unit worth trying for a canvas of this size: the table's height
 * (60u and the bands) fills the canvas, or two facing seats with their bets
 * (66u) fill its width. The second row of a hand run twice counts as a band.
 */
export function baseUnit(width: number, height: number, bands = 0): number {
	return Math.min(width / 66, height / (60 + bands));
}

/**
 * Lays the table out for a canvas of any shape. Seats go around a stadium
 * ring, clockwise from the bottom centre and evenly spaced along it. The
 * parts are drawn as large as the canvas allows: the unit starts at its
 * largest and shrinks 3% at a time until nothing touches. Wider bet markers
 * or a wider pot tag (`betW`, `potW`) take their room the same way.
 */
export function layoutTable(input: LayoutInput): TableLayout {
	const bands =
		(input.statRows ?? 0) * SIZE.statsRow + (input.note ? SIZE.noteBand : 0);
	const u = baseUnit(
		input.width,
		input.height,
		input.runs ? bands + SECOND_ROW : bands,
	);
	let layout = place(input, u);
	for (let i = 1; i <= 30 && !layout.fits; i++)
		layout = place(input, u * 0.97 ** i);
	return layout;
}
