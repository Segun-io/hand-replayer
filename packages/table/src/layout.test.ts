import { describe, expect, it } from "vitest";
import { layoutTable, overlaps, type Rect, ringPoint, SIZE } from "./layout";

const shapes: [name: string, width: number, height: number][] = [
	["16:9 video", 1920, 1080],
	["9:16 video", 1080, 1920],
	["1:1 video", 1080, 1080],
	["4:3 player", 800, 600],
	["3:4 player", 600, 800],
	["phone player", 360, 560],
	["tall phone player", 360, 780],
	["wide player", 1600, 800],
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
			const betW = wide ? wideRoom.betW : SIZE.betW;
			const bet = (i: number): Rect => ({
				x: layout.seats[i].bet.x - (betW * u) / 2,
				y: layout.seats[i].bet.y - (SIZE.betH * u) / 2,
				w: betW * u,
				h: SIZE.betH * u,
			});
			const potTag: Rect = {
				x: layout.pot.x - ((wide ? wideRoom.potW : SIZE.potW) * u) / 2,
				y: layout.pot.y - (SIZE.potH + SIZE.sidePotsH) * u,
				w: (wide ? wideRoom.potW : SIZE.potW) * u,
				h: (SIZE.potH + SIZE.sidePotsH) * u,
			};
			const top = layout.stats?.h ?? 0;
			const bottom = height - (layout.note?.h ?? 0);
			for (const [i, seat] of layout.seats.entries()) {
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

	it("draws the parts as large as the canvas allows", () => {
		// Wide: the table's 60u of height fill the canvas.
		expect(layoutTable({ width: 1920, height: 1080, seats: 2 }).u).toBe(18);
		// Upright: two facing seats and their bets fill the width.
		expect(layoutTable({ width: 1080, height: 1920, seats: 2 }).u).toBeCloseTo(
			1080 / 66,
		);
		// More seats leave less room for each.
		const six = layoutTable({ width: 1080, height: 1920, seats: 6 }).u;
		const nine = layoutTable({ width: 1080, height: 1920, seats: 9 }).u;
		expect(nine).toBeLessThan(six);
		// Nine names still read on a phone: 2.5u is at least 10px at 360 wide.
		expect(
			layoutTable({ width: 360, height: 560, seats: 9 }).u * 2.5,
		).toBeGreaterThan(10);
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
		expect(full.stats).toMatchObject({ y: 0, h: 2 * SIZE.statsRow * full.u });
		expect(full.note?.y).toBeCloseTo(1920 - SIZE.noteBand * full.u);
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
