import { type CardText, parseCards } from "./cards";
import { evaluateSuitMasks } from "./evaluate";

export interface EquityInput {
	/** 2 to 9 known two-card hands, for example `[["As", "Ah"], ["Kd", "Kc"]]`. */
	hands: readonly (readonly CardText[])[];
	/** 0, 3, 4 or 5 board cards. */
	board?: readonly CardText[];
	/** Cards known to be out of the deck, such as folded hands. */
	dead?: readonly CardText[];
	/**
	 * Called now and then during enumeration, and once at the end with
	 * `done === total`. Enumeration stays synchronous.
	 */
	onProgress?: (done: number, total: number) => void;
}

export interface HandEquity {
	/** Share of boards this hand wins outright, 0..1. */
	win: number;
	/** Share of boards this hand splits with one or more others, 0..1. */
	tie: number;
	/** Share of the pot this hand gets on average, wins plus split shares, 0..1. */
	equity: number;
}

export interface EquityResult {
	hands: HandEquity[];
	/** How many boards were enumerated. */
	boards: number;
}

const PROGRESS_EVERY = 65536;

function choose(n: number, k: number): number {
	let out = 1;
	for (let i = 0; i < k; i++) out = (out * (n - i)) / (i + 1);
	return Math.round(out);
}

/**
 * Exact all-in equity of known hands, by enumerating every possible rest of the
 * board. Never samples. Uses no DOM or Node APIs, so it runs in a Web Worker.
 */
export function equity(input: EquityInput): EquityResult {
	if (!input || !Array.isArray(input.hands)) {
		throw new Error("hands must be an array of two-card hands");
	}
	const { hands, board = [], dead = [], onProgress } = input;
	if (hands.length < 2 || hands.length > 9) {
		throw new Error(`Expected 2 to 9 hands, got ${hands.length}`);
	}
	for (const hand of hands) {
		if (!Array.isArray(hand)) {
			throw new Error(
				`Each hand must be an array of 2 cards, got ${typeof hand}`,
			);
		}
		if (hand.length !== 2) {
			throw new Error(`Each hand needs 2 cards, got ${hand.length}`);
		}
		// Index access, not an array method: methods skip the holes of a sparse
		// array, and a hole must not pass as a card.
		if (typeof hand[0] !== "string" || typeof hand[1] !== "string") {
			throw new Error('Each card in a hand must be text such as "As"');
		}
	}
	if (![0, 3, 4, 5].includes(board.length)) {
		throw new Error(`Board must have 0, 3, 4 or 5 cards, got ${board.length}`);
	}

	const players = hands.length;
	const holeCodes = parseCards([...hands.flat(), ...board, ...dead]);
	const used = new Set(holeCodes);
	const deck: number[] = [];
	for (let code = 0; code < 52; code++) if (!used.has(code)) deck.push(code);

	// Per player suit masks of their hole cards: [p * 4 + suit].
	const handMasks = new Int32Array(players * 4);
	for (let p = 0; p < players; p++) {
		for (const code of holeCodes.slice(p * 2, p * 2 + 2)) {
			handMasks[p * 4 + (code & 3)] |= 1 << (code >> 2);
		}
	}
	const boardMasks = [0, 0, 0, 0];
	for (const code of holeCodes.slice(players * 2, players * 2 + board.length)) {
		boardMasks[code & 3] |= 1 << (code >> 2);
	}

	const missing = 5 - board.length;
	if (deck.length < missing) throw new Error("Not enough cards left in deck");
	const total = choose(deck.length, missing);

	const wins = new Float64Array(players);
	const ties = new Float64Array(players);
	const shares = new Float64Array(players);
	const values = new Int32Array(players);
	const deckRanks = Int32Array.from(deck, (code) => 1 << (code >> 2));
	const deckSuits = Int32Array.from(deck, (code) => code & 3);
	let done = 0;

	const scoreBoard = (b0: number, b1: number, b2: number, b3: number) => {
		let best = -1;
		let count = 0;
		for (let p = 0; p < players; p++) {
			const o = p * 4;
			const value = evaluateSuitMasks(
				handMasks[o] | b0,
				handMasks[o + 1] | b1,
				handMasks[o + 2] | b2,
				handMasks[o + 3] | b3,
			);
			values[p] = value;
			if (value > best) {
				best = value;
				count = 1;
			} else if (value === best) {
				count++;
			}
		}
		if (count === 1) {
			for (let p = 0; p < players; p++) {
				if (values[p] === best) {
					wins[p]++;
					shares[p]++;
					break;
				}
			}
		} else {
			const share = 1 / count;
			for (let p = 0; p < players; p++) {
				if (values[p] === best) {
					ties[p]++;
					shares[p] += share;
				}
			}
		}
		done++;
		if (onProgress && done % PROGRESS_EVERY === 0) onProgress(done, total);
	};

	const masks = [0, 0, 0, 0];
	const deal = (start: number, left: number) => {
		if (left === 0) {
			scoreBoard(masks[0], masks[1], masks[2], masks[3]);
			return;
		}
		for (let i = start; i <= deckRanks.length - left; i++) {
			const suit = deckSuits[i];
			const previous = masks[suit];
			masks[suit] = previous | deckRanks[i];
			deal(i + 1, left - 1);
			masks[suit] = previous;
		}
	};
	masks[0] = boardMasks[0];
	masks[1] = boardMasks[1];
	masks[2] = boardMasks[2];
	masks[3] = boardMasks[3];
	deal(0, missing);
	onProgress?.(done, total);

	return {
		boards: done,
		hands: Array.from({ length: players }, (_, p) => ({
			win: wins[p] / done,
			tie: ties[p] / done,
			equity: shares[p] / done,
		})),
	};
}
