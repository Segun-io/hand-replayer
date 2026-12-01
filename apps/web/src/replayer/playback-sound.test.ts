// @vitest-environment happy-dom
import {
	buildTimeline,
	type Cue,
	handOffAt,
	realTimeAt,
	sceneAt,
	soundCues,
	type Timeline,
} from "@hand-replayer/table";
import { nineHanded, sidePotShowdown } from "@hand-replayer/table/fixtures";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type SoundSink, usePlayback, type Voice } from "./use-playback";

/**
 * The sounds of the real `usePlayback` (issue #109): the hook is rendered
 * with React and run frame by frame on a clock the test holds, and what it
 * gives its sound sink is checked against the timeline's cues, by count and
 * by the real time each would sound at.
 */

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** The test's clock, in ms, and the frames waiting for it. */
let now = 0;
let queue: Map<number, FrameRequestCallback> = new Map();
let nextHandle = 1;
let reduced = false;

beforeEach(() => {
	now = 1000;
	queue = new Map();
	reduced = false;
	const raf = (cb: FrameRequestCallback) => {
		const handle = nextHandle++;
		queue.set(handle, cb);
		return handle;
	};
	const caf = (handle: number) => queue.delete(handle);
	const matchMedia = (query: string) =>
		({
			matches: query.includes("reduce") && reduced,
			media: query,
			addEventListener() {},
			removeEventListener() {},
		}) as unknown as MediaQueryList;
	for (const target of [globalThis, window] as Record<string, unknown>[])
		Object.assign(target, {
			requestAnimationFrame: raf,
			cancelAnimationFrame: caf,
			matchMedia,
		});
});

let mounted: Root | null = null;
afterEach(() => {
	if (mounted) act(() => mounted?.unmount());
	mounted = null;
});

/** Draws one frame `ms` after the last. */
function frame(ms: number) {
	now += ms;
	const due = [...queue.values()];
	queue = new Map();
	act(() => {
		for (const cb of due) cb(now);
	});
}

/** Draws frames of `ms` until the clock stops, or `limit` frames. */
function frames(api: () => Api, ms: number, limit = 100_000) {
	for (let i = 0; i < limit && queue.size; i++) frame(ms);
	return api();
}

/** What the sink was given: each voice at the real time it would sound. */
interface Heard {
	batch: number;
	sound: Voice["sound"];
	/** The test's time at which the batch was given. */
	given: number;
	/** The test's time at which this voice sounds. */
	at: number;
}

function sink() {
	const heard: Heard[] = [];
	const hushes: number[] = [];
	let batch = 0;
	const s: SoundSink = {
		play(voices) {
			batch++;
			for (const v of voices)
				heard.push({ batch, sound: v.sound, given: now, at: now + v.after });
		},
		hush() {
			hushes.push(now);
		},
	};
	return { s, heard, hushes };
}

type Api = ReturnType<typeof usePlayback>;

interface ProbeProps {
	timeline: Timeline;
	speed: number;
	s?: SoundSink;
	/** Hands the test the hook's latest result. */
	onRender: (api: Api) => void;
}

/** Renders nothing: it only runs the hook. */
function Probe(p: ProbeProps) {
	p.onRender(usePlayback(p.timeline, p.speed as 1, p.s));
	return null;
}

function mount(timeline: Timeline, speed: number, s?: SoundSink) {
	let api: Api | undefined;
	const props: ProbeProps = {
		timeline,
		speed,
		s,
		onRender: (a) => {
			api = a;
		},
	};
	const root = createRoot(document.createElement("div"));
	mounted = root;
	act(() => root.render(createElement(Probe, props)));
	const get = () => {
		if (!api) throw new Error("not rendered");
		return api;
	};
	return {
		api: get,
		/** Calls one of the hook's controls, as a press does. */
		press(fn: (api: Api) => void) {
			act(() => fn(get()));
		},
		rerender(next: Partial<ProbeProps>) {
			Object.assign(props, next);
			act(() => root.render(createElement(Probe, { ...props })));
		},
		unmount() {
			act(() => root.unmount());
			mounted = null;
		},
	};
}

const SPEEDS = [0.5, 1, 2, 4];
const FRAME = 1000 / 60;

/** Plays the hand from the top at `speed`, a frame of `ms` at a time. */
function playFromTop(timeline: Timeline, speed: number, ms: number) {
	const { s, heard, hushes } = sink();
	const view = mount(timeline, speed, s);
	view.press((a) => a.goTo(timeline.frames.length - 1));
	view.press((a) => a.toggle());
	const pressed = now;
	// The clock counts real time from the first frame's own timestamp.
	const origin = now + ms;
	frames(view.api, ms);
	return { heard, hushes, pressed, origin, view };
}

/**
 * Checks that `heard` is exactly `cues`, each sounding at its own moment in
 * real time from `origin` at `speed`, at most a frame of `ms` late, and all
 * of one batch equally late, so cues given together keep their spacing.
 * The clock started at `from` on the timeline; cues at that very moment are
 * given on the press itself, a frame before the clock's first frame.
 */
function expectInPlace(
	timeline: Timeline,
	heard: Heard[],
	cues: Cue[],
	origin: number,
	speed: number,
	ms: number,
	from = 0,
) {
	expect(heard.map((h) => h.sound)).toEqual(cues.map((c) => c.sound));
	const base = realTimeAt(timeline, from, speed);
	const lateness = new Map<number, number>();
	heard.forEach((h, i) => {
		const late =
			h.at - (origin + realTimeAt(timeline, cues[i].at, speed) - base);
		const early = cues[i].at === from ? ms : 0;
		expect([i, late >= -early - 1e-6, late < ms + 1e-6]).toEqual([
			i,
			true,
			true,
		]);
		const batch = lateness.get(h.batch);
		if (batch === undefined) lateness.set(h.batch, late);
		else expect([i, Math.abs(late - batch) < 1e-6]).toEqual([i, true]);
	});
}

describe("the sounds usePlayback plays", () => {
	for (const [name, record] of [
		["side pot", sidePotShowdown],
		["nine-handed", nineHanded],
	] as const) {
		const timeline = buildTimeline(record);
		const cues = soundCues(timeline);

		it(`plays every cue of the ${name} hand once, in its place in real time, at each speed`, () => {
			for (const speed of SPEEDS)
				for (const ms of [FRAME, 50]) {
					const { heard, origin, view } = playFromTop(timeline, speed, ms);
					expectInPlace(timeline, heard, cues, origin, speed, ms);
					view.unmount();
				}
		});
	}

	it("keeps two of the same sound that fall in one frame apart, as on the timeline (the deal at 4×)", () => {
		const timeline = buildTimeline(nineHanded);
		const { heard } = playFromTop(timeline, 4, FRAME);
		const together = heard.filter(
			(h, i) =>
				h.sound === "card" &&
				heard.some(
					(o, j) => j !== i && o.batch === h.batch && o.sound === "card",
				),
		);
		expect(together.length).toBeGreaterThan(1);
		const deal = soundCues(timeline).filter((c) => c.step === 0);
		expect(heard.filter((h) => h.sound === "card").length).toBeGreaterThan(
			deal.length - 1,
		);
		// One frame's cards sound at different times, 8⅓ms apart at 4×.
		const batch = together[0].batch;
		const times = together.filter((h) => h.batch === batch).map((h) => h.at);
		expect(new Set(times).size).toBe(times.length);
	});

	it("plays a step forward's sounds once each, in place, at 1× and 4×", () => {
		const timeline = buildTimeline(sidePotShowdown);
		const cues = soundCues(timeline);
		for (const speed of [1, 4])
			for (const f of timeline.frames.slice(0, -1)) {
				const { s, heard } = sink();
				const view = mount(timeline, speed, s);
				view.press((a) => a.goTo(f.step));
				view.press((a) => a.stepForward());
				const origin = now + FRAME;
				const next = timeline.frames[f.step + 1];
				frames(view.api, FRAME);
				const own = cues.filter((c) => c.step === next.step);
				expectInPlace(timeline, heard, own, origin, speed, FRAME, next.start);
				view.unmount();
			}
	});

	it("under reduced motion plays a step's sounds at once, one of each", () => {
		reduced = true;
		const timeline = buildTimeline(nineHanded);
		const cues = soundCues(timeline);
		for (const f of timeline.frames.slice(0, -1)) {
			const { s, heard } = sink();
			const view = mount(timeline, 1, s);
			view.press((a) => a.goTo(f.step));
			view.press((a) => a.stepForward());
			frames(view.api, FRAME);
			const own = [
				...new Set(
					cues.filter((c) => c.step === f.step + 1).map((c) => c.sound),
				),
			];
			expect([f.step + 1, heard.map((h) => [h.sound, h.at - h.given])]).toEqual(
				[f.step + 1, own.map((sound) => [sound, 0])],
			);
			view.unmount();
		}
	});

	it("is silent when the clock is put somewhere, and hushes what was still to play", () => {
		const timeline = buildTimeline(sidePotShowdown);
		const { s, heard, hushes } = sink();
		const view = mount(timeline, 1, s);
		view.press((a) => a.toggle());
		for (let i = 0; i < 60; i++) frame(FRAME);
		const played = heard.length;
		expect(played).toBeGreaterThan(0);
		expect(hushes).toEqual([]);

		// Pause: hushed at once, and nothing more plays.
		view.press((a) => a.toggle());
		expect(hushes).toEqual([now]);
		frames(view.api, FRAME, 200);
		expect(heard.length).toBe(played);

		// A step forward that finishes isn't hushed; the scrubber after it is.
		view.press((a) => a.stepForward());
		frames(view.api, FRAME);
		expect(heard.length).toBeGreaterThan(played);
		expect(hushes.length).toBe(1);
		const stepped = heard.length;
		view.press((a) => a.goTo(2));
		expect(hushes.length).toBe(2);
		view.press((a) => a.stepForward());
		view.press((a) => a.stepBack());
		expect(hushes.length).toBe(3);
		frames(view.api, FRAME, 200);
		// Only the step forward's own first moment, given on its press.
		const own = soundCues(timeline).filter(
			(c) => c.step === 3 && c.at === timeline.frames[3].start,
		);
		expect(heard.length).toBe(stepped + own.length);

		// A second step forward hushes what the first left to play.
		view.press((a) => a.stepForward());
		view.press((a) => a.stepForward());
		expect(hushes.length).toBe(4);

		// Leaving the page hushes it too.
		view.unmount();
		expect(hushes.length).toBe(5);
	});

	it("carries a step forward's run on when Play is pressed after it, without hushing what it still has to sound", () => {
		const timeline = buildTimeline(nineHanded);
		const check = soundCues(timeline).find((c) => c.sound === "check");
		if (!check) throw new Error("the fixture has no check");
		const { s, heard, hushes } = sink();
		const view = mount(timeline, 4, s);
		view.press((a) => a.goTo(check.step - 1));
		const before = hushes.length;
		// Into the check at 4×: its move settles in a few frames, long before
		// its second knock would sound.
		view.press((a) => a.stepForward());
		for (let i = 0; i < 3; i++) frame(FRAME);
		const checks = heard.filter((h) => h.sound === "check").length;
		expect(checks).toBeGreaterThan(0);
		view.press((a) => a.toggle());
		expect(hushes.length).toBe(before);
		// Play goes on from there, and plays nothing of the check twice.
		for (let i = 0; i < 6; i++) frame(FRAME);
		expect(hushes.length).toBe(before);
		expect(
			heard.filter((h) => h.sound === "check" && h.given <= now).length,
		).toBeGreaterThanOrEqual(checks);
		// A pause and Play again is a new run: the pause hushes, Play doesn't.
		view.press((a) => a.toggle());
		expect(hushes.length).toBe(before + 1);
		view.press((a) => a.toggle());
		expect(hushes.length).toBe(before + 1);
	});

	it("plays to the end without hushing what the hand's last sounds are", () => {
		const timeline = buildTimeline(sidePotShowdown);
		const { hushes, heard } = playFromTop(timeline, 1, FRAME);
		expect(heard.at(-1)?.sound).toBe("award");
		expect(hushes).toEqual([]);
	});

	it("turned on part of the way through, plays only what comes after", () => {
		const timeline = buildTimeline(sidePotShowdown);
		const view = mount(timeline, 1);
		view.press((a) => a.goTo(timeline.frames.length - 1));
		view.press((a) => a.toggle());
		for (let i = 0; i < 120; i++) frame(FRAME);
		const t = view.api().t;
		const { s, heard } = sink();
		view.rerender({ s });
		frames(view.api, FRAME);
		const after = soundCues(timeline).filter((c) => c.at > t);
		expect(heard.map((h) => h.sound)).toEqual(after.map((c) => c.sound));
	});
});

/**
 * The same hook on the same test clock, for what it tells `sceneAt` about
 * the to-act bar (issue #166): a hold Play carried the clock into waits for
 * the hand-off; a step forward, a jump or Play from a settled step doesn't.
 */
describe("the clock and the to-act bar's hand-off", () => {
	const timeline = buildTimeline(sidePotShowdown);
	const { record } = timeline;
	/** The first betting action (not a fold) with someone to act after it. */
	const bet = timeline.frames.find((f, i) => {
		const action = record.actions[f.actions[0]];
		return (
			f.kind === "action" &&
			action?.type !== "fold" &&
			i > 0 &&
			timeline.stills[i].toAct !== null &&
			timeline.stills[i - 1].toAct !== timeline.stills[i].toAct
		);
	});
	if (!bet) throw new Error("No betting action");
	const actor = record.actions[bet.actions[0]].seat;
	const next = timeline.stills[bet.step].toAct;
	const toAct = (api: Api) =>
		sceneAt(timeline, api.t, api.played).seats.find((s) => s.toAct)?.seat;
	/** Draws frames until the clock is in `bet`'s hold. */
	const intoHold = (api: () => Api) => {
		while (api().t < bet.settled + 1) frame(FRAME);
		return api();
	};

	it.each([1, 2])(
		"waits in a hold played into at %dx, through a pause",
		(speed) => {
			const view = mount(timeline, speed);
			view.press((a) => a.toggle());
			const held = intoHold(view.api);
			expect(held.played).toEqual({ speed, reduced: false });
			expect(handOffAt(timeline, bet.step, held.played)).toBeCloseTo(
				bet.end - 500,
			);
			expect(toAct(held)).toBe(actor);
			// Paused and played again, the bar stays where it was.
			view.press((a) => a.toggle());
			expect(view.api().playing).toBe(false);
			expect(toAct(view.api())).toBe(actor);
			view.press((a) => a.toggle());
			expect(toAct(view.api())).toBe(actor);
			// Past the hand-off, the next player.
			while (view.api().t < bet.end - 500) frame(FRAME);
			expect(view.api().t).toBeLessThan(bet.end);
			expect(toAct(view.api())).toBe(next);
		},
	);

	it("lands on the next player after a jump or a step forward", () => {
		const view = mount(timeline, 1);
		view.press((a) => a.toggle());
		intoHold(view.api);
		view.press((a) => a.goTo(bet.step));
		expect(view.api().played).toBeUndefined();
		expect(toAct(view.api())).toBe(next);
		view.press((a) => a.goTo(bet.step - 1));
		view.press((a) => a.stepForward());
		frames(view.api, FRAME);
		expect(view.api().t).toBe(bet.settled);
		expect(view.api().played).toBeUndefined();
		expect(toAct(view.api())).toBe(next);
		// Play from there: this step's bar stays, the next held step waits.
		view.press((a) => a.toggle());
		frame(FRAME);
		expect(view.api().played).toBeUndefined();
		expect(toAct(view.api())).toBe(next);
		while (view.api().step === bet.step) frame(FRAME);
		expect(view.api().played).toEqual({ speed: 1, reduced: false });
	});

	it("waits to the end of the hold under reduced motion", () => {
		reduced = true;
		const view = mount(timeline, 1);
		view.press((a) => a.toggle());
		while (view.api().step < bet.step) frame(FRAME);
		expect(view.api().t).toBe(bet.settled);
		expect(view.api().played).toEqual({ speed: 1, reduced: true });
		expect(toAct(view.api())).toBe(actor);
		expect(handOffAt(timeline, bet.step, view.api().played)).toBe(bet.end);
	});

	it("shows the last step's own seat to act when Play reaches the end of an unfinished hand under reduced motion", () => {
		reduced = true;
		// The hand stops on the betting action, with a player still to act.
		const unfinished = buildTimeline({
			...sidePotShowdown,
			actions: sidePotShowdown.actions.slice(0, bet.actions[0] + 1),
			board: {},
			showdown: undefined,
			notes: {},
		});
		const end = unfinished.frames.length - 1;
		expect(unfinished.frames[end].step).toBe(bet.step);
		const view = mount(unfinished, 1);
		view.press((a) => a.goTo(0));
		view.press((a) => a.toggle());
		const done = frames(view.api, FRAME);
		expect(done.playing).toBe(false);
		expect(done.step).toBe(end);
		expect(done.played).toBeUndefined();
		const at = (api: Api) =>
			sceneAt(unfinished, api.t, api.played).seats.find((s) => s.toAct)?.seat;
		// Play ends as the last step appears, so its bar is on whoever is
		// to act there, as after a step taken by hand.
		expect(at(done)).toBe(next);
	});

	it("keeps the bar on the next player when the speed changes after the hand-off in a note's hold", () => {
		const noted = buildTimeline({
			...sidePotShowdown,
			notes: {
				[bet.actions[0]]:
					"A raise from early position, and the button has to decide what to do with it.",
			},
		});
		const step = noted.frames[bet.step];
		const at = (api: Api) =>
			sceneAt(noted, api.t, api.played).seats.find((s) => s.toAct)?.seat;
		// At 4× the hand-off falls later in this hold than at 1×.
		const early = handOffAt(noted, bet.step, { speed: 1 });
		expect(handOffAt(noted, bet.step, { speed: 4 })).toBeGreaterThan(
			early + 2 * FRAME,
		);
		const view = mount(noted, 1);
		view.press((a) => a.goTo(bet.step - 1));
		view.press((a) => a.toggle());
		while (view.api().t < early) frame(FRAME);
		expect(view.api().step).toBe(bet.step);
		expect(view.api().t).toBeLessThan(handOffAt(noted, bet.step, { speed: 4 }));
		expect(at(view.api())).toBe(next);
		view.rerender({ speed: 4 });
		expect(at(view.api())).toBe(next);
		frame(FRAME);
		expect(at(view.api())).toBe(next);
		// Paused and played again at another speed, it stays too.
		view.press((a) => a.toggle());
		view.rerender({ speed: 1 });
		expect(at(view.api())).toBe(next);
		view.press((a) => a.toggle());
		expect(at(view.api())).toBe(next);
		// A seek into the step and Play from before it start it over.
		view.press((a) => a.goTo(bet.step - 1));
		view.press((a) => a.toggle());
		while (view.api().t < step.settled + 1) frame(FRAME);
		expect(at(view.api())).toBe(actor);
	});

	it("names whom the bar is on at the step's settled time, before and after the hand-off", () => {
		// The page's label and players table read the step standing still
		// with the clock's `played` (replay-view.tsx).
		const standing = (api: Api) =>
			sceneAt(
				timeline,
				timeline.frames[api.step].settled,
				api.played,
			).seats.find((s) => s.toAct)?.seat;
		const view = mount(timeline, 1);
		view.press((a) => a.toggle());
		const held = intoHold(view.api);
		expect(toAct(held)).toBe(actor);
		expect(standing(held)).toBe(actor);
		while (view.api().t < bet.end - 500) frame(FRAME);
		expect(view.api().step).toBe(bet.step);
		expect(toAct(view.api())).toBe(next);
		expect(standing(view.api())).toBe(next);
	});
});
