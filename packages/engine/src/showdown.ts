import { evaluate } from "./evaluator";
import type { Board, Card, HandRecord } from "./hand";
import type { Pot } from "./rules";

// Which hands are ranked at the end of a hand, and how. The table's award
// step (`packages/table`'s timeline) and the importers' winner check
// (`awardsByCards` in parse-shared.ts) both read the record through this, so
// the replay never ranks other hands than the check that let the history in
// (#72, from the review of #76, N5). The amounts are not shared: the check
// lets a shared pot's odd chips go to any sharer and compares no amounts in a
// raked hand, and the replay pays by the engine's rule.

/** A seat's hole cards as the record knows them: dealt, or else shown. */
export function holeCards(
	record: HandRecord,
	seat: number,
): readonly [Card, Card] | undefined {
	return (
		record.seats.find((s) => s.seat === seat)?.cards ??
		record.showdown?.find((e) => e.seat === seat && e.cards)?.cards
	);
}

/** Whether the record says the seat mucked at the showdown. */
export function mucks(record: HandRecord, seat: number): boolean {
	return !!record.showdown?.some((e) => e.seat === seat && e.type === "muck");
}

export const boardCards = (b: Board | undefined): Card[] =>
	b
		? [
				...(b.flop ?? []),
				...(b.turn ? [b.turn] : []),
				...(b.river ? [b.river] : []),
			]
		: [];

/**
 * How the cards rank the players of `pots`, the pots at the end of a finished
 * hand, for `awardPots`: a mucked hand loses to every other (-1), and a hand
 * nobody saw is ranked only when it is the one hand left in its pot, where any
 * rank wins. A second board is ranked only when it has all five cards.
 *
 * Undefined when the record can't settle every pot: a pot with no player left
 * who didn't muck, a pot two or more players contest without all their hands
 * known, or a contested pot with a board short of five cards.
 */
export function rankShowdown(
	record: HandRecord,
	pots: readonly Pot[],
):
	| {
			rank: (seat: number) => number;
			secondRank?: (seat: number) => number;
	  }
	| undefined {
	const board = boardCards(record.board);
	for (const pot of pots) {
		const left = pot.eligible.filter((seat) => !mucks(record, seat));
		if (left.length === 0) return undefined;
		if (
			left.length > 1 &&
			(board.length < 5 || !left.every((seat) => holeCards(record, seat)))
		)
			return undefined;
	}
	const rankOn = (cards: Card[]) => (seat: number) => {
		if (mucks(record, seat)) return -1;
		const hole = holeCards(record, seat);
		return hole && cards.length === 5 ? evaluate([...hole, ...cards]).value : 0;
	};
	const second = boardCards(record.secondBoard);
	return {
		rank: rankOn(board),
		secondRank: second.length === 5 ? rankOn(second) : undefined,
	};
}
