import {
	advance,
	buildTimeline,
	type Cue,
	holdLength,
	playLength,
	sceneAt,
	soundCues,
	stepAt,
	type Timeline,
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
import { type Clock, dueCues, type Heard, stillPlay } from "./use-playback";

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
			["action", 1600],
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

/**
 * Runs the clock as the hook does, from `clock` until it stops, a frame of
 * `frame` ms at a time, and gives back every cue heard on the way.
 */
function hear(
	timeline: Timeline,
	clock: Clock,
	speed: number,
	frame: number,
	heard: Heard = { run: null, upTo: clock.t },
): { cues: Cue[]; clock: Clock; heard: Heard } {
	const cues = soundCues(timeline);
	const out: Cue[] = [];
	let now = clock;
	let at = heard;
	for (;;) {
		const step = dueCues(cues, at, now);
		out.push(...step.due);
		at = step.heard;
		if (now.until === null) return { cues: out, clock: now, heard: at };
		const until = now.until;
		const t = Math.min(advance(timeline, now.t, frame, speed), until);
		now = { ...now, t, until: t >= until ? null : until };
	}
}

/** The clock a step forward puts on the step after the one at `step`. */
const stepForwardFrom = (timeline: Timeline, step: number): Clock => {
	const next = timeline.frames[step + 1];
	return {
		t: next.start,
		until: next.settled,
		run: { from: next.start, included: true },
	};
};

describe("the sounds a clock's moves make", () => {
	const timeline = buildTimeline(sidePotShowdown);
	const { frames, duration } = timeline;
	const cues = soundCues(timeline);
	const of = (step: number) => cues.filter((c) => c.step === step);

	it("plays a step's sounds once on a step forward, at any frame rate and speed", () => {
		for (const speed of SPEEDS)
			for (const frame of [1, 16.7, 33.3, 250])
				for (const f of frames.slice(0, -1)) {
					const { cues: got } = hear(
						timeline,
						stepForwardFrom(timeline, f.step),
						speed,
						frame,
						// Standing on the step before, settled, heard or not.
						{ run: null, upTo: f.settled },
					);
					expect([speed, frame, f.step + 1, got]).toEqual([
						speed,
						frame,
						f.step + 1,
						of(f.step + 1),
					]);
				}
	});

	it("plays a step's sounds all at once on a step forward under reduced motion", () => {
		for (const f of frames.slice(0, -1)) {
			const next = frames[f.step + 1];
			const { due } = dueCues(
				cues,
				{ run: null, upTo: f.settled },
				{
					t: next.settled,
					until: null,
					run: { from: next.start, included: true },
				},
			);
			expect(due).toEqual(of(next.step));
		}
	});

	it("plays every sound of the hand once, in order, from Play at the top", () => {
		for (const speed of SPEEDS) {
			const { cues: got } = hear(
				timeline,
				{ t: 0, until: duration, run: { from: 0, included: true } },
				speed,
				16.7,
			);
			expect(got).toEqual(cues);
		}
	});

	it("goes on from where Play stood without playing that moment again", () => {
		// Paused just as the flop's first card dropped: that card was heard.
		const flop = frames.find((f) => f.kind === "street");
		if (!flop) throw new Error("no flop");
		const first = of(flop.step)[0];
		const paused = hear(
			timeline,
			{ t: 0, until: first.at, run: { from: 0, included: true } },
			1,
			16.7,
		);
		expect(paused.cues.at(-1)).toEqual(first);
		const resumed = hear(
			timeline,
			{
				t: first.at,
				until: duration,
				run: { from: first.at, included: false },
			},
			1,
			16.7,
			paused.heard,
		);
		expect([...paused.cues, ...resumed.cues]).toEqual(cues);
	});

	it("drops what a step forward left unplayed when a second press goes on", () => {
		// Into the flop, then on to the next action before the cards are down.
		const flop = frames.find((f) => f.kind === "street");
		if (!flop) throw new Error("no flop");
		const into = stepForwardFrom(timeline, flop.step - 1);
		const firstCard = of(flop.step)[0];
		const part = hear(timeline, { ...into, until: firstCard.at }, 1, 16.7, {
			run: null,
			upTo: frames[flop.step - 1].settled,
		});
		expect(part.cues).toEqual([firstCard]);
		const on = hear(
			timeline,
			stepForwardFrom(timeline, flop.step),
			1,
			16.7,
			part.heard,
		);
		expect(on.cues).toEqual(of(flop.step + 1));
	});

	it("is silent when the clock is put somewhere: the scrubber, a step back, a street, Pause", () => {
		const heard: Heard = { run: { from: 0, included: true }, upTo: 0 };
		for (const f of frames)
			expect(
				dueCues(cues, heard, { t: f.settled, until: null, run: null }).due,
			).toEqual([]);
	});
});
