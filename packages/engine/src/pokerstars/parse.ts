import {
	type Action,
	type Board,
	type Card,
	card,
	fingerprint,
	type HandRecord,
	type Seat,
} from "../hand";
import { replay, validate } from "../rules";
import { formatAmount, fromRoman, parseAmount, parseTime } from "./format";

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

// Lines are trimmed at the end before matching, so no pattern ends in `\s*$`:
// that and other overlapping repeats made long pasted lines take seconds.
// Older files start with "PokerStars Game #"; any other "PokerStars … Hand #"
// starts a hand too, so an unsupported variant gives one error, not one per line.
const HAND_START = /^PokerStars [^#\n]*(?:Hand|Game) #\d/;
const CASH_HEADER =
	/^PokerStars (?:Zoom )?(?:Hand|Game) #(\d+): +Hold'em No Limit \(([^/ ]+)\/([^/ )]+)(?: ([A-Z]{3}))?\) - (.+)$/;
// Heads-up and shootout tournaments write "Match Round I, " before the level;
// the record has no place for the round, so it is read and left out.
const TOURNAMENT_HEADER =
	/^PokerStars (?:Zoom )?(?:Hand|Game) #(\d+): +(?:Zoom )?Tournament #(\d+), (.+?) Hold'em No Limit - (?:Match Round [IVXLCDM]+, )?Level ([IVXLCDM]+) \((\d+)\/(\d+)\) - (.+)$/;
// 2005 table lines have no "N-max"; see `tableSize` below.
const TABLE =
	/^Table '(.+)' (?:(\d+)-max )?(?:\(Play Money\) )?Seat #(\d+) is the button/;
/** "*** FIRST FLOP ***" and the like: a hand run twice. */
const RUN_TWICE =
	/^\*\*\* (?:FIRST|SECOND) (?:FLOP|TURN|RIVER|SHOW DOWN) \*\*\*/;
const SEAT =
	/^Seat (\d+): (.+) \((\S+) in chips(?:, \S+ bounty)?\)( is sitting out| out of hand.*)?$/;
const COLLECTED = /^(.+) collected (\S+) from ((?:main |side )?pot(?:-\d+)?)$/;

// No pattern here starts anywhere in the line and ends in `.*$`: on a long
// line with a lone carriage return, which `.` doesn't match, that is quadratic
// (#36, R6). `test` doesn't need the rest of the line.
const CASH_OUT = / cashed out the hand for /;

/** Lines PokerStars writes that the hand record has no place for. */
const IGNORED = [
	/ said, "/,
	/ joins the table at seat #\d+$/,
	/ leaves the table$/,
	/ is connected$/,
	/ is disconnected$/,
	/ has timed out(?: while (?:being )?disconnected)?$/,
	/ has returned$/,
	/ is sitting out$/,
	/ sits out$/,
	/ finished the tournament(?: in \d+(?:st|nd|rd|th) place)?(?: and received |$)/,
	// "receives" is what PokerStars is believed to write; no real file confirms it.
	/ wins the tournament and receive[sd] /,
	/ wins \S+ for eliminating /,
	/ wins the \S+ bounty for eliminating /,
	/ re-buys and receives /,
	/ was removed from the table for failing to post$/,
	/ will be allowed to play after the button$/,
	CASH_OUT,
];

/** Parses one or more PokerStars No Limit Hold'em hand histories, cash or tournament. */
export function parsePokerStars(text: string): ParseResult {
	const lines = text.replace(/^﻿/, "").split(/\r?\n/);
	const hands: HandRecord[] = [];
	const errors: ParseError[] = [];
	let dropped = false;
	const report = (e: ParseError) => {
		if (errors.length < MAX_ERRORS) errors.push(e);
		else dropped = true;
	};
	let start = -1;
	let inSummary = false;
	// Text outside a hand gives one error per stretch, not one per line.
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
		if (HAND_START.test(line)) {
			flush(i);
			start = i;
			inSummary = false;
			inJunk = false;
		} else if (start >= 0) {
			// A hand ends at the first blank line after its summary starts.
			if (line.trim() === "*** SUMMARY ***") inSummary = true;
			else if (inSummary && line.trim() === "") flush(i);
		} else if (line.trim() !== "" && !inJunk) {
			inJunk = true;
			report({ line: i + 1, message: "Expected a PokerStars hand header" });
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

function parseHand(
	rawLines: string[],
	firstLine: number,
): { hand?: HandRecord; errors: ParseError[] } {
	const lines = rawLines.map((l) => l.trimEnd());
	const errors: ParseError[] = [];
	const fail = (i: number, message: string) => {
		if (errors.length <= MAX_ERRORS)
			errors.push({
				line: firstLine + Math.min(i, lines.length - 1),
				message,
			});
	};
	const done = () => ({ errors });

	const cash = CASH_HEADER.exec(lines[0]);
	const tour = cash ? null : TOURNAMENT_HEADER.exec(lines[0]);
	if (!cash && !tour) {
		fail(
			0,
			"Unsupported header: expected a No Limit Hold'em cash or tournament hand",
		);
		return done();
	}
	if (cash && !cash[4] && /[$€£]/.test(cash[2] + cash[3])) {
		fail(0, "Unsupported header: cash stakes with no currency code");
		return done();
	}
	const money = !!cash?.[4];
	const amount = (text: string) => parseAmount(text, money);
	const currency = cash?.[4] ?? "chips";
	const handId = (cash ?? tour)?.[1] as string;
	const timeText = (cash ? cash[5] : tour?.[7]) as string;
	const playedAt = parseTime(timeText);
	if (!playedAt) fail(0, `Unrecognised time "${timeText}"`);
	const sb = amount((cash ? cash[2] : tour?.[5]) as string);
	const bb = amount((cash ? cash[3] : tour?.[6]) as string);
	if (sb === null || bb === null) fail(0, "Unrecognised blinds");
	let tournament: HandRecord["tournament"];
	if (tour) {
		const level = fromRoman(tour[4]);
		if (level === null) fail(0, `Unrecognised level "${tour[4]}"`);
		const name = tour[3].trim();
		let buyIn = 0;
		for (const part of name.matchAll(/[$€£](\d+(?:\.\d{1,2})?)/g))
			buyIn += parseAmount(part[1], true) ?? 0;
		tournament = {
			id: tour[2],
			name,
			buyIn,
			level: level ?? 0,
			playersLeft: 0,
			payouts: [],
		};
	}

	const table = TABLE.exec(lines[1] ?? "");
	if (!table) {
		fail(1, "Expected the table line");
		return done();
	}
	// A 2005 table line doesn't say the table's size. The record needs one, so
	// it is taken as 9, the most a record allows; a seat past 9 is refused below.
	const tableSize = table[2] ? Number(table[2]) : 9;
	const buttonSeat = Number(table[3]);

	const seats: Seat[] = [];
	const cards = new Map<number, readonly [Card, Card]>();
	const absent = new Set<string>();
	let i = 2;
	for (; i < lines.length && lines[i].startsWith("Seat "); i++) {
		const m = SEAT.exec(lines[i]);
		const stack = m ? amount(m[3]) : null;
		if (!m || stack === null) {
			fail(i, "Unrecognised seat line");
			continue;
		}
		// In a tournament a seat that is sitting out is still dealt in: it posts
		// and is folded. In a cash game it is not dealt in.
		if (m[4] && !(tour && m[4] === " is sitting out")) absent.add(m[2]);
		else seats.push({ seat: Number(m[1]), name: m[2], stack });
	}
	if (seats.length < 2) fail(i, "Expected at least two seated players");
	// Longest names first, so "Bob: " never matches a line by "Bob: Jr".
	const names = [...seats.map((s) => s.name), ...absent].sort(
		(a, b) => b.length - a.length,
	);
	const seatOf = new Map(seats.map((s) => [s.name, s.seat]));

	const actions: Action[] = [];
	const actionLines: number[] = [];
	const showdown: NonNullable<HandRecord["showdown"]>[number][] = [];
	const board: { flop?: [Card, Card, Card]; turn?: Card; river?: Card } = {};
	let heroSeat: number | undefined;
	let street: Action["street"] = "preflop";
	let section: "posts" | "actions" | "summary" = "posts";
	let rake = 0;
	let sawSummary = false;
	let summaryLine = lines.length - 1;
	let totalPot: { line: number; amount: number } | undefined;
	const collected: {
		line: number;
		name: string;
		amount: number;
		label: string;
	}[] = [];
	const summaryWon = new Map<number, { line: number; amount: number }>();

	const holeCards = (a: string, b: string, at: number) => {
		if (!card(a) || !card(b)) {
			fail(at, "Invalid cards");
			return null;
		}
		return [a, b] as const;
	};
	// The same two cards may be listed in another order in another place; the
	// order first read is kept (#36).
	const remember = (seat: number, hole: readonly [Card, Card]) => {
		const known = cards.get(seat);
		if (known && [...known].sort().join() !== [...hole].sort().join())
			fail(i, "Conflicting hole cards");
		if (!known) cards.set(seat, hole);
	};

	for (; i < lines.length; i++) {
		const line = lines[i];
		if (line.trim() === "") continue;
		if (section === "summary") {
			const pot = /^Total pot (\S+) (?:Main pot .*?)?\| Rake (\S+)/.exec(line);
			if (pot) {
				const total = amount(pot[1]);
				const r = amount(pot[2]);
				if (total === null) fail(i, "Unrecognised total pot");
				else totalPot = { line: i, amount: total };
				if (r === null) fail(i, "Unrecognised rake");
				else rake = r;
				continue;
			}
			if (/^Board \[[^\]]*\]\s*$/.test(line)) continue;
			const seatLine =
				/^Seat (\d+): .*?(?:showed|mucked) \[(\S\S) (\S\S)\]/.exec(line);
			if (seatLine) {
				const seat = Number(seatLine[1]);
				const hole = holeCards(seatLine[2], seatLine[3], i);
				if (hole && seats.some((s) => s.seat === seat)) remember(seat, hole);
			}
			const won =
				/^Seat (\d+): .* (?:won|collected) \((\S+)\)(?: with .*)?$/.exec(line);
			if (won) {
				const n = amount(won[2]);
				if (n === null) fail(i, "Unrecognised amount");
				else summaryWon.set(Number(won[1]), { line: i, amount: n });
			}
			if (/^Seat \d+: /.test(line)) continue;
			fail(i, "Unrecognised summary line");
			continue;
		}
		if (line.startsWith("*** ")) {
			const marker = line.trimEnd();
			if (RUN_TWICE.test(marker)) {
				fail(i, "Run it twice is not supported");
				return done();
			}
			const flop = /^\*\*\* FLOP \*\*\* \[(\S\S) (\S\S) (\S\S)\]$/.exec(marker);
			const turn = /^\*\*\* TURN \*\*\* \[[^\]]+\] \[(\S\S)\]$/.exec(marker);
			const river = /^\*\*\* RIVER \*\*\* \[[^\]]+\] \[(\S\S)\]$/.exec(marker);
			if (marker === "*** HOLE CARDS ***") section = "actions";
			else if (flop?.slice(1).every(card)) {
				board.flop = flop.slice(1) as [Card, Card, Card];
				street = "flop";
			} else if (turn && card(turn[1])) {
				board.turn = turn[1];
				street = "turn";
			} else if (river && card(river[1])) {
				board.river = river[1];
				street = "river";
			} else if (marker === "*** SHOW DOWN ***") {
				// Shows and mucks are read wherever they appear.
			} else if (marker === "*** SUMMARY ***") {
				section = "summary";
				sawSummary = true;
				summaryLine = i;
			} else fail(i, "Unrecognised section marker");
			continue;
		}
		const dealt = /^Dealt to (.+?) \[(\S\S) (\S\S)\]\s*$/.exec(line);
		if (dealt) {
			const seat = seatOf.get(dealt[1]);
			const hole = holeCards(dealt[2], dealt[3], i);
			if (seat === undefined) fail(i, `Unknown player "${dealt[1]}"`);
			else if (hole) {
				heroSeat = seat;
				remember(seat, hole);
			}
			continue;
		}
		// Uncalled bets and pot awards follow from the actions, so they are not
		// stored; the awards are checked against the replay below.
		if (/^Uncalled bet \(\S+\) returned to .+$/.test(line)) continue;
		const won = COLLECTED.exec(line);
		if (won) {
			const n = amount(won[2]);
			if (n === null) fail(i, "Unrecognised amount");
			else collected.push({ line: i, name: won[1], amount: n, label: won[3] });
			continue;
		}
		const name = names.find((n) => line.startsWith(`${n}: `));
		if (IGNORED.some((re) => re.test(line))) continue;
		if (name === undefined) {
			fail(i, "Unrecognised line");
			continue;
		}
		const seat = seatOf.get(name);
		const rest = line.slice(name.length + 2).trimEnd();
		if (seat === undefined) {
			fail(i, `"${name}" is not dealt in`);
			continue;
		}
		const push = (a: Action) => {
			actions.push(a);
			actionLines.push(i);
		};
		const post =
			/^posts (the ante|small blind|big blind|small & big blinds) (\S+)(?: and is all-in)?$/.exec(
				rest,
			);
		if (post) {
			const n = amount(post[2]);
			if (n === null) fail(i, "Unrecognised amount");
			else if (section !== "posts") fail(i, "Forced post after the deal");
			else if (post[1] === "the ante")
				push({ seat, street, type: "post", kind: "ante", amount: n });
			else if (post[1] === "small blind")
				push({
					seat,
					street,
					type: "post",
					kind: actions.some((a) => a.type === "post" && a.kind === "sb")
						? "dead"
						: "sb",
					amount: n,
				});
			else if (post[1] === "big blind")
				push({
					seat,
					street,
					type: "post",
					kind: actions.some((a) => a.type === "post" && a.kind === "bb")
						? "extraBb"
						: "bb",
					amount: n,
				});
			else {
				// A returning player's live big blind plus a dead small blind.
				const live = Math.min(n, bb ?? n);
				push({ seat, street, type: "post", kind: "extraBb", amount: live });
				if (n > live)
					push({ seat, street, type: "post", kind: "dead", amount: n - live });
			}
			continue;
		}
		if (rest === "doesn't show hand") continue;
		if (rest === "mucks hand") {
			showdown.push({ seat, type: "muck" });
			continue;
		}
		const shows = /^shows \[(\S\S) (\S\S)\]/.exec(rest);
		if (shows) {
			const hole = holeCards(shows[1], shows[2], i);
			if (hole) {
				showdown.push({ seat, type: "show", cards: hole });
				remember(seat, hole);
			}
			continue;
		}
		// A fold may show one card or both, as in "folds [Ks]" and
		// "folds [Th 3d]". The record has no place for one card, and both forms
		// are read as a plain fold: the shown cards are not kept.
		const move =
			/^(folds)(?: \[\S\S(?: \S\S)?\])?$/.exec(rest) ??
			/^(checks)$/.exec(rest) ??
			/^(calls|bets) (\S+)(?: and is all-in)?$/.exec(rest) ??
			/^(raises) \S+ to (\S+)(?: and is all-in)?$/.exec(rest);
		if (!move) {
			fail(i, "Unrecognised action");
			continue;
		}
		if (section !== "actions") {
			fail(i, "Action before *** HOLE CARDS ***");
			continue;
		}
		if (move[1] === "folds" || move[1] === "checks") {
			push({ seat, street, type: move[1] === "folds" ? "fold" : "check" });
			continue;
		}
		const n = amount(move[2]);
		if (n === null) {
			fail(i, "Unrecognised amount");
			continue;
		}
		const type =
			move[1] === "calls" ? "call" : move[1] === "bets" ? "bet" : "raise";
		push({ seat, street, type, amount: n });
	}
	if (!sawSummary) fail(lines.length - 1, "Missing *** SUMMARY ***");
	if (errors.length || sb === null || bb === null || !playedAt) return done();

	const antes = actions.filter((a) => a.type === "post" && a.kind === "ante");
	const bbSeat = actions.find(
		(a) => a.type === "post" && a.kind === "bb",
	)?.seat;
	const bbAnte = antes.length === 1 && antes[0].seat === bbSeat;
	const anteAmounts = antes.map((a) => ("amount" in a ? a.amount : 0));
	// A short big blind who is all-in on the posts paid less than the nominal
	// ante, which PokerStars sets equal to the big blind.
	const bbAllIn =
		actions
			.filter((a) => a.type === "post" && a.seat === bbSeat)
			.reduce((sum, a) => sum + ("amount" in a ? a.amount : 0), 0) ===
		seats.find((s) => s.seat === bbSeat)?.stack;
	const hand: HandRecord = {
		version: 2,
		schemaVersion: 2,
		game: "NLHE",
		tableSize,
		sb,
		bb,
		ante:
			antes.length === 0
				? 0
				: bbAnte && bbAllIn
					? bb
					: Math.max(...anteAmounts),
		anteType: antes.length === 0 ? "none" : bbAnte ? "bb" : "each",
		currency,
		seats: seats.map((s) => {
			const hole = cards.get(s.seat);
			return hole ? { ...s, cards: hole } : s;
		}),
		buttonSeat,
		...(heroSeat === undefined ? {} : { heroSeat }),
		actions,
		board: board as Board,
		...(showdown.length ? { showdown } : {}),
		rake,
		tableName: table[1],
		...(tournament ? { tournament } : {}),
		source: {
			site: "PokerStars",
			originalHandId: handId,
			playedAt,
			headerTime: timeText,
			rawText: rawLines.join("\n"),
		},
	};
	for (const e of validate(hand)) {
		const index = /^actions\.(\d+)/.exec(e.path);
		const at = index ? (actionLines[Number(index[1])] ?? summaryLine) : 0;
		fail(at, `${e.reason} (${e.path})`);
	}
	if (errors.length) return done();
	checkAgainstReplay(hand, {
		fail,
		fmt: (n) => formatAmount(n, currency, money),
		seatOf,
		summaryLine,
		totalPot,
		collected,
		summaryWon,
	});
	if (errors.length) return done();
	const source = hand.source as NonNullable<HandRecord["source"]>;
	return {
		hand: { ...hand, source: { ...source, fingerprint: fingerprint(hand) } },
		errors,
	};
}

/**
 * Compares what the text states (the total pot, the rake, each `collected`
 * line and the summary's won amounts) with what replaying the parsed actions
 * gives, so a truncated or self-contradicting hand is rejected.
 */
function checkAgainstReplay(
	hand: HandRecord,
	text: {
		fail: (line: number, message: string) => void;
		fmt: (n: number) => string;
		seatOf: Map<string, number>;
		summaryLine: number;
		totalPot?: { line: number; amount: number };
		collected: { line: number; name: string; amount: number; label: string }[];
		summaryWon: Map<number, { line: number; amount: number }>;
	},
) {
	const { fail, fmt } = text;
	const final = replay(hand).at(-1);
	if (!final) return;
	const contenders = final.players.filter((p) => !p.folded);
	const boardCards =
		(hand.board.flop ? 3 : 0) +
		(hand.board.turn ? 1 : 0) +
		(hand.board.river ? 1 : 0);
	if (final.toAct !== null)
		fail(
			text.summaryLine,
			`The hand has not finished: seat ${final.toAct} is still to act`,
		);
	else if (contenders.length > 1 && boardCards < 5)
		fail(
			text.summaryLine,
			"The hand has not finished: the board is incomplete",
		);

	const pots = final.pots;
	const potTotal = pots.reduce((sum, p) => sum + p.amount, 0);
	if (!text.totalPot) {
		fail(text.summaryLine, "Missing the Total pot line");
		return;
	}
	if (text.totalPot.amount !== potTotal)
		fail(
			text.totalPot.line,
			`Total pot ${fmt(text.totalPot.amount)} does not match the actions, which give ${fmt(potTotal)}`,
		);
	if (hand.rake > potTotal) {
		fail(
			text.totalPot.line,
			`Rake ${fmt(hand.rake)} is more than the pot, ${fmt(potTotal)}`,
		);
		return;
	}
	// A player who cashes out is paid outside the pot, but the pot is still
	// collected and summarised as usual, so it is checked like any other (#36,
	// R17).
	const potIndex = (label: string) =>
		label === "pot" || label === "main pot"
			? 0
			: label === "side pot"
				? 1
				: Number(label.slice("side pot-".length));
	const bySeat = new Map<number, number>();
	const byPot = new Map<number, { line: number; amount: number }>();
	let sum = 0;
	for (const c of text.collected) {
		const seat = text.seatOf.get(c.name);
		const k = potIndex(c.label);
		if (seat === undefined || !pots[k]?.eligible.includes(seat)) {
			fail(c.line, `"${c.name}" collects a pot but is not in it`);
			continue;
		}
		sum += c.amount;
		bySeat.set(seat, (bySeat.get(seat) ?? 0) + c.amount);
		const pot = byPot.get(k);
		byPot.set(k, {
			line: pot?.line ?? c.line,
			amount: (pot?.amount ?? 0) + c.amount,
		});
	}
	const net = potTotal - hand.rake;
	if (sum !== net)
		fail(
			text.collected[0]?.line ?? text.summaryLine,
			`Collected amounts add up to ${fmt(sum)}, but the pot less rake is ${fmt(net)}`,
		);
	// The record keeps only the hand's rake, and how PokerStars splits it across
	// pots is only estimated (`potRakes` in export.ts), so each pot is checked
	// only when there is no rake.
	else if (hand.rake === 0)
		for (const [k, pot] of byPot)
			if (pot.amount !== pots[k].amount)
				fail(
					pot.line,
					`Collected ${fmt(pot.amount)} from ${text.collected.find((c) => c.line === pot.line)?.label}, but that pot is ${fmt(pots[k].amount)}`,
				);
	for (const s of hand.seats) {
		const stated = text.summaryWon.get(s.seat);
		const got = bySeat.get(s.seat) ?? 0;
		if (stated && stated.amount !== got)
			fail(
				stated.line,
				`The summary says ${s.name} won ${fmt(stated.amount)}, but the collected lines give ${fmt(got)}`,
			);
	}
}
