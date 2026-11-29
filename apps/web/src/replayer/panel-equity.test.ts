import type { HandRecord } from "@hand-replayer/engine";
import { validate } from "@hand-replayer/engine";
import {
	buildTimeline,
	equityInSight,
	handsTurning,
	type Scene,
	sceneAt,
	type Timeline,
} from "@hand-replayer/table";
import {
	fixtures,
	foldShows,
	foldShowsLate,
	francs,
	sidePotShowdown,
} from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import {
	equityCell,
	equityInSightOf,
	type StepEquity,
	seenAt,
	spotAt,
	turningMaskOf,
} from "./equity";

// The equity column of the page's table of players (issue #125): it shows a
// step's equity from the moment the plates do (`equityInSight`, #117), so
// neither gives away a hand the table still has face down.

const views = ["shown", "known"] as const;

/** A step's equity as `useEquity` gives it once answered, made up: even shares. */
function readyAt(timeline: Timeline, step: number): StepEquity {
	const spot = spotAt(timeline, step);
	if (!spot) return { status: "none" };
	return {
		status: "ready",
		spot,
		bySeat: Object.fromEntries(
			spot.seats.map((seat, i) => [seat, (i + 1) / (spot.seats.length + 1)]),
		),
	};
}

/** The column's cells for the scene on screen at time `t`, by seat. */
function cellsAt(timeline: Timeline, t: number, showAll: boolean) {
	const scene = sceneAt(timeline, t);
	const step = scene.step;
	const equity = readyAt(timeline, step);
	const inSight = equityInSightOf(timeline, scene, equity);
	const turning = turningMaskOf(timeline, scene);
	const settled = sceneAt(timeline, timeline.frames[step].settled);
	return Object.fromEntries(
		settled.seats.map((s) => [
			s.seat,
			equityCell(
				timeline,
				step,
				s.seat,
				s.folded,
				equity,
				showAll,
				inSight,
				turning,
			),
		]),
	);
}

/** The cells of a settled step as they were before #125, with no wait. */
function cellsUnheld(timeline: Timeline, step: number, showAll: boolean) {
	const equity = readyAt(timeline, step);
	const settled = sceneAt(timeline, timeline.frames[step].settled);
	return Object.fromEntries(
		settled.seats.map((s) => [
			s.seat,
			equityCell(timeline, step, s.seat, s.folded, equity, showAll, true, 0),
		]),
	);
}

/** Seat 5 folds before the flop and shows; the hand is all in on the turn
 * (`timeline.test.ts`, "a folded player who shows, in a hand from GGPoker"):
 * GGPoker's text turns seat 5's cards up on the award, after the hands
 * still in were shown. */
const allInLateFold: HandRecord = {
	...sidePotShowdown,
	source: {
		site: "GGPoker",
		originalHandId: "HD4600000047",
		playedAt: "2026-11-29T12:00:00.000Z",
	},
	seats: sidePotShowdown.seats.map((s) =>
		s.seat === 5 ? { ...s, cards: ["Qh", "Jh"] as [string, string] } : s,
	) as HandRecord["seats"],
	showdown: [
		...(sidePotShowdown.showdown ?? []),
		{ seat: 5, type: "show", cards: ["Qh", "Jh"] },
	],
};

/** Whether the plates carry the step's equity on `scene`. */
function platesCarry(timeline: Timeline, scene: Scene) {
	const equity = readyAt(timeline, scene.step);
	const bySeat = equity.status === "ready" ? equity.bySeat : undefined;
	return equityInSight(timeline, scene, bySeat) !== undefined;
}

const figures = (cells: Record<string, string>) =>
	Object.values(cells).filter((c) => c.endsWith("%") || c === "…");

describe("the table of players' equity", () => {
	it("has no figure while the showdown turns seat 4's hand in francs, then the plates' figures", () => {
		const timeline = buildTimeline(francs);
		const showdown = timeline.frames.find((f) => f.kind === "showdown");
		if (!showdown) throw new Error("No showdown");
		const at = (q: number) =>
			showdown.start + q * (showdown.settled - showdown.start);
		for (const q of [0, 0.3, 0.5, 0.8, 0.99]) {
			const cells = cellsAt(timeline, at(q), false);
			expect(figures(cells), `at ${q}`).toEqual([]);
			// The hand being turned has an empty cell, as a face-down one does;
			// the hero's has the dash of a step with no equity.
			expect(cells, `at ${q}`).toMatchObject({ 4: "", 5: "–" });
		}
		const settled = cellsAt(timeline, at(1), false);
		expect(figures(settled)).toHaveLength(2);
		expect(settled).toMatchObject({ 4: "33.3%", 5: "66.7%" });
		expect(cellsAt(timeline, showdown.end - 1, false)).toEqual(settled);
	});

	it("has no equity to wait for at the fold that shows in foldShows: only the hero's hand is seen and still in", () => {
		const timeline = buildTimeline(foldShows);
		const fold = timeline.frames.find((f) =>
			f.tweens.some((tw) => tw.type === "flip" && tw.seat === 2),
		);
		if (!fold) throw new Error("No fold that shows");
		// No spot: this test proves no wait, only that nothing is held for
		// a step with no equity. The wait for a fold's shown cards is the
		// GGPoker test below, and the plates' own in `render.test.ts`.
		expect(spotAt(timeline, fold.step)).toBeNull();
		const equity = readyAt(timeline, fold.step);
		expect(equity.status).toBe("none");
		for (const t of [fold.start, (fold.start + fold.settled) / 2, fold.settled])
			expect(equityInSightOf(timeline, sceneAt(timeline, t), equity)).toBe(
				true,
			);
		const settled = cellsAt(timeline, fold.settled, false);
		expect(figures(settled)).toEqual([]);
		expect(cellsAt(timeline, fold.start, false)).toEqual(settled);
	});

	it("holds the award's figures until a folded hand GGPoker shows late is face up, then shows them", () => {
		expect(validate(allInLateFold)).toEqual([]);
		const timeline = buildTimeline(allInLateFold);
		const award = timeline.frames
			.map((f) => f.kind as string)
			.lastIndexOf("award");
		expect(timeline.faceUpFrom[5]).toBe(award);
		const frame = timeline.frames[award];
		const equity = readyAt(timeline, award);
		if (equity.status !== "ready") throw new Error("No equity at the award");
		// The hands still in were shown before: a real spot, with seat 5's
		// shown cards dead in it.
		expect(equity.spot.seats.length).toBeGreaterThanOrEqual(2);
		expect(equity.spot.seats).not.toContain(5);
		const unheld = cellsUnheld(timeline, award, false);
		expect(figures(unheld).length).toBe(equity.spot.seats.length);
		// Seat 5's cards come back with the award's move, dealt face up to
		// the folded seat (`dealHole`), not turned over: they are face up
		// from the first moment they are on the table, still sliding in. So
		// the hold is the move's start, while the seat has no cards, and the
		// figures (the plates' with them) come with the cards, by the rule of
		// `handsInSight`: a sliding card face up counts as face up.
		expect(frame.tweens).toContainEqual(
			expect.objectContaining({ type: "dealHole", seat: 5 }),
		);
		const middle = (frame.start + frame.settled) / 2;
		for (const t of [frame.start, frame.start + 1, middle, frame.settled]) {
			const scene = sceneAt(timeline, t);
			expect(scene.step).toBe(award);
			const seat5 = scene.seats.find((x) => x.seat === 5);
			const up = (seat5?.cards.length ?? 0) > 0;
			expect(up, `at ${t}`).toBe(t > frame.start);
			expect(handsTurning(timeline, scene), `at ${t}`).toEqual(up ? [] : [5]);
			expect(equityInSightOf(timeline, scene, equity), `at ${t}`).toBe(up);
			expect(platesCarry(timeline, scene), `at ${t}`).toBe(up);
			const cells = cellsAt(timeline, t, false);
			if (up) {
				expect(cells, `at ${t}`).toEqual(unheld);
				continue;
			}
			expect(figures(cells), `at ${t}`).toEqual([]);
			// Seat 5 folded, so a dash; the hands already up, a dash too.
			for (const seat of equity.spot.seats)
				expect(cells[seat], `seat ${seat} at ${t}`).toBe("–");
		}
		expect(cellsAt(timeline, frame.settled, false)).toEqual(unheld);
	});

	it("leaves empty only the hands not yet dealt face up while the deal plays again, with every known hand shown", () => {
		// Played again from the award, the replay starts at the deal, where
		// every known hand turns face up as it is dealt (`faceUpFrom` 0).
		const timeline = buildTimeline(foldShows, { showCards: "known" });
		const deal = timeline.frames[0];
		const at = (q: number) => deal.start + q * (deal.settled - deal.start);
		const scene = sceneAt(timeline, at(0.425));
		expect(scene.step).toBe(0);
		const up = (seat: number) =>
			scene.seats
				.find((s) => s.seat === seat)
				?.cards.every((c) => c.face >= 1 && c.alpha === 1) ?? false;
		// The review's moment: seat 2 is dealt and face up, seat 1 isn't yet.
		expect(up(2)).toBe(true);
		expect(handsTurning(timeline, scene)).toContain(1);
		const cells = cellsAt(timeline, at(0.425), true);
		expect(cells).toMatchObject({ 1: "", 2: "–" });
		expect(figures(cells)).toEqual([]);
		// At every moment of the deal, a hand's cell is empty exactly while
		// its own cards aren't face up, and the mask changes only when one
		// turns up: never more values than hands it counts, plus none.
		const masks = new Set<number>();
		for (let q = 0; q <= 1; q += 0.025) {
			const s = sceneAt(timeline, at(q));
			if (s.step !== 0) continue;
			masks.add(turningMaskOf(timeline, s));
			const turning = handsTurning(timeline, s);
			const c = cellsAt(timeline, at(q), true);
			if (turning.length === 0) continue;
			for (const seat of [1, 2, 3])
				expect(c[seat], `seat ${seat} at ${q}`).toBe(
					turning.includes(seat) ? "" : "–",
				);
		}
		expect(masks.size).toBeGreaterThan(1);
		expect(masks.size).toBeLessThanOrEqual(4);
	});

	it("keeps its figures after a hand seen face up is mucked, with every known hand shown", () => {
		for (const record of [foldShows, foldShowsLate]) {
			const timeline = buildTimeline(record, { showCards: "known" });
			for (const kind of ["showdown", "award"]) {
				const frame = timeline.frames.find((f) => f.kind === kind);
				if (!frame) throw new Error(`No ${kind}`);
				for (const t of [
					(frame.start + frame.settled) / 2,
					frame.settled,
					(frame.settled + frame.end) / 2,
				]) {
					if (kind === "award" && t < frame.settled) continue;
					expect(
						figures(cellsAt(timeline, t, true)).length,
						`${kind} at ${t}`,
					).toBeGreaterThanOrEqual(2);
				}
			}
		}
	});

	it("shows a figure exactly when the plates do, at every moment of every fixture in both views", () => {
		for (const { id, record } of fixtures as {
			id: string;
			record: HandRecord;
		}[])
			for (const showCards of views) {
				const timeline = buildTimeline(record, { showCards });
				const showAll = showCards === "known";
				for (const frame of timeline.frames)
					for (const q of [0, 0.25, 0.5, 0.75, 1]) {
						const t = frame.start + q * (frame.settled - frame.start);
						const scene = sceneAt(timeline, t);
						if (scene.step !== frame.step) continue;
						const equity = readyAt(timeline, frame.step);
						// A step with no equity has nothing to wait for; the
						// plates' `platesShowEquity` exception is the page's own.
						if (equity.status === "none") continue;
						const where = `${id}, ${showCards}, step ${frame.step} at ${q}`;
						const carry = platesCarry(timeline, scene);
						expect(equityInSightOf(timeline, scene, equity), where).toBe(carry);
						const cells = cellsAt(timeline, t, showAll);
						if (carry) {
							expect(cells, where).toEqual(
								cellsUnheld(timeline, frame.step, showAll),
							);
							continue;
						}
						// Held: no figure, and a hand's cell is empty exactly while
						// the step is still turning it, or it is face down.
						expect(figures(cells), where).toEqual([]);
						const turning = handsTurning(timeline, scene);
						const settled = sceneAt(timeline, frame.settled);
						for (const s of settled.seats) {
							if (s.folded || !seenAt(timeline, frame.step, s.seat)) continue;
							expect(cells[s.seat], `${where}, seat ${s.seat}`).toBe(
								turning.includes(s.seat) ? "" : "–",
							);
						}
					}
			}
	});

	it("is unchanged on every settled step: the step's figures, in every fixture and both views", () => {
		for (const { id, record } of fixtures as {
			id: string;
			record: HandRecord;
		}[])
			for (const showCards of views) {
				const timeline = buildTimeline(record, { showCards });
				const showAll = showCards === "known";
				for (const frame of timeline.frames) {
					const equity = readyAt(timeline, frame.step);
					const settled = sceneAt(timeline, frame.settled);
					// What the column showed before #125, with no wait at all.
					const before = Object.fromEntries(
						settled.seats.map((s) => [
							s.seat,
							equityCell(
								timeline,
								frame.step,
								s.seat,
								s.folded,
								equity,
								showAll,
								true,
								0,
							),
						]),
					);
					for (const t of [frame.settled, (frame.settled + frame.end) / 2])
						expect(
							cellsAt(timeline, t, showAll),
							`${id}, ${showCards}, step ${frame.step}`,
						).toEqual(before);
				}
			}
	});
});
