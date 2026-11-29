import {
	buildTimeline,
	holdLength,
	playLength,
	sceneAt,
	stepAt,
	type Timing,
	timingAt,
	withoutNotes,
} from "@hand-replayer/table";
import {
	headsUpCash,
	nineHanded,
	runTwice,
	sidePotShowdown,
} from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import { stillPlay } from "./use-playback";

const SPEEDS = [0.5, 1, 2, 4];

describe("Play under reduced motion", () => {
	it("stands on each settled step for as long as the step takes with motion, without notes", () => {
		for (const record of [headsUpCash, sidePotShowdown, runTwice]) {
			const timeline = withoutNotes(buildTimeline(record));
			const { frames } = timeline;
			const last = frames.length - 1;
			for (const speed of SPEEDS) {
				// Each step is on screen, settled, from the moment its move would
				// have begun to the moment the next one's would.
				for (const f of frames.slice(0, last)) {
					const length = (f.end - f.start) / speed;
					for (const into of [0, length / 2, length - 1]) {
						const at = stillPlay(
							timeline,
							frames[0].settled,
							f.start / speed + into,
							speed,
						);
						expect([f.step, into, at]).toEqual([
							f.step,
							into,
							{ t: f.settled, done: false },
						]);
					}
				}
				// Play ends on the last step settled, as soon as it is reached:
				// the hand has taken what it takes with motion, less that step.
				const reached = frames[last].start / speed;
				expect(reached).toBeCloseTo(
					playLength(timeline, speed) -
						(frames[last].end - frames[last].start) / speed,
					6,
				);
				expect(stillPlay(timeline, frames[0].settled, reached, speed)).toEqual({
					t: frames[last].settled,
					done: true,
				});
			}
		}
	});

	it("gives each kind of step its own time, not the same second to every step", () => {
		const timeline = buildTimeline(headsUpCash);
		const { frames } = timeline;
		/** How long Play stands on `step` at 1×, by asking every 10 ms. */
		const stood = (step: number) => {
			let ms = 0;
			for (let elapsed = 0; elapsed < timeline.duration; elapsed += 10)
				if (
					stillPlay(timeline, frames[0].settled, elapsed, 1).t ===
					frames[step].settled
				)
					ms += 10;
			return ms;
		};
		const stepOf = (timing: Timing) =>
			frames.findIndex((f) => timingAt(timeline, f.step) === timing);
		expect(
			(["deal", "posts", "action", "street", "fold"] as const).map((timing) => [
				timing,
				stood(stepOf(timing)),
			]),
		).toEqual([
			["deal", 800],
			["posts", 700],
			["action", 800],
			["street", 1300],
			["fold", 600],
		]);
		// At 4× a fold stands for 150 ms and no step for less.
		const quick = frames.slice(0, -1).map((f) => (f.end - f.start) / 4);
		expect(Math.min(...quick)).toBe(150);
	});

	it("starts a step it is pressed on from that step's beginning, wherever in the hand", () => {
		const timeline = buildTimeline(headsUpCash);
		const { frames } = timeline;
		for (const f of frames.slice(0, -1)) {
			const length = f.end - f.start;
			expect(stillPlay(timeline, f.settled, length - 1, 1)).toEqual({
				t: f.settled,
				done: false,
			});
			expect(stillPlay(timeline, f.settled, length, 1).t).toBe(
				frames[f.step + 1].settled,
			);
		}
	});

	const nine = buildTimeline(nineHanded);
	const squeeze = nine.frames.find((f) => f.actions.includes(14));
	if (!squeeze) throw new Error("no squeeze");
	/** Real ms from Play on the squeeze to `read` of the way through its note. */
	const intoNote = (read: number, speed: number) =>
		(squeeze.settled - squeeze.start) / speed + read * squeeze.read;

	it("turns a note's pages while its step waits for it to be read", () => {
		expect(squeeze.read).toBe(15000);
		for (const speed of SPEEDS) {
			// The note's whole reading time, at any speed.
			expect(holdLength(squeeze, speed)).toBe(squeeze.read);
			for (const read of [0, 0.25, 0.5, 0.75, 0.999]) {
				const at = stillPlay(
					nine,
					squeeze.settled,
					intoNote(read, speed),
					speed,
				);
				expect(at.done).toBe(false);
				const scene = sceneAt(nine, at.t);
				// Standing still on the step, a part of the way through its note.
				expect(scene).toMatchObject({ step: squeeze.step, progress: 1 });
				expect(scene.noteRead).toBeCloseTo(read, 9);
			}
		}
		// Then straight to the next step, settled.
		const next = nine.frames[squeeze.step + 1];
		expect(stillPlay(nine, squeeze.settled, intoNote(1, 1), 1).t).toBe(
			next.settled,
		);
	});

	it("carries on through a note from where it was paused", () => {
		const paused = stillPlay(nine, squeeze.settled, 6000, 2).t;
		expect(stillPlay(nine, paused, 3000, 2).t).toBeCloseTo(
			stillPlay(nine, squeeze.settled, 9000, 2).t,
			9,
		);
	});

	it("reads a note on the last step to its end before Play stops", () => {
		// A hand being built in the editor, with a note on its last action.
		const record = {
			...sidePotShowdown,
			actions: sidePotShowdown.actions.slice(0, 11),
			board: { flop: sidePotShowdown.board.flop },
			showdown: undefined,
			notes: { 10: "x".repeat(100) },
		};
		const timeline = buildTimeline(record);
		const { frames } = timeline;
		const last = frames.length - 1;
		const end = frames[last];
		expect(end.read).toBe(6000);
		const from = frames[last].settled;
		// The step's move, which isn't shown, and then the whole note.
		const whole = end.settled - end.start + end.read;
		expect(stillPlay(timeline, from, whole - 1, 1)).toMatchObject({
			done: false,
		});
		const done = stillPlay(timeline, from, whole, 1);
		expect(done).toEqual({ t: timeline.duration, done: true });
		expect(stepAt(timeline, done.t)).toBe(last);
		expect(sceneAt(timeline, done.t)).toMatchObject({
			progress: 1,
			noteRead: 1,
		});
	});
});
