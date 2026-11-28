import type { Timeline } from "@hand-replayer/table";
import { type EquityAnswer, type EquityQuestion, spotAt } from "../equity";
import { cancelled } from "./encode";

export interface VideoEquity {
	/** Equity by seat at each step, where it is known. */
	bySeat: (Record<number, number> | undefined)[];
	/** False when some spot couldn't be worked out, so a step lacks it. */
	complete: boolean;
}

/**
 * Equity by seat at every step of the hand, worked out in the same worker
 * the replay uses, before the first frame is drawn. A step whose spot fails
 * or has no equity is left without it, as on the page, and `complete` says
 * whether any failed.
 */
export async function equityByStep(
	timeline: Timeline,
	signal: AbortSignal,
	onProgress: (done: number, total: number) => void,
): Promise<VideoEquity> {
	const spots = timeline.frames.map((frame) => spotAt(timeline, frame.step));
	const queue = [
		...new Map(spots.flatMap((s) => (s ? [[s.key, s] as const] : []))).values(),
	];
	const answers = new Map<string, number[]>();
	let worker: Worker | undefined;
	if (queue.length)
		try {
			worker = new Worker(new URL("../equity.worker.ts", import.meta.url), {
				type: "module",
			});
		} catch {
			// As on the page: the video is made without equity, and says so.
		}
	if (worker) {
		const w = worker;
		try {
			await new Promise<void>((resolve, reject) => {
				let done = 0;
				const abort = () => reject(cancelled());
				signal.addEventListener("abort", abort, { once: true });
				const ask = () => {
					const spot = queue[done];
					if (!spot) {
						signal.removeEventListener("abort", abort);
						return resolve();
					}
					const { key, hands, board, dead } = spot;
					w.postMessage({
						key,
						hands,
						board,
						dead,
					} satisfies EquityQuestion);
				};
				w.onmessage = ({ data }: MessageEvent<EquityAnswer>) => {
					if ("equity" in data) answers.set(data.key, data.equity);
					onProgress(++done, queue.length);
					ask();
				};
				// The video is made without equity rather than not at all.
				w.onerror = () => {
					signal.removeEventListener("abort", abort);
					resolve();
				};
				if (signal.aborted) abort();
				else ask();
			});
		} finally {
			w.terminate();
		}
	}
	return {
		bySeat: spots.map((spot) => {
			const answer = spot && answers.get(spot.key);
			return spot && answer
				? Object.fromEntries(spot.seats.map((seat, i) => [seat, answer[i]]))
				: undefined;
		}),
		complete: queue.every((spot) => answers.has(spot.key)),
	};
}
