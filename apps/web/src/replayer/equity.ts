import type { Card } from "@hand-replayer/engine";
import { formatRatio } from "@hand-replayer/engine";
import {
	boardAt,
	handsInSight,
	handsTurning,
	type Scene,
	sceneAt,
	type Timeline,
} from "@hand-replayer/table";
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
 * Whether a seat's cards have been face up by `step`: on it, or on a step
 * before it. With every known hand shown from the deal (`showCards` at
 * `known`) that is every hand the record knows, at every step. With cards
 * hidden until they were shown it is the hero's hand, and another seat's from
 * the step that turned it over. No number on the page or in a video rests on
 * a hand this is false for.
 */
export function seenAt(timeline: Timeline, step: number, seat: number) {
	const from = timeline.faceUpFrom[seat];
	return from !== null && from !== undefined && from <= step;
}

/**
 * The equity spot a step shows, or null when fewer than two hands that have
 * been seen (`seenAt`) are still in. Equity is between those hands only; the
 * seen cards of players who folded are out of the deck from the step they
 * were seen (for a player who folded and showed after the betting, that step
 * and not the fold), and a hand that is face down is used for nothing. The
 * spot changes when a street is dealt, when a hand is turned over and when a
 * seen hand folds, so those are the moments it is worked out again, and an
 * all-in keeps the spot it happens in.
 *
 * In a hand run twice equity follows the run on the table. Up to the first
 * run's award it is on the first board. On the steps of the second run it is
 * on the second board as far as it has been dealt, with the first run's own
 * cards out of the deck, as they were when the second run was dealt.
 */
export function spotAt(timeline: Timeline, step: number): Spot | null {
	const state = timeline.states[timeline.frames[step].state];
	const cardsOf = (seat: number) => [...(timeline.known[seat] ?? [])];
	const known = state.players.filter(
		(p) => timeline.known[p.seat] && seenAt(timeline, step, p.seat),
	);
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

/** Whether a player still in at `step` has a hand that hasn't been seen. */
function unseenHandIn(timeline: Timeline, step: number): boolean {
	const settled = sceneAt(timeline, timeline.frames[step].settled);
	return settled.seats.some(
		(s) => !s.folded && !seenAt(timeline, step, s.seat),
	);
}

/**
 * Whether equity at `step` leaves out a hand that is still in because its
 * cards haven't been seen: the record doesn't know them, or they are face
 * down. The page and the video then say that equity counts only the hands
 * that are known.
 */
export function leavesOutHands(timeline: Timeline, step: number): boolean {
	return !!spotAt(timeline, step) && unseenHandIn(timeline, step);
}

/**
 * With cards hidden until they were shown: whether `step` has no equity
 * while a player still in has cards that haven't been turned over. The page
 * then says once, under the players, why the equity column is empty and how
 * to turn the cards up. It holds whether or not the record knows those
 * cards, so the line doesn't say who gets to a showdown.
 */
export function awaitsHands(timeline: Timeline, step: number): boolean {
	return !spotAt(timeline, step) && unseenHandIn(timeline, step);
}

/**
 * What the page says when `awaitsHands`: why the column is empty, then the
 * way out. The words `SHOW_ALL_CARDS` in it are a button that turns the
 * switch of that name on, since on a phone the switch is a screen above the
 * line. Nothing in it says whether anyone shows later.
 */
export const NEEDS_TWO_HANDS =
	"Equity needs two hands face up, and cards stay face down until they were shown.";
export const SHOW_ALL_CARDS = "Show all cards";
export const TURNS_UP_KNOWN_HANDS = "turns up every known hand from the deal.";

/**
 * Whether the seat plates carry equity at `step`. They don't on the step
 * that pays the second run of a hand run twice: equity there is the second
 * run's result, and the plates carry the win tags of both runs, so the first
 * run's winner would read 0% beside its win. The page's table of players
 * keeps the figures, with its line saying which run they are for.
 */
export function platesShowEquity(timeline: Timeline, step: number): boolean {
	const frame = timeline.frames[step];
	return !(timeline.runs && frame.kind === "award" && frame.run === 2);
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
 * Whether the page's table of players may show `equity`, the equity of the
 * step `scene` is drawn at: by the plates' rule (`handsInSight`, the rule of
 * the table's `equityInSight`), so the table and the plates show a step's
 * equity from the same moment. A step's equity holds from its start, while
 * a showdown or a fold that shows is still turning the cards it counts.
 */
export function equityInSightOf(
	timeline: Timeline,
	scene: Scene,
	equity: StepEquity,
): boolean {
	return (
		equity.status === "none" || handsInSight(timeline, scene, equity.spot.seats)
	);
}

/**
 * The hands `scene`'s step turns face up that are not face up yet on it
 * (the table's `handsTurning`), as a number with bit `seat` set for each:
 * one value the page can hand the table of players, which changes only when
 * one of those hands is face up, not on every frame of the move.
 */
export function turningMaskOf(timeline: Timeline, scene: Scene): number {
	return handsTurning(timeline, scene).reduce(
		(mask, seat) => mask | (1 << seat),
		0,
	);
}

/**
 * What the table of players writes in a seat's equity cell at `step`.
 * `inSight` is `equityInSightOf` for the scene on screen, and `turning` is
 * `turningMaskOf` it. Until `inSight` holds the cell shows what it shows on
 * a step with no equity: empty beside a hand the step is still turning over
 * (or dealing) and that isn't face up yet, as beside any hand that is face
 * down, and a dash beside the others, those already face up among them, so
 * no figure or "…" tells what the cards don't show yet.
 */
export function equityCell(
	timeline: Timeline,
	step: number,
	seat: number,
	folded: boolean,
	equity: StepEquity,
	showAll: boolean,
	inSight: boolean,
	turning: number,
): string {
	if (folded) return "–";
	// A hand that takes no part in equity. With every known hand shown that
	// is one the record doesn't know. With cards hidden until they were
	// shown it is every hand that is face down, known or not, and its cell
	// is empty: "unknown" beside some of them would say who shows later.
	if (!seenAt(timeline, step, seat)) return showAll ? "unknown" : "";
	if (!inSight) return turning & (1 << seat) ? "" : "–";
	if (equity.status === "pending") return "…";
	if (equity.status !== "ready") return "–";
	const share = equity.bySeat[seat];
	return share === undefined ? "–" : formatRatio(share * 100, "percent");
}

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
