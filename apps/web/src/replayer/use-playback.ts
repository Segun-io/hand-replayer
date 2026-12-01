import {
	advance,
	type Cue,
	handOffAt,
	type Played,
	realTimeAt,
	type Sound,
	soundCues,
	stepAt,
	type Timeline,
	timelineTimeAt,
} from "@hand-replayer/table";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export const SPEEDS = [0.5, 1, 2, 4] as const;
export type Speed = (typeof SPEEDS)[number];

export interface Clock {
	/** Time on the timeline, in ms at normal speed. */
	t: number;
	/** Where the clock stops, or null when it stands still. */
	until: number | null;
	/**
	 * Set while the clock's way is heard (issue #109): from Play or a step
	 * forward until the clock is put somewhere else. Null after a jump, a
	 * step back or a pause, which are silent.
	 */
	run: Run | null;
	/**
	 * Where Play last set the clock going from, kept through a pause so that
	 * Play goes on as it was; left out after a step forward, a step back or
	 * a jump. A step whose hold the clock played into from before the step
	 * settled keeps the to-act bar on the player who acted until the
	 * hand-off (issue #166; `handOffAt` in `@hand-replayer/table`). Left
	 * out too once Play reaches the end of the hand, so the last step shows
	 * its own seat to act.
	 */
	played?: number;
	/**
	 * The step whose bar Play has handed off to the next player, kept until
	 * the clock moves on or is put somewhere: where the hand-off falls in a
	 * hold a note makes longer depends on the speed, and a speed change
	 * mustn't send the bar back to the player who acted.
	 */
	handedOff?: number;
}

/**
 * One heard stretch of the clock, from `from`. Each Play or step forward
 * makes a new one, so the effect that plays sounds can tell a new run from
 * the same run going on. `included` says whether a sound at exactly `from`
 * is heard: a step forward's and a Play from the top's are, a Play from
 * where the clock stood isn't, since that moment was heard or skipped
 * already.
 */
export interface Run {
	from: number;
	included: boolean;
}

/** Where the sounds of a clock got to: the run, and the last moment heard. */
export interface Heard {
	run: Run | null;
	upTo: number;
}

/**
 * The cues due when the clock moves on to `clock`, having been heard up to
 * `heard`, and where it is heard up to then. A new run is heard from its
 * start; the same run from where it had got to, up to and with the clock's
 * time, so a cue is heard once, on the first frame at or after its moment.
 * A clock with no run is silent.
 */
export function dueCues(
	cues: readonly Cue[],
	heard: Heard,
	clock: Clock,
): { due: Cue[]; heard: Heard } {
	const { run, t } = clock;
	const next = { run, upTo: t };
	if (!run) return { due: [], heard: next };
	const fresh = run !== heard.run;
	const due = cues.filter((c) =>
		fresh
			? (run.included ? c.at >= run.from : c.at > run.from) && c.at <= t
			: c.at > heard.upTo && c.at <= t,
	);
	return { due, heard: next };
}

/** One sound to play, `after` ms of real time from the moment it is given. */
export interface Voice {
	sound: Sound;
	after: number;
}

/**
 * Where a replay's sounds go while sound is on (`player` in
 * `sound/player.ts`). `play` starts each voice once; `hush` stops what was
 * given and hasn't started yet, when the clock is paused or put somewhere
 * else, or the replay leaves the page.
 */
export interface SoundSink {
	play: (voices: Voice[]) => void;
	hush: () => void;
}

/**
 * The voices of cues found due together (on one frame), at `speed`. With
 * motion each keeps its place in real time against the first of them, so
 * cues a frame apart or less (the deal's cards at 4×, 8ms apart for nine
 * seats) still sound one each, and as far apart as their moves; the first
 * plays at once. Under reduced motion a step appears all at once, so its
 * sounds do too, one of each (the flop is one `card`).
 */
export function voicesOf(
	timeline: Timeline,
	due: readonly Cue[],
	speed: number,
	reduced: boolean,
): Voice[] {
	if (!due.length) return [];
	if (reduced)
		return [...new Set(due.map((c) => c.sound))].map((sound) => ({
			sound,
			after: 0,
		}));
	const first = realTimeAt(timeline, due[0].at, speed);
	return due.map((c) => ({
		sound: c.sound,
		after: realTimeAt(timeline, c.at, speed) - first,
	}));
}

const reducedMotion = () =>
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The clock stopped at `t` where it was going: a step forward's move done,
 * or Play at the end of the hand, which then shows the last step's own seat
 * to act, as a step taken by hand does.
 */
const ended = (clock: Clock, t: number): Clock => ({
	t,
	until: null,
	run: clock.run,
});

/**
 * Where Play puts the clock under reduced motion, `elapsed` ms of real time
 * after it started at `from`. It stands only on settled steps: each is on
 * screen from the moment its move would have begun, for as long as the step
 * takes with motion (its move and its hold over the speed, or its move and
 * its note's reading time when that is longer), and then the next is. So a
 * hand plays as stills at the pace it has with motion. While a step waits
 * for its note the clock runs through the step's hold, where nothing moves,
 * so the note's pages turn each in its share of the reading time. Play ends
 * on the last step: as it appears, or once its note has been read.
 *
 * A step Play starts on stands for its whole length from then; started part
 * of the way through a note's hold, as after a pause, it carries on from
 * there.
 */
export function stillPlay(
	timeline: Timeline,
	from: number,
	elapsed: number,
	speed: number,
): { t: number; done: boolean } {
	const { frames, duration } = timeline;
	const first = frames[stepAt(timeline, from)];
	const began = realTimeAt(
		timeline,
		from > first.settled ? from : first.start,
		speed,
	);
	// The moment the hand has reached with motion, and its step, standing still.
	const t = timelineTimeAt(timeline, began + elapsed, speed);
	const f = frames[stepAt(timeline, t)];
	if (f.step === frames.length - 1 && !f.read)
		return { t: f.settled, done: true };
	if (t >= duration) return { t: f.end, done: true };
	return { t: f.read ? Math.max(t, f.settled) : f.settled, done: false };
}

/**
 * The replay's clock. Play runs it to the end of the hand; a step forward
 * runs it through the move into the next step and stops there, and a second
 * one doesn't wait for the first: it goes on to the next step's move;
 * everything else puts it straight on a settled step. Under reduced motion
 * it only ever stands on settled steps (`stillPlay`). A step with a note is
 * held until the note can be read (`holdLength` in `@hand-replayer/table`),
 * at every speed.
 */
export function usePlayback(
	timeline: Timeline,
	speed: Speed,
	/**
	 * Plays the sounds of the clock's moves, when sound is on: each due
	 * cue's sound, once (`dueCues`), in its place (`voicesOf`); and stops
	 * what hasn't started when the clock's run changes or ends unheard.
	 */
	sound?: SoundSink,
) {
	const { frames, duration } = timeline;
	const last = frames.length - 1;
	const [clock, setClock] = useState<Clock>({
		t: frames[0].settled,
		until: null,
		run: null,
	});
	const step = stepAt(timeline, clock.t);
	// Where the clock is, for timers that start from it.
	const here = useRef(clock.t);
	here.current = clock.t;
	const playing = clock.until === duration;

	// The sounds: what the clock has moved over since it was last heard.
	const cues = useMemo(() => soundCues(timeline), [timeline]);
	const heard = useRef<Heard & { cues: readonly Cue[] }>({
		run: null,
		upTo: clock.t,
		cues,
	});
	useEffect(() => {
		const before = heard.current;
		// A new timeline for the hand (the editor's next action, "Show all
		// cards"): a run that goes on is heard from here, and a new one, such
		// as the step forward into the editor's new action, from its start.
		const { due, heard: next } = dueCues(
			cues,
			before.cues === cues ? before : { run: before.run, upTo: clock.t },
			clock,
		);
		heard.current = { ...next, cues };
		if (!sound) return;
		// Paused, put somewhere, or a new run started: what the last run had
		// still to play is dropped with its move. A run that finishes keeps
		// its last sounds.
		if (before.run && clock.run !== before.run) sound.hush();
		if (due.length) sound.play(voicesOf(timeline, due, speed, reducedMotion()));
	}, [clock, cues, sound, timeline, speed]);
	// Leaving the page, or sound turned off: nothing more of it plays.
	useEffect(() => () => sound?.hush(), [sound]);

	const moving = clock.until !== null;
	useEffect(() => {
		if (!moving) return;
		if (reducedMotion()) {
			// No moves: Play stands on one settled step after another. Time is
			// counted from the first frame's own timestamp, as below.
			const from = here.current;
			let begin: number | undefined;
			let handle = requestAnimationFrame(function tick(now) {
				begin ??= now;
				const at = stillPlay(timeline, from, now - begin, speed);
				setClock((clock) => {
					if (clock.until === null) return clock;
					if (at.done || at.t >= clock.until)
						return ended(clock, Math.min(at.t, clock.until));
					return at.t === clock.t ? clock : { ...clock, t: at.t };
				});
				if (!at.done) handle = requestAnimationFrame(tick);
			});
			return () => cancelAnimationFrame(handle);
		}
		// Time is counted from the first frame's own timestamp. A frame's
		// timestamp can be earlier than the moment this effect ran, and counting
		// from that moment would move the clock backwards, to before the step
		// it was just put on.
		let before: number | undefined;
		let handle = requestAnimationFrame(function tick(now) {
			// Real time, which `advance` plays at the speed, holding a step
			// with a note until it can be read.
			const delta = before === undefined ? 0 : now - before;
			before = now;
			setClock((clock) => {
				if (clock.until === null) return clock;
				const t = Math.min(
					advance(timeline, clock.t, delta, speed),
					clock.until,
				);
				return t >= clock.until ? ended(clock, t) : { ...clock, t };
			});
			handle = requestAnimationFrame(tick);
		});
		return () => cancelAnimationFrame(handle);
	}, [moving, speed, timeline]);

	/** Straight to a step, settled. */
	const goTo = useCallback(
		(target: number) =>
			setClock({
				t: frames[Math.min(Math.max(target, 0), last)].settled,
				until: null,
				run: null,
			}),
		[frames, last],
	);

	const stepForward = useCallback(
		() =>
			setClock((now) => {
				const at = stepAt(timeline, now.t);
				const next = frames[at + 1];
				// On the last step there is only its own move left to finish.
				if (!next) return { t: frames[at].settled, until: null, run: now.run };
				// The step's own sounds are heard, from its start, once.
				const run = { from: next.start, included: true };
				return reducedMotion()
					? { t: next.settled, until: null, run }
					: { t: next.start, until: next.settled, run };
			}),
		[timeline, frames],
	);

	const stepBack = useCallback(
		() =>
			setClock((now) => ({
				t: frames[Math.max(stepAt(timeline, now.t) - 1, 0)].settled,
				until: null,
				run: null,
			})),
		[timeline, frames],
	);

	/** Play from here, or from the top when the hand is over; pause when playing. */
	const toggle = useCallback(
		() =>
			setClock((now) => {
				if (now.until === duration)
					return {
						t: now.t,
						until: null,
						run: null,
						played: now.played,
						handedOff: now.handedOff,
					};
				// Play from where a step forward left the clock carries that
				// run on, so what its move still has to sound (a check's second
				// knock) isn't hushed; after a pause or a seek there is no run.
				if (stepAt(timeline, now.t) !== last)
					return {
						t: now.t,
						until: duration,
						run: now.run ?? { from: now.t, included: false },
						played: now.played ?? now.t,
						handedOff: now.handedOff,
					};
				// From the top, with the deal's sounds. Under reduced motion that
				// is the deal already settled, not the start of its move.
				const t = reducedMotion() ? frames[0].settled : 0;
				return {
					t,
					until: duration,
					run: { from: 0, included: true },
					played: t,
				};
			}),
		[timeline, frames, duration, last],
	);

	// How the clock came to its step, for `sceneAt`: played into its hold
	// from before the step settled, or not (a step forward, a jump, or Play
	// from where the step stood settled).
	const intoHold =
		clock.played !== undefined &&
		clock.played < frames[step].settled &&
		clock.handedOff !== step;
	const origin = useMemo<Played | undefined>(
		() => (intoHold ? { speed, reduced: reducedMotion() } : undefined),
		[intoHold, speed],
	);
	// Once the bar has moved on, it stays on the next player for the rest
	// of the step, whatever the speed is changed to.
	const handedOff =
		origin !== undefined && clock.t >= handOffAt(timeline, step, origin);
	useEffect(() => {
		if (!handedOff) return;
		setClock((now) =>
			now.played === undefined ||
			now.handedOff === step ||
			stepAt(timeline, now.t) !== step
				? now
				: { ...now, handedOff: step },
		);
	}, [handedOff, step, timeline]);
	const played = handedOff ? undefined : origin;

	return {
		t: clock.t,
		step,
		/**
		 * Pass to `sceneAt` with `t`, for the to-act bar's hand-off. Set only
		 * while the bar is still on the player who acted (or the step's move
		 * runs), so `sceneAt` at the step's settled time with it names the
		 * seat the bar is on.
		 */
		played,
		playing,
		goTo,
		stepForward,
		stepBack,
		toggle,
	};
}
