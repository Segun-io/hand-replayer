import {
	formatAmount,
	formatRatio,
	type HandRecord,
	stats,
} from "@hand-replayer/engine";
import { describe, expect, it } from "vitest";
import { drawn, type Mark, within } from "../test/drawn";
import { crowdedHand } from "../test/hands";
import {
	finalTable,
	fixtures,
	headsUpCash,
	nineHanded,
	sidePotShowdown,
} from "./fixtures";
import { overlaps, ROOM, SIZE } from "./layout";
import { layoutFor, plateForm, type RenderOptions, type Units } from "./render";
import { themes } from "./theme";
import { buildTimeline, type Scene, sceneAt, type Timeline } from "./timeline";
import { turnAt, turnCells, turnStats } from "./turn";

/**
 * The page's Stats box, as `replay-view.tsx` writes it, less "To act" and
 * "Pot": the figures the callout has to show, with `–` where one doesn't
 * apply.
 */
function pageStats(timeline: Timeline, step: number, units: Units) {
	const { record, states, frames } = timeline;
	const amount = (n: number | null | undefined) =>
		n == null ? "–" : formatAmount(n, record, units);
	const figures = stats(states, frames[step].state, record);
	return {
		EFFECTIVE: amount(figures.effectiveStack),
		SPR: formatRatio(figures.spr),
		"TO CALL": amount(figures.facing?.toCall),
		"POT ODDS": formatRatio(figures.facing?.potOdds ?? null, "percent"),
		"BET SIZE": formatRatio(figures.facing?.betPct ?? null, "percent"),
	};
}

const settledScenes = (timeline: Timeline) =>
	timeline.frames.map((frame) => sceneAt(timeline, frame.settled));

describe("the to-act figures", () => {
	it.each(fixtures)(
		"are the engine's stats for the seat to act on every step of $id",
		({ record }) => {
			const timeline = buildTimeline(record);
			const turn = turnStats(timeline);
			expect(turn.steps).toHaveLength(timeline.frames.length);
			for (const [step, frame] of timeline.frames.entries()) {
				const state = timeline.states[frame.state];
				const figures = turn.steps[step];
				if (state.toAct === null) {
					expect(figures).toBeNull();
					continue;
				}
				const engine = stats(timeline.states, frame.state, record);
				expect(figures).toEqual({
					seat: state.toAct,
					effective: engine.effectiveStack,
					spr: engine.spr,
					facing: engine.facing,
				});
			}
		},
	);

	it.each(fixtures)(
		"go with the to-act bar on $id: the step's once it has settled, the step before's while it moves",
		({ record }) => {
			const timeline = buildTimeline(record);
			const turn = turnStats(timeline);
			let shown = 0;
			for (const frame of timeline.frames) {
				for (const t of [frame.start, (frame.start + frame.settled) / 2]) {
					const scene = sceneAt(timeline, t);
					const toAct = scene.seats.find((s) => s.toAct);
					const figures = turnAt(turn, scene);
					expect(figures?.seat).toBe(toAct?.seat);
					if (figures)
						expect(figures).toBe(
							turn.steps[scene.progress >= 1 ? frame.step : frame.step - 1],
						);
				}
				const still = sceneAt(timeline, frame.settled);
				const figures = turnAt(turn, still);
				expect(figures).toBe(turn.steps[frame.step]);
				expect(figures?.seat).toBe(still.seats.find((s) => s.toAct)?.seat);
				if (figures) shown++;
			}
			// Every hand has someone to act on some step.
			expect(shown).toBeGreaterThan(0);
		},
	);
});

describe("the callout's cells", () => {
	/** Every step of these hands, in chips and in big blinds. */
	const cases = [headsUpCash, sidePotShowdown, nineHanded, finalTable].flatMap(
		(record) =>
			(["chips", "bb"] as const).map((units) => [record, units] as const),
	);

	it.each(cases)(
		"are the page's figures, written as the page writes them, less those that don't apply (%#)",
		(record: HandRecord, units: Units) => {
			const timeline = buildTimeline(record);
			const turn = turnStats(timeline);
			const seen = { facing: 0, betSize: 0, notFacing: 0 };
			for (const [step, figures] of turn.steps.entries()) {
				if (!figures) continue;
				const rows = turnCells(figures, record, units);
				const page = pageStats(timeline, step, units);
				// Every figure the callout has is the page's, and every figure of
				// the page's that applies is in the callout.
				const shown = Object.fromEntries(
					rows.flat().map((cell) => [cell.label, cell.value]),
				);
				const applies = Object.fromEntries(
					Object.entries(page).filter(([, value]) => value !== "–"),
				);
				expect(shown).toEqual(applies);
				// Depth on the first row, the price on the second.
				expect(rows[0].map((c) => c.label)).toEqual(
					["EFFECTIVE", "SPR"].filter((l) => l in applies),
				);
				if (figures.facing) {
					seen.facing++;
					expect(rows).toHaveLength(2);
					expect(rows[1].map((c) => c.label)).toEqual(
						["TO CALL", "POT ODDS", "BET SIZE"].filter((l) => l in applies),
					);
					if (figures.facing.betPct !== null) seen.betSize++;
				} else {
					seen.notFacing++;
					expect(rows).toHaveLength(1);
				}
			}
			expect(seen.facing).toBeGreaterThan(0);
			expect(seen.notFacing + seen.facing).toBeGreaterThan(1);
		},
	);

	it("write a step facing a bet in chips and in big blinds", () => {
		// Heads-up at 50/100: the big blind faces a raise to 300.
		const timeline = buildTimeline(headsUpCash);
		const turn = turnStats(timeline);
		const step = turn.steps.findIndex(
			(f) => f?.facing && f.facing.betPct !== null,
		);
		const figures = turn.steps[step];
		if (!figures) throw new Error("no step facing a bet");
		for (const units of ["chips", "bb"] as const) {
			const cells = turnCells(figures, headsUpCash, units).flat();
			const page = pageStats(timeline, step, units);
			expect(cells.map((c) => [c.label, c.value])).toEqual([
				["EFFECTIVE", page.EFFECTIVE],
				["SPR", page.SPR],
				["TO CALL", page["TO CALL"]],
				["POT ODDS", page["POT ODDS"]],
				["BET SIZE", page["BET SIZE"]],
			]);
		}
		const bb = turnCells(figures, headsUpCash, "bb").flat();
		expect(bb[0].value).toMatch(/ BB$/);
		expect(bb[2].value).toMatch(/ BB$/);
	});

	it("leave out the bet size when the only bet faced is a blind, and the price when nothing is", () => {
		const timeline = buildTimeline(sidePotShowdown);
		const turn = turnStats(timeline);
		const blind = turn.steps.find((f) => f?.facing && f.facing.betPct === null);
		const free = turn.steps.find((f) => f && !f.facing);
		if (!blind || !free) throw new Error("no such step");
		expect(
			turnCells(blind, sidePotShowdown, "chips").map((r) =>
				r.map((c) => c.label),
			),
		).toEqual([
			["EFFECTIVE", "SPR"],
			["TO CALL", "POT ODDS"],
		]);
		expect(
			turnCells(free, sidePotShowdown, "chips").map((r) =>
				r.map((c) => c.label),
			),
		).toEqual([["EFFECTIVE", "SPR"]]);
	});
});

/** The shapes the dev route draws, at the size it draws them. */
const SHAPES = [
	[1920, 1080],
	[1080, 1920],
	[1080, 1080],
	[360, 479],
] as const;
const LABELS = ["EFFECTIVE", "SPR", "TO CALL", "POT ODDS", "BET SIZE"];

/** The callout's texts and shapes on a scene: those in the to-act room. */
function calloutOf(scene: Scene, options: RenderOptions) {
	const marks = drawn(scene, options);
	const layout = layoutFor(scene, options);
	const first = Math.max(
		0,
		scene.seats.findIndex((s) => s.hero),
	);
	const slotOf = (seat: number) =>
		layout.seats[
			(scene.seats.findIndex((s) => s.seat === seat) -
				first +
				scene.seats.length) %
				scene.seats.length
		];
	return { marks, layout, slotOf };
}

describe("the callout on the table", () => {
	const hands = [
		["2 seats", headsUpCash],
		["6 seats", sidePotShowdown],
		["9 seats", nineHanded],
	] as const;

	it.each(
		hands.flatMap(([name, record]) =>
			SHAPES.map(([w, h]) => [name, w, h, record] as const),
		),
	)(
		"is drawn beside the seat to act on every step that has one, and on no other, with %s at %i x %i",
		(_, width, height, record) => {
			const timeline = buildTimeline(record);
			const turn = turnStats(timeline);
			const options: RenderOptions = {
				width,
				height,
				plates: plateForm(timeline, "chips"),
				turn,
			};
			let drawnOn = 0;
			for (const scene of settledScenes(timeline)) {
				const { marks, layout, slotOf } = calloutOf(scene, options);
				expect(layout.fits).toBe(true);
				const labels = marks.filter((m) => LABELS.includes(m.text ?? ""));
				const toAct = scene.seats.find((s) => s.toAct);
				if (!toAct) {
					expect(labels).toEqual([]);
					continue;
				}
				drawnOn++;
				const slot = slotOf(toAct.seat);
				const room = slot.callout?.room;
				if (!room) throw new Error("no callout room");
				// Its texts are the cells, in order, label over value.
				const cells = turnCells(
					turnAt(turn, scene) ?? (null as never),
					scene,
					"chips",
				).flat();
				const texts = marks
					.filter((m) => m.text !== undefined && within(m, room))
					.map((m) => m.text);
				expect(texts).toEqual(cells.flatMap((c) => [c.label, c.value]));
				// All of it is in its room, which is the seat's, clear of the plate,
				// the cards, the bet marker, the board and the pot.
				const inRoom = marks.filter((m) => within(m, room));
				expect(inRoom.length).toBeGreaterThan(texts.length);
				for (const part of [
					slot.plate,
					...slot.cards,
					slot.betRoom,
					layout.rooms.board,
					layout.rooms.pot,
				])
					expect(overlaps(room, part)).toBe(false);
				// It is towards the centre of the table from the seat.
				const mid = { x: room.x + room.w / 2, y: room.y + room.h / 2 };
				const seat = {
					x: slot.room.x + slot.room.w / 2,
					y: slot.room.y + slot.room.h / 2,
				};
				expect(
					(mid.x - seat.x) * (layout.centre.x - seat.x) +
						(mid.y - seat.y) * (layout.centre.y - seat.y),
				).toBeGreaterThan(0);
			}
			expect(drawnOn).toBeGreaterThan(2);
		},
	);

	it("points at its seat: the pointer is on the box's side towards the plate", () => {
		const timeline = buildTimeline(nineHanded);
		const turn = turnStats(timeline);
		for (const [width, height] of SHAPES) {
			const options: RenderOptions = { width, height, turn };
			for (const scene of settledScenes(timeline)) {
				const toAct = scene.seats.find((s) => s.toAct);
				if (!toAct) continue;
				const { marks, layout, slotOf } = calloutOf(scene, options);
				const slot = slotOf(toAct.seat);
				const room = slot.callout?.room;
				if (!room) throw new Error("no callout room");
				const u = layout.u;
				const shapes = marks.filter(
					(m) => m.text === undefined && within(m, room),
				);
				// The box is the plate-coloured shape as wide as the shadow
				// under it; the pointer the small one that stands out of it.
				const box = shapes.find(
					(m) => m.color === themes.dark.plate && m.w === shapes[0].w,
				);
				if (!box) throw new Error("no box");
				const pointer = shapes.find(
					(m) =>
						m.w < SIZE.calloutPointerBase * u + 1 &&
						m.h < SIZE.calloutPointerBase * u + 1 &&
						!within(m, box),
				);
				if (!pointer) throw new Error("no pointer");
				const plate = slot.plate;
				const towards =
					pointer.y + pointer.h <= box.y + 0.5 * u
						? plate.y + plate.h <= box.y
						: pointer.y >= box.y + box.h - 0.5 * u
							? plate.y >= box.y + box.h
							: pointer.x >= box.x + box.w - 0.5 * u
								? plate.x >= box.x + box.w
								: plate.x + plate.w <= box.x;
				expect(towards).toBe(true);
				// Air all round it in its room, but for half its hairline border.
				const hairline = Math.max(1, 0.12 * u);
				expect(
					within(box, room, -ROOM.calloutAir * u + hairline / 2 + 0.01),
				).toBe(true);
			}
		}
	});

	// Issue #161: the room is the hand's, kept whether or not the callout is
	// drawn, so turning it on or off moves nothing.
	it.each([2, 3, 4, 5, 6, 7, 8, 9])(
		"keeps one layout with %i seats whether it is asked for or not: the same unit, felt, seats, bets, board and callout rooms",
		(seats) => {
			for (const record of [
				crowdedHand(seats, "flop", false),
				crowdedHand(seats, "turn", true),
			]) {
				const timeline = buildTimeline(record);
				const scene = sceneAt(timeline, 0);
				for (const [width, height] of [
					...SHAPES,
					[1040, 648],
					[1280, 800],
					[360, 479],
				])
					for (const units of ["chips", "bb"] as const) {
						const options: RenderOptions = { width, height, units };
						const without = layoutFor(scene, options);
						const withIt = layoutFor(scene, {
							...options,
							turn: turnStats(timeline),
						});
						expect(withIt).toEqual(without);
						expect(without.fits).toBe(true);
						// The rooms are kept without it too, beside every seat.
						for (const seat of without.seats)
							expect(seat.callout).toBeDefined();
					}
			}
		},
	);

	it("draws nothing new when it isn't asked for", () => {
		const timeline = buildTimeline(sidePotShowdown);
		for (const scene of settledScenes(timeline)) {
			const options: RenderOptions = { width: 1920, height: 1080 };
			const without = drawn(scene, options);
			expect(drawn(scene, { ...options, turn: undefined })).toEqual(without);
			expect(
				without.filter((m: Mark) => LABELS.includes(m.text ?? "")),
			).toEqual([]);
		}
	});
});
