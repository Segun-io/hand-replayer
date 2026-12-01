import { describe, expect, it } from "vitest";
import {
	layoutTable,
	overlaps,
	type Rect,
	ROOM,
	ringPoint,
	SIZE,
	TYPE,
} from "./layout";

const shapes: [name: string, width: number, height: number][] = [
	["16:9 video", 1920, 1080],
	["9:16 video", 1080, 1920],
	["1:1 video", 1080, 1080],
	["4:3 player", 800, 600],
	["3:4 player", 600, 800],
	["phone player", 360, 560],
	["tall phone player", 360, 780],
	["wide player", 1600, 800],
	// The box the replay page gives the table at 360px, at 768px and on a
	// desktop 1440px wide, measured on the page.
	["page at 360px", 360, 479],
	["page at 768px", 768, 553],
	["page on a desktop", 1040, 648],
];
const seatCounts = [2, 3, 4, 5, 6, 7, 8, 9];
/** Room for seven-figure bets and two seven-figure pots, as `render` asks for it. */
const wideRoom = { betW: 16, potW: 34 };
const cases = shapes.flatMap(([name, width, height]) =>
	seatCounts.flatMap((seats) =>
		[false, true].flatMap((bands) =>
			[false, true].map((wide) => ({
				name,
				width,
				height,
				seats,
				bands,
				wide,
			})),
		),
	),
);

describe("layoutTable", () => {
	it.each(cases)(
		"fits $seats seats in a $name ($width x $height, bands: $bands, wide amounts: $wide)",
		({ width, height, seats, bands, wide }) => {
			const layout = layoutTable({
				width,
				height,
				seats,
				statRows: bands ? 1 : 0,
				note: bands,
				...(wide ? wideRoom : {}),
			});
			expect(layout.fits).toBe(true);
			expect(layout.seats).toHaveLength(seats);
			const u = layout.u;
			// The room of each bet marker and of the pot tag, as wide as asked.
			const betW = wide ? wideRoom.betW : ROOM.betW;
			const bet = (i: number): Rect => layout.seats[i].betRoom;
			expect(bet(0).w).toBeCloseTo(betW * u);
			expect(bet(0).h).toBeCloseTo(ROOM.betH * u);
			const potTag: Rect = {
				x: layout.pot.x - ((wide ? wideRoom.potW : ROOM.potW) * u) / 2,
				y: layout.pot.y - (SIZE.potH + SIZE.sidePotsH) * u,
				w: (wide ? wideRoom.potW : ROOM.potW) * u,
				h: (SIZE.potH + SIZE.sidePotsH) * u,
			};
			// The tag is drawn inside the room kept for it.
			expect(potTag.y).toBeGreaterThanOrEqual(layout.rooms.pot.y);
			expect(layout.rooms.pot.w).toBeCloseTo(potTag.w);
			const top = layout.stats?.h ?? 0;
			const bottom = height - (layout.note?.h ?? 0);
			for (const [i, seat] of layout.seats.entries()) {
				// What is drawn of a seat is in the middle of its room, with air
				// on every side, and the plate, cards and tag are inside it.
				expect(seat.footprint.x - seat.room.x).toBeCloseTo(0.75 * u);
				expect(seat.footprint.y - seat.room.y).toBeCloseTo(0.25 * u);
				expect(seat.room.w).toBeCloseTo(ROOM.seatW * u);
				expect(seat.room.h).toBeCloseTo(ROOM.seatH * u);
				expect(seat.footprint.w).toBeCloseTo(SIZE.plateW * u);
				expect(seat.footprint.h).toBeCloseTo(14.3 * u);
				expect(seat.cards[0].y).toBeCloseTo(seat.footprint.y);
				expect(seat.tag.y + (SIZE.tagH * u) / 2).toBeCloseTo(
					seat.footprint.y + seat.footprint.h,
				);
				// The rooms keep clear of each other and of the canvas edge.
				expect(seat.room.x).toBeGreaterThanOrEqual(1.5 * u - 0.01);
				expect(seat.room.x + seat.room.w).toBeLessThanOrEqual(
					width - 1.5 * u + 0.01,
				);
				for (let j = 0; j < i; j++) {
					expect(overlaps(seat.room, layout.seats[j].room)).toBe(false);
					expect(overlaps(bet(i), layout.seats[j].room)).toBe(false);
					expect(overlaps(bet(j), seat.room)).toBe(false);
				}
				expect(overlaps(seat.room, layout.rooms.board)).toBe(false);
				expect(overlaps(bet(i), layout.rooms.board)).toBe(false);
				expect(overlaps(bet(i), layout.rooms.pot)).toBe(false);
				// The dealer button stays in the seat's room.
				expect(
					Math.abs(seat.button.x - (seat.room.x + seat.room.w / 2)) +
						SIZE.buttonR * u,
				).toBeLessThanOrEqual(seat.room.w / 2);
				// Inside the canvas, clear of the overlay bands.
				expect(seat.footprint.x).toBeGreaterThanOrEqual(0);
				expect(seat.footprint.x + seat.footprint.w).toBeLessThanOrEqual(width);
				expect(seat.footprint.y).toBeGreaterThanOrEqual(top);
				expect(seat.footprint.y + seat.footprint.h).toBeLessThanOrEqual(bottom);
				for (const card of layout.board) {
					expect(overlaps(seat.footprint, card)).toBe(false);
					expect(overlaps(bet(i), card)).toBe(false);
				}
				expect(overlaps(bet(i), potTag)).toBe(false);
				// A marker never reaches back over its own plate.
				expect(overlaps(bet(i), seat.plate)).toBe(false);
				for (let j = 0; j < i; j++) {
					expect(overlaps(seat.footprint, layout.seats[j].footprint)).toBe(
						false,
					);
					expect(overlaps(bet(i), bet(j))).toBe(false);
					expect(overlaps(bet(i), layout.seats[j].footprint)).toBe(false);
					expect(overlaps(bet(j), seat.footprint)).toBe(false);
				}
			}
		},
	);

	it("puts the first seat at the bottom centre and goes clockwise", () => {
		const layout = layoutTable({ width: 1920, height: 1080, seats: 6 });
		const centres = layout.seats.map((s) => ({
			x: s.plate.x + s.plate.w / 2,
			y: s.plate.y + s.plate.h / 2,
		}));
		expect(centres[0].x).toBeCloseTo(960);
		for (const c of centres.slice(1)) expect(c.y).toBeLessThan(centres[0].y);
		// Clockwise on screen: left of the hero first, then over the top.
		expect(centres[1].x).toBeLessThan(centres[0].x);
		expect(centres[3].y).toBeLessThan(centres[1].y);
		expect(centres[5].x).toBeGreaterThan(centres[0].x);
		// Mirror seats are level with each other.
		expect(centres[1].y).toBeCloseTo(centres[5].y);
		expect(centres[2].y).toBeCloseTo(centres[4].y);
	});

	it("makes the unit as large as the canvas allows", () => {
		// Wide: the table's 60u of height fill the canvas.
		expect(layoutTable({ width: 1920, height: 1080, seats: 2 }).u).toBe(18);
		// Upright: the rooms of two facing seats and their bets fill the width.
		expect(layoutTable({ width: 1080, height: 1920, seats: 2 }).u).toBeCloseTo(
			1080 / 66,
		);
		// More seats leave less room for each.
		const six = layoutTable({ width: 1080, height: 1920, seats: 6 }).u;
		const nine = layoutTable({ width: 1080, height: 1920, seats: 9 }).u;
		expect(nine).toBeLessThan(six);
	});

	it("keeps every text at its floor on the smallest ordinary table: nine seats on a phone", () => {
		// The page at 360px, and a 9:16 video shown a third of its size.
		const page = layoutTable({ width: 360, height: 479, seats: 9 }).u;
		const video = layoutTable({ width: 1080, height: 1920, seats: 9 }).u / 3;
		expect(page).toBeCloseTo(4.27, 2);
		expect(video).toBeCloseTo(4.27, 2);
		// Fewer seats are never drawn smaller than nine.
		for (const seats of seatCounts)
			expect(
				layoutTable({ width: 360, height: 479, seats }).u,
			).toBeGreaterThanOrEqual(page);
		for (const u of [page, video]) {
			// Names and notes, in mixed case: 10px.
			expect(TYPE.name * u).toBeGreaterThanOrEqual(10);
			// Capitals and figures: 8px. No level is smaller than the label's.
			for (const size of Object.values(TYPE))
				expect(size * u).toBeGreaterThanOrEqual(8);
		}
		expect(Math.min(...Object.values(TYPE))).toBe(TYPE.label);
		expect(TYPE.label).toBe(1.9);
		// A card's rank is larger than any of them.
		expect(0.6 * SIZE.holeShow).toBeGreaterThan(TYPE.amount);
	});

	it("draws every part smaller than the room it is given", () => {
		const footprint =
			SIZE.plateH + SIZE.holeShow + SIZE.tagDrop + SIZE.tagH / 2;
		expect(footprint).toBeCloseTo(14.3);
		expect(SIZE.plateW).toBeLessThan(ROOM.seatW);
		expect(footprint).toBeLessThan(ROOM.seatH);
		// A bet marker: chip, gap and tag are no taller than its room, and a
		// chip's shadow (0.25u) still fits under it.
		expect(SIZE.betH).toBeLessThan(ROOM.betH);
		expect(2 * SIZE.chipR + 2 * 0.25).toBeLessThanOrEqual(ROOM.betH);
		expect(5 * SIZE.boardW + 4 * SIZE.boardGap).toBeLessThan(ROOM.boardW);
		expect(SIZE.boardH).toBeLessThan(ROOM.boardH);
		expect(SIZE.boardH + SIZE.boardGap).toBeLessThan(ROOM.secondRow);
		expect(SIZE.boardGap + SIZE.mark).toBeLessThan(ROOM.mark);
		expect(SIZE.potH + SIZE.sidePotsH).toBeLessThan(ROOM.potH);
		// Three lines of a note and its padding, in the note band.
		expect(3 * SIZE.noteLine + 3).toBeLessThan(ROOM.noteBand);
		// The two cards of a hand stand on their plate.
		expect(2 * SIZE.holeW + SIZE.holeGap).toBeLessThan(SIZE.plateW);
		// Issue #161: the hole cards are larger than the 5.4u by 7.6u they
		// were, against a plate of the same size, in a card's shape, and as
		// much of each hides behind the plate as did.
		expect(SIZE.holeW).toBeGreaterThan(5.4);
		expect(SIZE.holeH).toBeGreaterThan(7.6);
		expect(SIZE.plateW).toBe(18.5);
		expect(SIZE.holeW / SIZE.holeH).toBeCloseTo(5.4 / 7.6, 2);
		expect(SIZE.holeH - SIZE.holeShow).toBeCloseTo(7.6 - 4.9);
	});

	it("gives wider amounts their room by drawing the parts smaller, never by overlapping", () => {
		const square = { width: 1080, height: 1080, seats: 8 };
		const usual = layoutTable(square);
		expect(layoutTable({ ...square, ...wideRoom }).u).toBeLessThan(usual.u);
		// Asking for no more than the usual room changes nothing.
		expect(layoutTable({ ...square, betW: 11, potW: 20 })).toEqual(usual);
	});

	it("leaves a band for stats and a band for the note only when asked", () => {
		const plain = layoutTable({ width: 1080, height: 1920, seats: 6 });
		expect(plain.stats).toBeNull();
		expect(plain.note).toBeNull();
		const full = layoutTable({
			width: 1080,
			height: 1920,
			seats: 6,
			statRows: 2,
			note: true,
		});
		expect(full.stats).toMatchObject({ y: 0, h: 2 * ROOM.statsRow * full.u });
		expect(full.note?.y).toBeCloseTo(1920 - ROOM.noteBand * full.u);
	});
});

describe("a hand run twice", () => {
	const sizes = shapes.flatMap(([name, width, height]) =>
		seatCounts.flatMap((seats) =>
			[0, 3, 4].flatMap((shared) =>
				[false, true].map((bands) => ({
					name,
					width,
					height,
					seats,
					shared,
					bands,
				})),
			),
		),
	);

	it.each(sizes)(
		"fits two rows for $seats seats in a $name ($shared shared cards, bands: $bands)",
		({ width, height, seats, shared, bands }) => {
			const layout = layoutTable({
				width,
				height,
				seats,
				statRows: bands ? 1 : 0,
				note: bands,
				runs: { shared },
			});
			expect(layout.fits).toBe(true);
			const { u, runs } = layout;
			if (!runs) throw new Error("No room for the second run");
			const bet = (i: number): Rect => layout.seats[i].betRoom;
			const potTag: Rect = {
				x: layout.pot.x - (ROOM.potW * u) / 2,
				y: layout.pot.y - (SIZE.potH + SIZE.sidePotsH) * u,
				w: ROOM.potW * u,
				h: (SIZE.potH + SIZE.sidePotsH) * u,
			};
			const own = [...layout.board.slice(shared), ...runs.board.slice(shared)];
			const parts = [...layout.board.slice(0, shared), ...own, ...runs.marks];
			// The shared slots are one set, at mid-height between the two rows.
			for (let i = 0; i < shared; i++) {
				expect(runs.board[i]).toEqual(layout.board[i]);
				expect(layout.board[i].y).toBeCloseTo(runs.row);
			}
			for (let i = shared; i < 5; i++) {
				expect(runs.row - layout.board[i].y).toBeCloseTo(4.9 * u);
				expect(runs.board[i].y - runs.row).toBeCloseTo(4.9 * u);
				expect(runs.board[i].x).toBe(layout.board[i].x);
			}
			// Before the rows part, the board is where a hand with one board has it.
			const once = layoutTable({ width, height, seats: 2 });
			expect(runs.row - layout.centre.y).toBeCloseTo(
				((once.board[0].y - once.centre.y) / once.u) * u,
			);
			// Both rows and the marks are inside the board's room, and the pot
			// tag above them inside its own, down to the board's.
			for (const part of parts) {
				const room = layout.rooms.board;
				expect(part.x).toBeGreaterThanOrEqual(room.x);
				expect(part.x + part.w).toBeLessThanOrEqual(room.x + room.w + 0.01);
				expect(part.y).toBeGreaterThanOrEqual(room.y);
				expect(part.y + part.h).toBeLessThanOrEqual(room.y + room.h + 0.01);
			}
			expect(potTag.y).toBeGreaterThanOrEqual(layout.rooms.pot.y);
			expect(layout.pot.y).toBeLessThanOrEqual(layout.rooms.board.y);
			// No card, slot or mark touches another, the pot tag, a seat or a bet.
			for (const [i, a] of parts.entries()) {
				expect(overlaps(a, potTag)).toBe(false);
				for (const b of parts.slice(i + 1)) expect(overlaps(a, b)).toBe(false);
				for (const [k, seat] of layout.seats.entries()) {
					expect(overlaps(a, seat.room)).toBe(false);
					expect(overlaps(a, bet(k))).toBe(false);
				}
			}
			// The seats are placed as in any layout.
			const top = layout.stats?.h ?? 0;
			const bottom = height - (layout.note?.h ?? 0);
			for (const [i, seat] of layout.seats.entries()) {
				expect(seat.footprint.x).toBeGreaterThanOrEqual(0);
				expect(seat.footprint.x + seat.footprint.w).toBeLessThanOrEqual(width);
				expect(seat.footprint.y).toBeGreaterThanOrEqual(top);
				expect(seat.footprint.y + seat.footprint.h).toBeLessThanOrEqual(bottom);
				expect(overlaps(bet(i), potTag)).toBe(false);
				expect(overlaps(bet(i), seat.plate)).toBe(false);
				for (let j = 0; j < i; j++) {
					expect(overlaps(seat.footprint, layout.seats[j].footprint)).toBe(
						false,
					);
					expect(overlaps(bet(i), bet(j))).toBe(false);
					expect(overlaps(bet(i), layout.seats[j].footprint)).toBe(false);
					expect(overlaps(bet(j), seat.footprint)).toBe(false);
				}
			}
		},
	);

	it("starts from a unit that fits the taller centre block", () => {
		// 16:9 video: the table's height, with a room 10.8u taller than for one
		// row, fills it.
		expect(
			layoutTable({ width: 1920, height: 1080, seats: 6, runs: { shared: 3 } })
				.u,
		).toBeCloseTo(1080 / 70.8);
		// 9:16 video, heads-up: the width still sets the unit, as with one board.
		expect(
			layoutTable({ width: 1080, height: 1920, seats: 2, runs: { shared: 0 } })
				.u,
		).toBeCloseTo(1080 / 66);
	});

	it("leaves a hand with one board without the second row", () => {
		expect(
			layoutTable({ width: 1920, height: 1080, seats: 6 }),
		).not.toHaveProperty("runs");
	});
});

describe("ringPoint", () => {
	it("starts at the bottom and goes left, up, right", () => {
		expect(ringPoint(40, 20, 0)).toMatchObject({ x: -0, y: 20, ny: -1 });
		expect(ringPoint(40, 20, 0.25).x).toBeCloseTo(-40);
		expect(ringPoint(40, 20, 0.5)).toMatchObject({ y: -20, ny: 1 });
		expect(ringPoint(40, 20, 0.5).x).toBeCloseTo(0);
		expect(ringPoint(40, 20, 0.75).x).toBeCloseTo(40);
		expect(ringPoint(20, 40, 0.25)).toMatchObject({ x: -20, nx: 1 });
	});
});
