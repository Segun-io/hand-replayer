import type { Card } from "@hand-replayer/engine";
import { boardAt, sceneAt, type Timeline } from "@hand-replayer/table";
import { useEffect, useMemo, useRef, useState } from "react";

/** What the page asks the equity worker. */
export interface EquityQuestion {
	key: string;
	hands: Card[][];
	board: Card[];
	dead: Card[];
}

/** What the worker answers: each hand's equity from 0 to 1, in the order asked. */
export type EquityAnswer =
	| { key: string; equity: number[] }
	| { key: string; error: string };

/**
 * A moment equity can be worked out for: two or more hands that are known
 * and still in. `seats` are the seats of `hands`, in the same order.
 */
export interface Spot extends EquityQuestion {
	seats: number[];
}

/**
 * The equity spot a step shows, or null when fewer than two known hands are
 * still in. Equity is between the known hands only; the known cards of
 * players who folded are out of the deck. The spot changes when a street is
 * dealt and when a known hand folds, so those are the moments it is worked
 * out again, and an all-in keeps the spot it happens in.
 *
 * In a hand run twice equity follows the run on the table. Up to the first
 * run's award it is on the first board. On the steps of the second run it is
 * on the second board as far as it has been dealt, with the first run's own
 * cards out of the deck, as they were when the second run was dealt.
 */
export function spotAt(timeline: Timeline, step: number): Spot | null {
	const state = timeline.states[timeline.frames[step].state];
	const cardsOf = (seat: number) => [...(timeline.known[seat] ?? [])];
	const known = state.players.filter((p) => timeline.known[p.seat]);
	const live = known.filter((p) => !p.folded);
	if (live.length < 2) return null;
	const hands = live.map((p) => cardsOf(p.seat));
	const run = boardAt(timeline, step);
	const dead = [
		...known.filter((p) => p.folded).flatMap((p) => cardsOf(p.seat)),
		...run.dead,
	];
	const board = run.board;
	return {
		key: [
			board.join(""),
			...live.map((p, i) => `${p.seat}:${hands[i].join("")}`),
			dead.join(""),
		].join("|"),
		seats: live.map((p) => p.seat),
		hands,
		board,
		dead,
	};
}

/**
 * Whether equity at `step` leaves out a hand that is still in because its
 * cards aren't known. The page and the video then say that equity counts
 * only the hands that are known.
 */
export function leavesOutHands(timeline: Timeline, step: number): boolean {
	if (!spotAt(timeline, step)) return false;
	const settled = sceneAt(timeline, timeline.frames[step].settled);
	return settled.seats.some((s) => !s.folded && !timeline.known[s.seat]);
}

/** What the page and the video say when `leavesOutHands`. */
export const KNOWN_HANDS_ONLY = "Equity counts only the hands that are known.";

/**
 * In a hand run twice, the run that equity at `step` is for: the run whose
 * own cards the step deals or pays. Null where the step shows no equity,
 * where it belongs to no run (before the runs part, equity is the same for
 * both), and in every hand with one board. The page and the video then say
 * which run the percentages are for.
 */
export function equityRun(timeline: Timeline, step: number): 1 | 2 | null {
	return spotAt(timeline, step) ? (timeline.frames[step].run ?? null) : null;
}

/** What the page and the video say when `equityRun`. */
export const equityRunText = (run: 1 | 2) => `Equity is for run ${run}.`;

export type StepEquity =
	/** No spot at this step: fewer than two known hands are still in. */
	| { status: "none" }
	| { status: "pending" | "failed"; spot: Spot }
	| { status: "ready"; spot: Spot; bySeat: Record<number, number> };

/**
 * Equity for the step on screen. Every spot of the hand is worked out once,
 * in a Web Worker, starting when the hand opens: the spot on screen first,
 * then the rest in the order the hand reaches them. The page never waits on
 * it.
 */
export function useEquity(timeline: Timeline, step: number): StepEquity {
	const spots = useMemo(
		() => timeline.frames.map((frame) => spotAt(timeline, frame.step)),
		[timeline],
	);
	// A spot's equities in the order of its hands, or null when it failed.
	const [answers, setAnswers] = useState(
		() => new Map<string, number[] | null>(),
	);
	const spot = spots[step] ?? null;
	const wanted = useRef(spot?.key);
	wanted.current = spot?.key;

	useEffect(() => {
		const queue = [
			...new Map(
				spots.flatMap((s) => (s ? [[s.key, s] as const] : [])),
			).values(),
		];
		if (!queue.length) return;
		const fail = (keys: string[]) =>
			setAnswers((before) => {
				const after = new Map(before);
				for (const key of keys) after.set(key, null);
				return after;
			});
		let worker: Worker;
		try {
			worker = new Worker(new URL("./equity.worker.ts", import.meta.url), {
				type: "module",
			});
		} catch {
			fail(queue.map((s) => s.key));
			return;
		}
		let asked: Spot | undefined;
		const ask = () => {
			const at = queue.findIndex((s) => s.key === wanted.current);
			[asked] = queue.splice(Math.max(at, 0), 1);
			if (!asked) return;
			const { key, hands, board, dead } = asked;
			worker.postMessage({ key, hands, board, dead } satisfies EquityQuestion);
		};
		worker.onmessage = ({ data }: MessageEvent<EquityAnswer>) => {
			setAnswers((before) =>
				new Map(before).set(data.key, "equity" in data ? data.equity : null),
			);
			ask();
		};
		// The worker itself failed to load or run: nothing more will come.
		worker.onerror = () =>
			fail([...(asked ? [asked.key] : []), ...queue.map((s) => s.key)]);
		ask();
		return () => worker.terminate();
	}, [spots]);

	const answer = spot ? answers.get(spot.key) : undefined;
	// The same object until the spot or its answer changes, so the parts of
	// the page that show it are not drawn again on every frame of a replay.
	return useMemo((): StepEquity => {
		if (!spot) return { status: "none" };
		if (answer === undefined) return { status: "pending", spot };
		if (answer === null) return { status: "failed", spot };
		return {
			status: "ready",
			spot,
			bySeat: Object.fromEntries(
				spot.seats.map((seat, i) => [seat, answer[i]]),
			),
		};
	}, [spot, answer]);
}
