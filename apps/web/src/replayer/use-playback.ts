import { stepAt, type Timeline } from "@hand-replayer/table";
import { useCallback, useEffect, useState } from "react";

export const SPEEDS = [0.5, 1, 2, 4] as const;
export type Speed = (typeof SPEEDS)[number];

interface Clock {
	/** Time on the timeline, in ms at normal speed. */
	t: number;
	/** Where the clock stops, or null when it stands still. */
	until: number | null;
}

const reducedMotion = () =>
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The replay's clock. Play runs it to the end of the hand; a step forward
 * runs it through the move into the next step and stops there; everything
 * else puts it straight on a settled step. Under reduced motion it only
 * ever stands on settled steps.
 */
export function usePlayback(timeline: Timeline, speed: Speed) {
	const { frames, duration } = timeline;
	const last = frames.length - 1;
	const [clock, setClock] = useState<Clock>({
		t: frames[0].settled,
		until: null,
	});
	const step = stepAt(timeline, clock.t);
	const playing = clock.until === duration;

	const moving = clock.until !== null;
	useEffect(() => {
		if (!moving) return;
		if (reducedMotion()) {
			const timer = window.setInterval(
				() =>
					setClock((now) => {
						const next = frames[stepAt(timeline, now.t) + 1];
						return next && now.until !== null
							? {
									t: next.settled,
									until: next.step === last ? null : now.until,
								}
							: { t: now.t, until: null };
					}),
				1000 / speed,
			);
			return () => window.clearInterval(timer);
		}
		// Time is counted from the first frame's own timestamp. A frame's
		// timestamp can be earlier than the moment this effect ran, and counting
		// from that moment would move the clock backwards, to before the step
		// it was just put on.
		let before: number | undefined;
		let handle = requestAnimationFrame(function tick(now) {
			const delta = before === undefined ? 0 : (now - before) * speed;
			before = now;
			setClock((clock) => {
				if (clock.until === null) return clock;
				const t = Math.min(clock.t + delta, clock.until);
				return { t, until: t >= clock.until ? null : clock.until };
			});
			handle = requestAnimationFrame(tick);
		});
		return () => cancelAnimationFrame(handle);
	}, [moving, speed, timeline, frames, last]);

	/** Straight to a step, settled. */
	const goTo = useCallback(
		(target: number) =>
			setClock({
				t: frames[Math.min(Math.max(target, 0), last)].settled,
				until: null,
			}),
		[frames, last],
	);

	const stepForward = useCallback(
		() =>
			setClock((now) => {
				const at = stepAt(timeline, now.t);
				const next = frames[at + 1];
				// On the last step there is only its own move left to finish.
				if (!next) return { t: frames[at].settled, until: null };
				return reducedMotion()
					? { t: next.settled, until: null }
					: { t: next.start, until: next.settled };
			}),
		[timeline, frames],
	);

	const stepBack = useCallback(
		() =>
			setClock((now) => ({
				t: frames[Math.max(stepAt(timeline, now.t) - 1, 0)].settled,
				until: null,
			})),
		[timeline, frames],
	);

	/** Play from here, or from the top when the hand is over; pause when playing. */
	const toggle = useCallback(
		() =>
			setClock((now) => {
				if (now.until === duration) return { t: now.t, until: null };
				if (stepAt(timeline, now.t) !== last)
					return { t: now.t, until: duration };
				// From the top. Under reduced motion that is the deal already
				// settled, not the start of its move.
				return { t: reducedMotion() ? frames[0].settled : 0, until: duration };
			}),
		[timeline, frames, duration, last],
	);

	return {
		t: clock.t,
		step,
		playing,
		goTo,
		stepForward,
		stepBack,
		toggle,
	};
}
