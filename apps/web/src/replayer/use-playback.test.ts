import { buildTimeline, sceneAt, stepAt } from "@hand-replayer/table";
import {
	headsUpCash,
	nineHanded,
	sidePotShowdown,
} from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import { stillPlay } from "./use-playback";

const SPEEDS = [0.5, 1, 2, 4];

describe("Play under reduced motion", () => {
	it("stands on each settled step for 1000 ms over the speed, without notes", () => {
		const timeline = buildTimeline(headsUpCash);
		const { frames } = timeline;
		const last = frames.length - 1;
		for (const speed of SPEEDS) {
			const each = 1000 / speed;
			for (let k = 0; k < last; k++)
				for (const into of [0, each / 2, each - 1]) {
					const at = stillPlay(
						timeline,
						frames[0].settled,
						k * each + into,
						speed,
					);
					expect(at).toEqual({ t: frames[k].settled, done: false });
				}
			// Play ends on the last step settled, as soon as it is reached.
			expect(
				stillPlay(timeline, frames[0].settled, last * each, speed),
			).toEqual({ t: frames[last].settled, done: true });
		}
	});

	const nine = buildTimeline(nineHanded);
	const squeeze = nine.frames.find((f) => f.actions.includes(14));
	if (!squeeze) throw new Error("no squeeze");

	it("turns a note's pages while its step waits for it to be read", () => {
		expect(squeeze.read).toBe(15000);
		for (const speed of SPEEDS)
			for (const read of [0, 0.25, 0.5, 0.75, 0.999]) {
				const at = stillPlay(nine, squeeze.settled, read * squeeze.read, speed);
				expect(at.done).toBe(false);
				const scene = sceneAt(nine, at.t);
				// Standing still on the step, a part of the way through its note.
				expect(scene).toMatchObject({ step: squeeze.step, progress: 1 });
				expect(scene.noteRead).toBeCloseTo(read, 9);
			}
		// Then straight to the next step, settled.
		const next = nine.frames[squeeze.step + 1];
		expect(stillPlay(nine, squeeze.settled, squeeze.read, 1).t).toBe(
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
		expect(stillPlay(timeline, from, end.read / 2, 1)).toMatchObject({
			done: false,
		});
		const done = stillPlay(timeline, from, end.read, 1);
		expect(done).toEqual({ t: timeline.duration, done: true });
		expect(stepAt(timeline, done.t)).toBe(last);
		expect(sceneAt(timeline, done.t)).toMatchObject({
			progress: 1,
			noteRead: 1,
		});
	});
});
