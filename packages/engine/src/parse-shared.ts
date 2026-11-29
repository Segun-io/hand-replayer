import { evaluate } from "./evaluator";
import type { Action, Board, Card, HandRecord, Seat } from "./hand";
import { awardPots, type State, validate } from "./rules";

// What the PokerStars and GGPoker importers share (#43, R8): splitting a text
// into hands, the cap on errors, the ante inferred from the posts, and
// `validate`'s errors placed on the lines they are about.

export interface ParseError {
	/** 1-based line number in the text given to the parser. */
	line: number;
	message: string;
}

export interface ParseResult {
	hands: HandRecord[];
	errors: ParseError[];
}

/** The most errors reported for one text; past it the list says it stopped. */
export const MAX_ERRORS = 100;

/**
 * The most seat lines a hand may have: as many as its table has seats, and
 * never more than 10. Every later line is tried against every name, so
 * without a bound a long list of seats takes seconds (#43, R6). A table of 10
 * is let through to `validate`, which refuses a table larger than 9 in its own
 * words, as before.
 */
export const seatLimit = (tableSize: number) => Math.min(tableSize, 10);

/** What reading one hand gives: the hand, or the errors that refused it. */
export interface HandResult {
	hand?: HandRecord;
	errors: ParseError[];
}

/**
 * Splits a text into hands and reads each with `parseHand`, which is given the
 * hand's lines and the line number of its first. A hand starts at a line
 * `start` matches and ends at the first blank line after its
 * `*** SUMMARY ***`, or where the next hand starts. Text outside a hand gives
 * one error per stretch, not one per line, and no more than `MAX_ERRORS`
 * errors are listed in all.
 */
export function parseHands(
	text: string,
	site: { start: RegExp; name: string },
	parseHand: (lines: string[], firstLine: number) => HandResult,
): ParseResult {
	const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
	const hands: HandRecord[] = [];
	const errors: ParseError[] = [];
	let dropped = false;
	const report = (e: ParseError) => {
		if (errors.length < MAX_ERRORS) errors.push(e);
		else dropped = true;
	};
	let start = -1;
	let inSummary = false;
	let inJunk = false;
	const flush = (end: number) => {
		if (start < 0) return;
		let last = end;
		while (last > start && lines[last - 1].trim() === "") last--;
		const result = parseHand(lines.slice(start, last), start + 1);
		if (result.hand) hands.push(result.hand);
		for (const e of result.errors) report(e);
		start = -1;
	};
	for (const [i, line] of lines.entries()) {
		if (site.start.test(line)) {
			flush(i);
			start = i;
			inSummary = false;
			inJunk = false;
		} else if (start >= 0) {
			if (line.trim() === "*** SUMMARY ***") inSummary = true;
			else if (inSummary && line.trim() === "") flush(i);
		} else if (line.trim() !== "" && !inJunk) {
			inJunk = true;
			report({ line: i + 1, message: `Expected a ${site.name} hand header` });
		}
	}
	flush(lines.length);
	if (dropped)
		errors.push({
			line: errors[errors.length - 1].line,
			message: `Too many errors: only the first ${MAX_ERRORS} are listed`,
		});
	return { hands, errors };
}

/**
 * The error list of one hand of `lineCount` lines starting at `firstLine`,
 * and `fail`, which adds an error at a line index into the hand (kept inside
 * it) until the list holds a little more than `MAX_ERRORS`.
 */
export function handErrors(lineCount: number, firstLine: number) {
	const errors: ParseError[] = [];
	const fail = (i: number, message: string) => {
		if (errors.length <= MAX_ERRORS)
			errors.push({
				line: firstLine + Math.min(i, lineCount - 1),
				message,
			});
	};
	return { errors, fail };
}

/**
 * The record's ante and ante type, from the antes posted: none, one from the
 * big blind alone (a big blind ante), or one from each player, whose nominal
 * amount is the largest posted. A short big blind who is all-in on the posts
 * paid less than the nominal big blind ante, which is taken to equal the big
 * blind, as PokerStars sets it.
 */
export function inferAnte(
	actions: Action[],
	seats: Seat[],
	bb: number,
): Pick<HandRecord, "ante" | "anteType"> {
	const antes = actions.filter((a) => a.type === "post" && a.kind === "ante");
	const bbSeat = actions.find(
		(a) => a.type === "post" && a.kind === "bb",
	)?.seat;
	const bbAnte = antes.length === 1 && antes[0].seat === bbSeat;
	const anteAmounts = antes.map((a) => ("amount" in a ? a.amount : 0));
	const bbAllIn =
		actions
			.filter((a) => a.type === "post" && a.seat === bbSeat)
			.reduce((sum, a) => sum + ("amount" in a ? a.amount : 0), 0) ===
		seats.find((s) => s.seat === bbSeat)?.stack;
	return {
		ante:
			antes.length === 0
				? 0
				: bbAnte && bbAllIn
					? bb
					: Math.max(...anteAmounts),
		anteType: antes.length === 0 ? "none" : bbAnte ? "bb" : "each",
	};
}

/**
 * Runs `validate` on a parsed hand and reports each error on the line it is
 * about: an action's error on that action's line (`actionLines`, by index
 * into `hand.actions`), one past the last action on the summary's line, and
 * any other on the header.
 */
export function failValidation(
	hand: HandRecord,
	actionLines: number[],
	summaryLine: number,
	fail: (line: number, message: string) => void,
) {
	for (const e of validate(hand)) {
		const index = /^actions\.(\d+)/.exec(e.path);
		const at = index ? (actionLines[Number(index[1])] ?? summaryLine) : 0;
		fail(at, `${e.reason} (${e.path})`);
	}
}

const boardCards = (b: Board | undefined): Card[] =>
	b
		? [
				...(b.flop ?? []),
				...(b.turn ? [b.turn] : []),
				...(b.river ? [b.river] : []),
			]
		: [];

/**
 * What each seat wins by the cards, read as the table's award step reads them
 * (`packages/table`'s timeline): a mucked hand loses, and a hand nobody saw
 * wins only a pot it is alone in. Undefined when the cards can't say: a pot
 * two or more players contest without all their hands known, or a board too
 * short to rank them on. No rake is taken. `split` says whether a pot was
 * shared, by a tie or between two runs of the board.
 */
export function awardsByCards(
	hand: HandRecord,
	final: State,
): { awards: Record<number, number>; split: boolean } | undefined {
	const known = new Map<number, readonly [Card, Card]>();
	for (const s of hand.seats) {
		const cards =
			s.cards ??
			hand.showdown?.find((e) => e.seat === s.seat && e.cards)?.cards;
		if (cards) known.set(s.seat, cards);
	}
	const mucked = (seat: number) =>
		!!hand.showdown?.some((e) => e.seat === seat && e.type === "muck");
	let contested = false;
	for (const pot of final.pots) {
		const left = pot.eligible.filter((seat) => !mucked(seat));
		if (left.length > 1) contested = true;
		if (left.length > 1 && !left.every((seat) => known.has(seat)))
			return undefined;
	}
	const board = boardCards(hand.board);
	const second = hand.secondBoard && boardCards(hand.secondBoard);
	if (contested && (board.length < 5 || (second && second.length < 5)))
		return undefined;
	const rankOn = (cards: Card[]) => (seat: number) => {
		const hole = known.get(seat);
		if (mucked(seat)) return -1;
		return hole && cards.length === 5 ? evaluate([...hole, ...cards]).value : 0;
	};
	const awards: Record<number, number> = {};
	let split = false;
	for (const pot of final.pots) {
		const won = awardPots(
			{ ...final, pots: [pot] },
			{
				rank: rankOn(board),
				secondRank: second ? rankOn(second) : undefined,
			},
		);
		const winners = Object.entries(won).filter(([, n]) => n > 0);
		if (winners.length > 1) split = true;
		for (const [seat, n] of winners)
			awards[Number(seat)] = (awards[Number(seat)] ?? 0) + n;
	}
	return { awards, split };
}

/**
 * Reports, on `line`, collected lines (`paid`, by seat) that pay other seats
 * than the cards say win (`awardsByCards`), so a history that pays the losing
 * hand is refused (#43, R2). Who wins a pot doesn't depend on the rake. The
 * amounts are compared too when there is no rake and no pot is shared: how a
 * site splits the rake across pots is only estimated (#36, R13 and #43, R3),
 * and who gets the odd chips of a shared pot differs from the engine's rule
 * in real hands (a real GGPoker pot of $0.38 shared three ways paid $0.14,
 * $0.12 and $0.12).
 */
export function failWrongWinners(
	hand: HandRecord,
	final: State,
	text: {
		paid: Map<number, number>;
		line: number;
		fail: (line: number, message: string) => void;
		fmt: (n: number) => string;
	},
) {
	const result = awardsByCards(hand, final);
	if (!result) return;
	const { awards } = result;
	const name = (seat: number) =>
		hand.seats.find((s) => s.seat === seat)?.name ?? `seat ${seat}`;
	const seats = (paid: (seat: number) => number) =>
		hand.seats.filter((s) => paid(s.seat) > 0).map((s) => s.seat);
	const byText = seats((seat) => text.paid.get(seat) ?? 0);
	const byCards = seats((seat) => awards[seat] ?? 0);
	const list = (s: number[]) => s.map(name).join(", ") || "no one";
	if (byText.join() !== byCards.join()) {
		text.fail(
			text.line,
			`The collected lines pay ${list(byText)}, but the cards give the pot to ${list(byCards)}`,
		);
		return;
	}
	if (hand.rake !== 0 || result.split) return;
	for (const seat of byCards) {
		const got = text.paid.get(seat) ?? 0;
		if (got !== awards[seat])
			text.fail(
				text.line,
				`The collected lines pay ${name(seat)} ${text.fmt(got)}, but the cards give ${text.fmt(awards[seat])}`,
			);
	}
}
