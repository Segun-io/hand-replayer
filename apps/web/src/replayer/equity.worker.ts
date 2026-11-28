import { equity } from "@hand-replayer/engine";
import type { EquityAnswer, EquityQuestion } from "./equity";

/**
 * Works out exact equity off the main thread: enumerating a preflop spot
 * takes long enough to stall the page. One question at a time, answered in
 * the order asked.
 */
addEventListener("message", (event: MessageEvent<EquityQuestion>) => {
	const { key, hands, board, dead } = event.data;
	let answer: EquityAnswer;
	try {
		const result = equity({ hands, board, dead });
		answer = { key, equity: result.hands.map((hand) => hand.equity) };
	} catch (error) {
		// `equity` throws on input it can't use, such as a card dealt twice.
		answer = { key, error: error instanceof Error ? error.message : "Failed" };
	}
	postMessage(answer);
});
