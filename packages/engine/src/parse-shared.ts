import type { Action, HandRecord, Seat } from "./hand";
import { awardPots, type State, validate } from "./rules";
import { rankShowdown, tableChip } from "./showdown";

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

/**
 * What each seat wins by the cards, ranked by `rankShowdown`, the rule the
 * table's award step uses too. Undefined when the cards can't say (see
 * `rankShowdown`). No rake is taken.
 *
 * `range` is, by seat, the least and the most a site may pay it when the
 * odd chips of the pots it shares go to any of the players sharing them: in
 * a pot (or a run of the board) of n chips shared by k players, each gets
 * n / k rounded down and at most all n mod k odd chips on top. A chip is the
 * table's smallest (`tableChip`): 5 cents in a PokerStars cash hand of 2008,
 * where $0.85 shared by two pays $0.40 to $0.45 (#97, item 2). A pot run
 * twice is halved first, and either half may go to either run, so a seat is
 * held to what one of the two ways round can pay it (#97, item 9, from the
 * review of #94, R3). A pot one player wins gives that player exactly what
 * the engine gives.
 */
export function awardsByCards(
	hand: HandRecord,
	final: State,
):
	| {
			awards: Record<number, number>;
			range: Record<number, [number, number]>;
	  }
	| undefined {
	const ranks = rankShowdown(hand, final.pots);
	if (!ranks) return undefined;
	const chip = tableChip(hand);
	const awards: Record<number, number> = {};
	const range: Record<number, [number, number]> = {};
	const runs = ranks.secondRank ? [ranks.rank, ranks.secondRank] : [ranks.rank];
	for (const pot of final.pots) {
		const won = awardPots({ ...final, pots: [pot] }, ranks);
		for (const [seat, n] of Object.entries(won))
			if (n > 0) awards[Number(seat)] = (awards[Number(seat)] ?? 0) + n;
		// The players with the best hand in the pot on each run, as `awardPots`
		// finds them.
		const sharers = runs.map((rank) => {
			if (pot.eligible.length === 1) return pot.eligible;
			const best = Math.max(...pot.eligible.map(rank));
			return pot.eligible.filter((seat) => rank(seat) === best);
		});
		// The pot in chips, and its shares on each run, either way round.
		const n = pot.amount / chip;
		const half = Math.ceil(n / 2);
		const ways =
			runs.length === 2
				? [
						[half, n - half],
						[n - half, half],
					]
				: [[n]];
		for (const seat of new Set(sharers.flat())) {
			// The least and the most a share of `size` chips pays a sharer on
			// run `r`: an even share, and an even share and all its odd chips.
			const pays = (size: number, r: number, most: boolean) => {
				const k = sharers[r].length;
				if (!sharers[r].includes(seat)) return 0;
				return Math.floor(size / k) + (most ? size % k : 0);
			};
			const sum = (way: number[], most: boolean) =>
				way.reduce((total, size, r) => total + pays(size, r, most), 0);
			const [least, most] = range[seat] ?? [0, 0];
			range[seat] = [
				least + Math.min(...ways.map((w) => sum(w, false))) * chip,
				most + Math.max(...ways.map((w) => sum(w, true))) * chip,
			];
		}
	}
	return { awards, range };
}

/**
 * Reports, on `line`, collected lines (`paid`, by seat) that pay other seats
 * than the cards say win (`awardsByCards`), so a history that pays the losing
 * hand is refused (#43, R2). Who wins a pot doesn't depend on the rake. The
 * amounts are compared too when there is no rake, since how a site splits the
 * rake across pots is only estimated (#36, R13 and #43, R3). A seat that
 * shares a pot is held to an even share and that pot's odd chips (`range`):
 * who gets the odd chips differs from the engine's rule in real hands (a real GGPoker pot of $0.38 shared three ways paid $0.14, $0.12
 * and $0.12, where the engine gives $0.13, $0.13 and $0.12), but a pot shared
 * $16.69 and $0.01 between two equal hands is refused (#72, from the review
 * of #76, N6).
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
	const { awards, range } = result;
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
	if (hand.rake !== 0) return;
	for (const seat of byCards) {
		const got = text.paid.get(seat) ?? 0;
		const [least, most] = range[seat] ?? [awards[seat], awards[seat]];
		if (got < least || got > most)
			text.fail(
				text.line,
				`The collected lines pay ${name(seat)} ${text.fmt(got)}, but the cards give ${least === most ? text.fmt(least) : `${text.fmt(least)} to ${text.fmt(most)}`}`,
			);
	}
}
