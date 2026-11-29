import type { HandRecord } from "@hand-replayer/engine";
import {
	buildTimeline,
	equityInSight,
	type Scene,
	sceneAt,
	type Timeline,
} from "@hand-replayer/table";
import {
	fixtures,
	foldShows,
	foldShowsLate,
	francs,
} from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import { equityCell, equityInSightOf, type StepEquity, spotAt } from "./equity";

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
	const settled = sceneAt(timeline, timeline.frames[step].settled);
	return Object.fromEntries(
		settled.seats.map((s) => [
			s.seat,
			equityCell(timeline, step, s.seat, s.folded, equity, showAll, inSight),
		]),
	);
}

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

	it("waits for the shown cards of a fold to turn over, as the plates do", () => {
		const timeline = buildTimeline(foldShows);
		const fold = timeline.frames.find((f) =>
			f.tweens.some((tw) => tw.type === "flip" && tw.seat === 2),
		);
		if (!fold) throw new Error("No fold that shows");
		const scene = (t: number) => sceneAt(timeline, t);
		const equity = readyAt(timeline, fold.step);
		for (const t of [fold.start, (fold.start + fold.settled) / 2])
			expect(equityInSightOf(timeline, scene(t), equity)).toBe(
				equity.status === "none",
			);
		expect(equityInSightOf(timeline, scene(fold.settled), equity)).toBe(true);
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
				for (const frame of timeline.frames)
					for (const q of [0, 0.25, 0.5, 0.75, 1]) {
						const t = frame.start + q * (frame.settled - frame.start);
						const scene = sceneAt(timeline, t);
						if (scene.step !== frame.step) continue;
						const equity = readyAt(timeline, frame.step);
						if (equity.status === "none") continue;
						expect(
							equityInSightOf(timeline, scene, equity),
							`${id}, ${showCards}, step ${frame.step} at ${q}`,
						).toBe(platesCarry(timeline, scene));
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
