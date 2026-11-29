import { evaluate } from "./evaluator";
import type { Board, Card, HandRecord } from "./hand";
import { potRakes, splitRake } from "./rake";
import { awardPots, type Pot, type State } from "./rules";

// Which hands are ranked at the end of a hand, and how. The table's award
// step (`packages/table`'s timeline) and the importers' winner check
// (`awardsByCards` in parse-shared.ts) both read the record through this, so
// the replay never ranks other hands than the check that let the history in
// (#72, from the review of #76, N5). The amounts are not shared: the check
// lets a shared pot's odd chips go to any sharer and compares no amounts in a
// raked hand, and the replay pays by `payout`, the site's rule as far as real
// hands show it (#97).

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

/**
 * The table's smallest chip, which a shared pot is paid in: 5 for a
 * PokerStars cash hand played before 2009 whose every amount is a multiple of
 * 5, and 1 for any other hand (#97, item 2).
 *
 * Of the real PokerStars cash hands on the machine this was built on, every
 * one from 2008 (55,491, played from January to September 2008 at
 * $0.10/$0.25 and $0.25/$0.50) has every amount in 5-cent steps, and each of
 * the 257 raked and 28 unraked pots shared unevenly among them was paid in
 * 5-cent chips: $0.85 shared by two as $0.45 and $0.40, by three as $0.30,
 * $0.30 and $0.25. The hands of November 2009 and later pay a shared pot to
 * the cent. When PokerStars stopped is not known: 2009 is a guess between
 * those dates.
 */
export function tableChip(record: HandRecord): number {
	const source = record.source;
	if (
		record.tournament ||
		record.currency === "chips" ||
		source?.site !== "PokerStars" ||
		!(Date.parse(source.playedAt) < Date.UTC(2009, 0, 1))
	)
		return 1;
	const amounts = [
		record.sb,
		record.bb,
		record.ante,
		record.straddle ?? 0,
		record.rake,
		...record.seats.map((s) => s.stack),
		...record.actions.map((a) => ("amount" in a ? a.amount : 0)),
	];
	return amounts.every((n) => n % 5 === 0) ? 5 : 1;
}

/** What one pot pays: its rake, and its share and payments on each run. */
export interface PotPayout {
	/** What the rake takes from the pot. */
	rake: number;
	/**
	 * What the pot pays after the rake, on each run: one share, or two for a
	 * hand run twice, the first run's first.
	 */
	shares: number[];
	/** What each share pays each seat, run by run. */
	paid: Record<number, number>[];
}

/** What a finished hand pays, by `payout`. */
export interface Payout {
	/** Each of the state's pots, main pot first. */
	pots: PotPayout[];
	/**
	 * What each run pays each seat in all, run by run: one run, or two for a
	 * hand run twice. Every seat of the state has an entry.
	 */
	runs: Record<number, number>[];
	/** What each seat wins in all. Every seat of the state has an entry. */
	awards: Record<number, number>;
	/**
	 * Whether who is paid what depends on how the site split the hand's rake
	 * across pots, which the record doesn't hold: a raked hand from a site
	 * whose split is estimated, with side pots that pay more than one
	 * player. The amounts are then the estimate's, and the history may pay
	 * otherwise.
	 */
	estimated: boolean;
}

/** The seats `awardPots` pays a pot to on one run, clockwise from the button. */
function winners(
	pot: Pot,
	rank: (seat: number) => number,
	button: number,
): number[] {
	const ranked = pot.eligible.map((seat) => ({
		seat,
		rank: pot.eligible.length === 1 ? 0 : rank(seat),
	}));
	const best = Math.max(...ranked.map((p) => p.rank));
	const seats = ranked.filter((p) => p.rank === best).map((p) => p.seat);
	const sorted = [...seats].sort((a, b) => a - b);
	return [
		...sorted.filter((n) => n > button),
		...sorted.filter((n) => n <= button),
	];
}

/**
 * What the pots at the end of a finished hand pay each seat, by the rule of
 * `site` (the site the hand came from, unless an exporter writes it for
 * another), as far as real hands show that site's rule (#97). The replay pays
 * by this, and each exporter writes its collected lines by it, so the
 * replay, the export and the history agree wherever the record can say.
 *
 * - **The rake** comes off each pot as the site takes it: PokerStars'
 *   (`potRakes`) and GGPoker's (`splitRake`) splits are estimates, since the
 *   record keeps only the hand's rake. A hand from no site, such as one
 *   built in the editor, gives the rake from the pots in order, main pot
 *   first, as `awardPots` does.
 * - **A shared pot** gives each player an even share and the odd chips one
 *   at a time from the first player after the button, as `awardPots` does,
 *   in the table's smallest chip (`tableChip`).
 * - **A pot run twice** is halved after the rake. In a GGPoker hand the half
 *   with the odd chip goes to the run whose winner sits first after the
 *   button (to the first run when that player wins both): of the 190 real
 *   GGPoker hands run twice on the machine this was built on, this gives
 *   every collected line of 189, and giving the odd chip to the first run
 *   gives 172 (review of #96, R2). In a hand from any other site the first
 *   run has it, as in `awardPots`; no other site's text is known to run a
 *   board twice.
 *
 * Throws what `awardPots` throws: a rake that isn't a whole number of chips
 * from 0 to the pot, or a pot with nobody in it.
 */
export function payout(
	record: HandRecord,
	state: State,
	ranks: {
		rank: (seat: number) => number;
		secondRank?: (seat: number) => number;
	},
	site: string | undefined = record.source?.site,
): Payout {
	const rake = record.rake;
	const total = state.pots.reduce((sum, p) => sum + p.amount, 0);
	if (!Number.isSafeInteger(rake) || rake < 0 || rake > total)
		throw new Error("Invalid rake");
	const chip = tableChip(record);
	// In chips: every amount of a hand that has a chip larger than 1 is a
	// whole number of them (`tableChip`).
	const amounts = state.pots.map((p) => p.amount / chip);
	const rakes =
		site === "PokerStars"
			? potRakes(amounts, rake / chip)
			: site === "GGPoker"
				? splitRake(
						state.pots.map((p, k) => ({ ...p, amount: amounts[k] })),
						rake / chip,
						record.deductions,
					)
				: inOrder(amounts, rake / chip);
	const boards = ranks.secondRank
		? [ranks.rank, ranks.secondRank]
		: [ranks.rank];
	const none = () =>
		Object.fromEntries(state.players.map((p) => [p.seat, 0])) as Record<
			number,
			number
		>;
	const runs = boards.map(none);
	const pots = state.pots.map((pot, k): PotPayout => {
		const net = amounts[k] - rakes[k];
		let shares = [net];
		if (boards.length === 2) {
			const [one, two] = boards.map((rank) =>
				winners(pot, rank, state.buttonSeat),
			);
			const first = winners(
				{ ...pot, eligible: [...new Set([...one, ...two])] },
				() => 0,
				state.buttonSeat,
			)[0];
			const big = Math.ceil(net / 2);
			shares =
				site !== "GGPoker" || one.includes(first)
					? [big, net - big]
					: [net - big, big];
		}
		const paid = shares.map((share, run) => {
			const won = awardPots(
				{ ...state, pots: [{ ...pot, amount: share }] },
				{ rank: boards[run] },
			);
			const out: Record<number, number> = {};
			for (const [seat, n] of Object.entries(won))
				if (n > 0) {
					out[+seat] = n * chip;
					runs[run][+seat] += n * chip;
				}
			return out;
		});
		return {
			rake: rakes[k] * chip,
			shares: shares.map((n) => n * chip),
			paid,
		};
	});
	const awards = none();
	for (const run of runs)
		for (const [seat, n] of Object.entries(run)) awards[+seat] += n;
	// The split can't change what anyone gets only when one seat wins every
	// pot.
	const paidSeats = Object.values(awards).filter((n) => n > 0).length;
	return {
		pots,
		runs,
		awards,
		estimated:
			rake > 0 &&
			(site === "PokerStars" || site === "GGPoker") &&
			pots.length > 1 &&
			paidSeats > 1,
	};
}

/** The rake from each pot in order, main pot first, as `awardPots` takes it. */
function inOrder(pots: number[], rake: number): number[] {
	let left = rake;
	return pots.map((p) => {
		const r = Math.min(left, p);
		left -= r;
		return r;
	});
}
