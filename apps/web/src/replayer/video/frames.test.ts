import {
	buildTimeline,
	plateForm,
	playLength,
	readingTime,
	sceneAt,
	stepAt,
} from "@hand-replayer/table";
import {
	fixtures,
	headsUpCash,
	runTwice,
	sidePotShowdown,
} from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import { leavesOutHands } from "../equity";
import { namesOf } from "../hand-text";
import {
	drawFrame,
	equityRunCaption,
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
		const caption = plan.captions.find((c) => c.includes(KNOWN_HANDS_CAPTION));
		const expected = timeline.frames.map((f) =>
			leavesOutHands(timeline, f.step) ? KNOWN_HANDS_CAPTION : null,
		);
		if (!expected.some(Boolean)) expect(caption).toBeUndefined();
		else expect(caption).toEqual(expected);
		expect(KNOWN_HANDS_CAPTION).toBe(
			"EQUITY COUNTS ONLY THE HANDS THAT ARE KNOWN",
		);
	});

	it("says which run equity is for in a hand run twice, in one row", () => {
		const timeline = buildTimeline(runTwice, { showCards: "known" });
		const equity = timeline.frames.map(() => ({ 4: 0.5, 6: 0.5 }));
		const plan = planOf(runTwice, 1, equity);
		// The row is the first of two: the other is for the steps before the
		// flop, while players whose cards aren't known are still in.
		expect(plan.captions).toHaveLength(2);
		// The step that pays the second run has no equity on its plates (both
		// runs' win tags are on them), so it has no line either.
		const last = timeline.frames.length - 1;
		expect(timeline.frames[last]).toMatchObject({ kind: "award", run: 2 });
		expect(plan.captions[0]).toEqual(
			timeline.frames.map((f) =>
				f.run && f.step !== last ? equityRunCaption(f.run) : null,
			),
		);
		expect(plan.captions[0].filter(Boolean)).toEqual([
			...Array(3).fill("EQUITY IS FOR RUN 1"),
			...Array(2).fill("EQUITY IS FOR RUN 2"),
		]);
		expect(plan.equity[last]).toBeUndefined();
		expect(plan.equity[last - 1]).toEqual({ 4: 0.5, 6: 0.5 });
		// Nothing says a board is missing: the video draws both.
		expect(plan.captions.flat().join(" ")).not.toMatch(/BOARD/);
		expect(planOf(runTwice, 1).captions).toEqual([]);
	});

	it("is as long as the timeline of both runs", () => {
		// The second run's steps are steps like any other: the video's length
		// and its frames come from the timeline, at every speed.
		const timeline = buildTimeline(runTwice, { showCards: "known" });
		const second = timeline.frames.filter((f) => f.run === 2);
		expect(second.map((f) => f.kind)).toEqual(["street", "street", "award"]);
		for (const speed of SPEEDS) {
			const plan = planOf(runTwice, speed);
			expect(plan.duration).toBe(playLength(timeline, speed));
			expect(plan.frameCount).toBe(Math.ceil((plan.duration * FPS) / 1000));
			// Every step of the second run is on screen, settled, in some frame.
			const shown = new Set<number>();
			for (let i = 0; i < plan.frameCount; i++) {
				const scene = sceneAt(plan.timeline, frameTime(plan, i));
				if (scene.progress === 1) shown.add(scene.step);
			}
			for (const frame of second) expect(shown).toContain(frame.step);
		}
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

/** The text a frame draws, read off a context that only records. */
const textsOf = (plan: ReturnType<typeof videoPlan>, i: number) => {
	const texts: string[] = [];
	let font = "";
	const ctx = new Proxy(
		{},
		{
			get(_, name: string) {
				if (name === "letterSpacing") return "0px";
				if (name === "measureText")
					return (text: string) => {
						const size = Number(/(\d+(\.\d+)?)px/.exec(font)?.[1] ?? 10);
						return { width: text.length * size * 0.45 };
					};
				if (name === "fillText")
					return (text: string) => {
						texts.push(text);
					};
				return () => {};
			},
			set(_, name: string, value: unknown) {
				if (name === "font") font = String(value);
				return true;
			},
			has: () => true,
		},
	);
	drawFrame(ctx as Parameters<typeof drawFrame>[0], plan, i);
	return texts;
};
describe("equity on a video's plates", () => {
	// Heads-up at $1/$2: in dollars every stack of the hand has room for the
	// decimal, in big blinds `146.25 BB` doesn't.
	const timeline = buildTimeline(headsUpCash, { showCards: "known" });
	const equity = timeline.frames.map(() => ({ 1: 0.7912, 2: 0.2088 }));
	const forms = { decimal: ["79.1%", "20.9%"], whole: ["79%", "21%"] };
	const planIn = (units: "chips" | "bb") =>
		videoPlan(
			timeline,
			{ ...options(4), units },
			namesOf(timeline, true),
			equity,
		);

	it("is in the form the table gives the hand, as on the page", () => {
		expect(plateForm(timeline, "chips").equity).toBe("decimal");
		expect(plateForm(timeline, "bb").equity).toBe("whole");
		expect(planIn("chips").plates).toEqual(plateForm(timeline, "chips"));
		expect(planIn("bb").plates).toEqual(plateForm(timeline, "bb"));
	});

	it("is in that one form on every frame", () => {
		for (const [units, form, other] of [
			["chips", forms.decimal, forms.whole],
			["bb", forms.whole, forms.decimal],
		] as const) {
			const plan = planIn(units);
			let seen = 0;
			for (let i = 0; i < plan.frameCount; i++) {
				const texts = textsOf(plan, i);
				for (const text of other) expect(texts).not.toContain(text);
				if (form.some((text) => texts.includes(text))) seen++;
			}
			// Most of the video has equity on its plates.
			expect(seen).toBeGreaterThan(plan.frameCount / 2);
		}
	});
});

describe("a note of several pages in a video", () => {
	const bet = headsUpCash.actions.findIndex((a) => a.type === "bet");
	const planFor = (note: string) => {
		const record = { ...headsUpCash, notes: { [bet]: note } };
		const timeline = buildTimeline(record, { showCards: "known" });
		return videoPlan(
			timeline,
			{ ...options(1), stats: false },
			namesOf(timeline, true),
			[],
		);
	};
	/** The frames of the note's step that draw `text`. */
	const framesWith = (plan: ReturnType<typeof videoPlan>, text: string) => {
		let n = 0;
		for (let i = 0; i < plan.frameCount; i++)
			if (textsOf(plan, i).includes(text)) n++;
		return n;
	};

	it("shows a last page of one word for a second, in 30 frames (review R17)", () => {
		// A note that turns pages, then a word at a time until the last of them
		// is a page of its own.
		const base =
			"Betting small here keeps the weaker hands in and the draws paying, and the river card gives the caller a hard choice with a missed draw and a pair.";
		let note = base;
		const lastFrameOfStep = (plan: ReturnType<typeof videoPlan>) => {
			const frame = plan.timeline.frames.find((f) => f.note);
			let last = 0;
			for (let i = 0; i < plan.frameCount; i++)
				if (stepAt(plan.timeline, frameTime(plan, i)) === frame?.step) last = i;
			return textsOf(plan, last);
		};
		while (!lastFrameOfStep(planFor(note)).includes("…too.")) {
			note += " too.";
			expect(note.length).toBeLessThan(base.length + 300);
		}
		const plan = planFor(note);
		// The note's step holds for its reading time, as with no pages at all:
		// the rule moves where the pages turn, not how long the step is.
		const timeline = plan.timeline;
		const frame = timeline.frames.find((f) => f.note);
		expect(frame?.read).toBe(readingTime(note));
		// Its last page is 1 s of it: 30 frames, give or take the one the
		// page turns in.
		const frames = framesWith(plan, "…too.");
		expect(frames).toBeGreaterThanOrEqual(FPS * 1 - 1);
		expect(frames).toBeLessThanOrEqual(FPS * 1 + 1);
		// It draws every frame of several videos, which is work, not a speed
		// check: it took 5.2 s on CI's runner, past vitest's default 5 s.
	}, 60_000);
});

describe("a video of a cash hand in each currency (#106)", () => {
	/** A stand-in 2D context that keeps the texts drawn. */
	const texts = () => {
		const drawn: string[] = [];
		const ctx = new Proxy(
			{},
			{
				get(_, name: string) {
					if (name === "letterSpacing") return "0px";
					if (name === "measureText")
						return (text: string) => ({ width: text.length * 5 });
					if (name === "fillText") return (text: string) => drawn.push(text);
					return () => {};
				},
				set: () => true,
				has: () => true,
			},
		) as unknown as Parameters<typeof drawFrame>[0];
		return { ctx, drawn };
	};
	it.each([
		["MXN", /(^| )MX\$\d/],
		["BRL", /(^| )R\$\d/],
		["AUD", /(^| )A\$\d/],
		["CAD", /(^| )C\$\d/],
		["CHF", /(^| )\d[\d,]*\.\d\d CHF$/],
		["INR", /(^| )\d[\d,]*\.\d\d INR$/],
	])("writes %s on the table and in the stats strip", (currency, mark) => {
		const record = { ...headsUpCash, currency };
		const timeline = buildTimeline(record, { showCards: "known" });
		const plan = videoPlan(timeline, options(1), namesOf(timeline, true), []);
		const { ctx, drawn } = texts();
		drawFrame(ctx, plan, plan.frameCount - 1);
		const amounts = drawn.filter((t) => /\d\.\d\d/.test(t));
		expect(amounts.length).toBeGreaterThan(2);
		for (const text of amounts) expect(text).toMatch(mark);
	});
});
