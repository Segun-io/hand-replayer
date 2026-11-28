import {
	buildTimeline,
	playLength,
	readingTime,
	sceneAt,
	stepAt,
} from "@hand-replayer/table";
import {
	fixtures,
	headsUpCash,
	sidePotShowdown,
} from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import { leavesOutHands } from "../equity";
import { namesOf } from "../hand-text";
import {
	FPS,
	frameTime,
	KNOWN_HANDS_CAPTION,
	type VideoOptions,
	videoLength,
	videoPlan,
} from "./frames";

const SPEEDS = [0.5, 1, 2, 4];
const options = (speed: number): VideoOptions => ({
	ratio: "9:16",
	speed,
	units: "chips",
	theme: "dark",
	notes: true,
	stats: true,
});
const planOf = (
	record: (typeof fixtures)[number]["record"],
	speed: number,
	equity: Parameters<typeof videoPlan>[3] = [],
) => {
	const timeline = buildTimeline(record, { showCards: "known" });
	return videoPlan(timeline, options(speed), namesOf(timeline, true), equity);
};

describe("frames of a video", () => {
	it("start at 0, rise, and end on the last step settled, at every speed", () => {
		for (const { record } of fixtures)
			for (const speed of SPEEDS) {
				const plan = planOf(record, speed);
				const { timeline, frameCount } = plan;
				expect(frameCount).toBe(Math.ceil((plan.duration * FPS) / 1000));
				expect(frameTime(plan, 0)).toBe(0);
				for (let i = 1; i < frameCount; i++)
					expect(frameTime(plan, i)).toBeGreaterThan(frameTime(plan, i - 1));
				const last = sceneAt(timeline, frameTime(plan, frameCount - 1));
				expect(last.step).toBe(timeline.frames.length - 1);
				expect(last.progress).toBe(1);
			}
	});

	it("give every step at least one settled frame", () => {
		for (const { record } of fixtures)
			for (const speed of SPEEDS) {
				const plan = planOf(record, speed);
				const settled = new Set<number>();
				for (let i = 0; i < plan.frameCount; i++) {
					const scene = sceneAt(plan.timeline, frameTime(plan, i));
					if (scene.progress === 1) settled.add(scene.step);
				}
				expect(settled.size).toBe(plan.timeline.frames.length);
			}
	});

	it("play at the chosen speed, so a 4× video is not the first quarter of the hand", () => {
		// Without notes the video is the timeline divided by the speed.
		for (const speed of SPEEDS) {
			const plan = planOf(headsUpCash, speed);
			expect(plan.duration).toBeCloseTo(plan.timeline.duration / speed, 6);
			const i = Math.floor(plan.frameCount / 2);
			expect(frameTime(plan, i)).toBeCloseTo((i * 1000 * speed) / FPS, 6);
		}
	});

	it("hold each note for its reading time, at every speed", () => {
		for (const speed of SPEEDS) {
			const plan = planOf(sidePotShowdown, speed);
			expect(plan.duration).toBe(playLength(plan.timeline, speed));
			for (const f of plan.timeline.frames.filter((f) => f.note)) {
				// Frames that show the step standing still, with its note up.
				let still = 0;
				for (let i = 0; i < plan.frameCount; i++) {
					const t = frameTime(plan, i);
					if (stepAt(plan.timeline, t) === f.step && t >= f.settled) still++;
				}
				expect(still).toBeGreaterThanOrEqual(
					Math.floor((readingTime(f.note) * FPS) / 1000),
				);
			}
		}
	});
});

describe("a video with Notes off", () => {
	it("is as long as the same hand without notes, at every speed", () => {
		const { notes: _, ...bare } = sidePotShowdown;
		const long = { ...sidePotShowdown, notes: { 4: "x".repeat(280) } };
		for (const record of [sidePotShowdown, long])
			for (const speed of SPEEDS) {
				const timeline = buildTimeline(record, { showCards: "known" });
				const plain = buildTimeline(bare, { showCards: "known" });
				const off = { ...options(speed), notes: false };
				const plan = videoPlan(timeline, off, namesOf(timeline, true));
				const without = videoPlan(plain, options(speed), namesOf(plain, true));
				expect(plan.duration).toBe(without.duration);
				expect(plan.duration).toBeCloseTo(timeline.duration / speed, 6);
				expect(plan.frameCount).toBe(without.frameCount);
				for (let i = 0; i < plan.frameCount; i++)
					expect(frameTime(plan, i)).toBe(frameTime(without, i));
				// The length the dialog shows is the video's.
				expect(videoLength(timeline, off)).toBe(plan.duration);
				expect(videoLength(timeline, options(speed))).toBe(
					playLength(timeline, speed),
				);
				// No frame has a note, and no step stands still for one.
				expect(plan.timeline.frames.every((f) => !f.note && !f.read)).toBe(
					true,
				);
			}
	});
});

describe("the caption band", () => {
	it("says equity counts the known hands at the steps the page says it", () => {
		const timeline = buildTimeline(sidePotShowdown, { showCards: "known" });
		// Equity at every step, as if the worker had answered them all.
		const equity = timeline.frames.map(() => ({ 1: 0.5, 2: 0.5 }));
		const plan = planOf(sidePotShowdown, 1, equity);
		const caption = plan.captions.find((c) => c.text === KNOWN_HANDS_CAPTION);
		const expected = timeline.frames.map((f) =>
			leavesOutHands(timeline, f.step),
		);
		if (!expected.some(Boolean)) expect(caption).toBeUndefined();
		else expect(caption?.at).toEqual(expected);
		expect(KNOWN_HANDS_CAPTION).toBe(
			"EQUITY COUNTS ONLY THE HANDS THAT ARE KNOWN",
		);
	});

	it("has no equity line with stats off or without equity", () => {
		const timeline = buildTimeline(sidePotShowdown, { showCards: "known" });
		const off = videoPlan(
			timeline,
			{ ...options(1), stats: false },
			namesOf(timeline, true),
			timeline.frames.map(() => ({ 1: 0.5 })),
		);
		expect(off.captions).toEqual([]);
		expect(planOf(sidePotShowdown, 1).captions).toEqual([]);
	});
});
