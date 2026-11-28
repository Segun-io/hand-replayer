import {
	type Action,
	type Board,
	type Card,
	card,
	type Deduction,
	fingerprint,
	type HandRecord,
	type Seat,
} from "../hand";
import {
	MAX_ERRORS,
	type ParseError,
	type ParseResult,
} from "../pokerstars/parse";
import { replay, validate } from "../rules";
import { formatAmount, parseAmount, parseTime } from "./format";

// Lines are trimmed at the end before matching, and no pattern has two
// unbounded repeats that can match the same text, so a long pasted line can't
// make a pattern take quadratic time.
const HAND_START = /^Poker Hand #/;
const CASH_HEADER =
	/^Poker Hand #([A-Z]{2}\d+): Hold'em No Limit +\((\S+)\/([^\s/)]+)\) - (.+)$/;
// Older headers put a space after the level number; the ante may sit inside
// the level, as in "Level1(50/100(10))" (only the synthetic sample has it).
const TOURNAMENT_HEADER =
	/^Poker Hand #([A-Z]{2}\d+): Tournament #(\d+), (.+?) Hold'em No Limit +- Level(\d+) ?\(([\d,]+)\/([\d,]+)(?:\([\d,]+\))?\) - (.+)$/;
const TABLE = /^Table '(.+)' (\d+)-max Seat #(\d+) is the button$/;
const SEAT = /^Seat (\d+): (.+) \((\S+) in chips\)$/;
const COLLECTED = /^(.+) collected (\S+) from pot$/;
const STREET_MARKER =
	/^\*\*\* (?:(FIRST|SECOND|THIRD) )?(FLOP|TURN|RIVER) \*\*\* (.+)$/;
const STREETS = ["flop", "turn", "river"] as const;

/** Lines about EV Cashout, which the hand record has no place for. */
const CASHOUT = [
	/^Chooses to EV Cashout$/,
	/^Receives Cashout \(\S+\)$/,
	/^Pays Cashout Risk \(\S+\)$/,
];

/**
 * Parses one or more GGPoker No Limit Hold'em hand histories, cash or
 * tournament. Each hand is checked with the rules engine, and what its text
 * states (the total pot, the collected amounts, the summary) is checked
 * against replaying its actions.
 */
export function parseGGPoker(text: string): ParseResult {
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
			report({ line: i + 1, message: "Expected a GGPoker hand header" });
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

interface Collected {
	line: number;
	name: string;
	amount: number;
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
	const money = !!cash;
	const amount = (text: string) => parseAmount(text, money);
	const handId = (cash ?? tour)?.[1] as string;
	const timeText = (cash ? cash[4] : tour?.[7]) as string;
	const playedAt = parseTime(timeText);
	if (!playedAt) fail(0, `Unrecognised time "${timeText}"`);
	const sb = amount((cash ? cash[2] : tour?.[5]) as string);
	const bb = amount((cash ? cash[3] : tour?.[6]) as string);
	if (sb === null || bb === null) fail(0, "Unrecognised blinds");
	let tournament: HandRecord["tournament"];
	if (tour) {
		const name = tour[3].trim();
		// The buy-in is the first dollar amount in the name, as in "$5.50" or
		// "H-04: $1,050 GGMasters High Rollers"; 0 when the name has none.
		const buyIn = /\$(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?\b/.exec(name);
		tournament = {
			id: tour[2],
			name,
			buyIn: buyIn ? (parseAmount(buyIn[0], true) ?? 0) : 0,
			level: Number(tour[4]),
			playersLeft: 0,
			payouts: [],
		};
	}

	const table = TABLE.exec(lines[1] ?? "");
	if (!table) {
		fail(1, "Expected the table line");
		return done();
	}
	const tableSize = Number(table[2]);
	const buttonSeat = Number(table[3]);

	const seats: Seat[] = [];
	let i = 2;
	for (; i < lines.length && lines[i].startsWith("Seat "); i++) {
		const m = SEAT.exec(lines[i]);
		const stack = m ? amount(m[3]) : null;
		if (!m || stack === null) fail(i, "Unrecognised seat line");
		else seats.push({ seat: Number(m[1]), name: m[2], stack });
	}
	if (seats.length < 2) fail(i, "Expected at least two seated players");
	// Longest names first, so "Bob: " never matches a line by "Bob: Jr".
	const names = seats.map((s) => s.name).sort((a, b) => b.length - a.length);
	const seatOf = new Map(seats.map((s) => [s.name, s.seat]));

	const actions: Action[] = [];
	const actionLines: number[] = [];
	const showdown: NonNullable<HandRecord["showdown"]>[number][] = [];
	const cards = new Map<number, readonly [Card, Card]>();
	const board: { flop?: [Card, Card, Card]; turn?: Card; river?: Card } = {};
	const second: typeof board = {};
	let heroSeat: number | undefined;
	let straddle: number | undefined;
	let street: Action["street"] = "preflop";
	let section: "posts" | "actions" | "summary" = "posts";
	let summaryLine = lines.length - 1;
	let sawSummary = false;
	let totalPot:
		| { line: number; amount: number; rake: number; deductions: Deduction[] }
		| undefined;
	const collected: Collected[] = [];
	const summaryWon = new Map<number, { line: number; amount: number }>();
	const cashedOut = new Set<number>();
	const summaryShown: { seat: number; cards: readonly [Card, Card] }[] = [];

	const holeCards = (a: string, b: string, at: number) => {
		if (!card(a) || !card(b)) {
			fail(at, "Invalid cards");
			return null;
		}
		return [a, b] as const;
	};
	// A seat's cards keep the order of its Dealt to line, else of its summary
	// line, which can differ from the order on its shows line; the showdown
	// entry keeps the shows order.
	const rank = { dealt: 0, summary: 1, shows: 2 } as const;
	const order = new Map<number, number>();
	const remember = (
		seat: number,
		hole: readonly [Card, Card],
		at: number,
		from: keyof typeof rank,
	) => {
		const known = cards.get(seat);
		if (known && !hole.every((c) => known.includes(c)))
			fail(at, "Conflicting hole cards");
		else if (!known || rank[from] < (order.get(seat) ?? 3)) {
			cards.set(seat, hole);
			order.set(seat, rank[from]);
		}
	};

	for (; i < lines.length; i++) {
		const line = lines[i];
		if (line.trim() === "") continue;
		if (section === "summary") {
			if (line.startsWith("Total pot ")) {
				// "Total pot 21,680 | Rake 0 | Jackpot 0 | Bingo 0 | Fortune 0 | Tax 0":
				// every part after the total is taken from the pot, so the hand
				// record's rake is their sum.
				const [first, ...parts] = line.split(" | ");
				const total = amount(first.slice("Total pot ".length));
				let rake = 0;
				let ok = total !== null;
				const deductions: Deduction[] = [];
				for (const part of parts) {
					const m = /^(Rake|Jackpot|Bingo|Fortune|Tax) (\S+)$/.exec(part);
					const n = m ? amount(m[2]) : null;
					if (m === null || n === null) ok = false;
					else {
						rake += n;
						deductions.push({
							kind: m[1].toLowerCase() as Deduction["kind"],
							amount: n,
						});
					}
				}
				if (!ok || total === null) fail(i, "Unrecognised total pot line");
				else totalPot = { line: i, amount: total, rake, deductions };
				continue;
			}
			if (
				/^(?:(?:FIRST |SECOND )?Board \[[^\]]*\]|Hand was run two times)$/.test(
					line,
				)
			)
				continue;
			const seatLine = /^Seat (\d+): /.exec(line);
			if (!seatLine) {
				fail(i, "Unrecognised summary line");
				continue;
			}
			const seat = Number(seatLine[1]);
			const at = line.search(/ (?:showed|mucked) \[/);
			const shown =
				at < 0
					? null
					: /^ (showed|mucked) \[(\S\S) (\S\S)\]/.exec(line.slice(at));
			if (shown && seats.some((s) => s.seat === seat)) {
				const hole = holeCards(shown[2], shown[3], i);
				if (hole) {
					remember(seat, hole, i, "summary");
					if (shown[1] === "showed") summaryShown.push({ seat, cards: hole });
				}
			}
			let won = 0;
			let any = false;
			for (const m of line.matchAll(/ (?:won|collected) \(([^()\s]+)\)/g)) {
				const n = amount(m[1]);
				if (n === null) fail(i, "Unrecognised amount");
				else {
					won += n;
					any = true;
				}
			}
			// A player who took an EV Cashout may be shown as winning $0 while
			// the collected lines still pay that player (3 of 47,676 real hands).
			if (any && !line.includes(", EV Cashout ("))
				summaryWon.set(seat, { line: i, amount: won });
			else if (line.includes(", EV Cashout (")) cashedOut.add(seat);
			continue;
		}
		if (line.startsWith("*** ")) {
			const marker = STREET_MARKER.exec(line);
			if (marker) {
				const [, run, name, rest] = marker;
				if (run === "THIRD") {
					fail(i, "Unsupported: the board was run three times");
					return done();
				}
				const to = name.toLowerCase() as (typeof STREETS)[number];
				const target = run === "SECOND" ? second : board;
				if (to === "flop") {
					const flop = /^\[(\S\S) (\S\S) (\S\S)\]$/.exec(rest);
					if (!flop?.slice(1).every(card)) {
						fail(i, "Unrecognised flop");
						continue;
					}
					target.flop = flop.slice(1) as [Card, Card, Card];
				} else {
					const next = /^\[[^\]]*\] \[(\S\S)\]$/.exec(rest);
					if (!next || !card(next[1])) {
						fail(i, `Unrecognised ${to}`);
						continue;
					}
					target[to] = next[1];
				}
				if (run !== "SECOND") street = to;
				continue;
			}
			if (line === "*** HOLE CARDS ***") section = "actions";
			else if (
				line === "*** SHOWDOWN ***" ||
				line === "*** FIRST SHOWDOWN ***" ||
				line === "*** SECOND SHOWDOWN ***"
			) {
				// Collected lines follow, for one run of the board each.
			} else if (line === "*** SUMMARY ***") {
				section = "summary";
				sawSummary = true;
				summaryLine = i;
			} else if (line === "*** THIRD SHOWDOWN ***") {
				fail(i, "Unsupported: the board was run three times");
				return done();
			} else fail(i, "Unrecognised section marker");
			continue;
		}
		if (line.startsWith("Cash Drop to Pot")) {
			fail(
				i,
				"Unsupported: a Cash Drop adds money to the pot that the hand record can't hold",
			);
			return done();
		}
		const dealt = /^Dealt to (.+?)(?: \[(\S\S) (\S\S)\])?$/.exec(line);
		if (dealt) {
			const seat = seatOf.get(dealt[1]);
			if (seat === undefined) fail(i, `Unknown player "${dealt[1]}"`);
			else if (dealt[2]) {
				const hole = holeCards(dealt[2], dealt[3], i);
				if (hole) {
					if (heroSeat !== undefined && heroSeat !== seat)
						fail(i, "Hole cards dealt to two players");
					heroSeat = seat;
					remember(seat, hole, i, "dealt");
				}
			}
			continue;
		}
		// Uncalled bets follow from the actions, so they are not stored.
		if (/^Uncalled bet \(\S+\) returned to .+$/.test(line)) continue;
		const won = COLLECTED.exec(line);
		if (won) {
			const n = amount(won[2]);
			if (n === null) fail(i, "Unrecognised amount");
			else collected.push({ line: i, name: won[1], amount: n });
			continue;
		}
		const name = names.find((n) => line.startsWith(`${n}: `));
		if (name === undefined) {
			fail(i, "Unrecognised line");
			continue;
		}
		const seat = seatOf.get(name) as number;
		const rest = line.slice(name.length + 2);
		if (CASHOUT.some((re) => re.test(rest))) continue;
		const push = (a: Action) => {
			actions.push(a);
			actionLines.push(i);
		};
		const post =
			/^posts (the ante|small blind|big blind|missed blind) (\S+)(?: and is all-in)?$/.exec(
				rest,
			) ?? /^(straddle) (\S+)(?: and is all-in)?$/.exec(rest);
		if (post) {
			const n = amount(post[2]);
			if (n === null) {
				fail(i, "Unrecognised amount");
				continue;
			}
			if (section !== "posts") {
				fail(i, "Forced post after the deal");
				continue;
			}
			const has = (kind: string) =>
				actions.some((a) => a.type === "post" && a.kind === kind);
			const kind =
				post[1] === "the ante"
					? "ante"
					: post[1] === "small blind"
						? has("sb")
							? "dead"
							: "sb"
						: post[1] === "big blind"
							? has("bb")
								? "extraBb"
								: "bb"
							: post[1] === "missed blind"
								? "dead"
								: "straddle";
			if (kind === "straddle") {
				// A straddle line gives the seat's whole bet so far, so a seat that
				// straddles on top of its blind, or again, adds the difference.
				// The record's straddle is the first one; a short straddle is all
				// in for less than the nominal 2 big blinds.
				straddle ??= Math.max(n, 2 * (bb ?? 0));
				const bet = actions.reduce(
					(sum, a) =>
						a.type === "post" &&
						a.seat === seat &&
						a.kind !== "ante" &&
						a.kind !== "dead"
							? sum + a.amount
							: sum,
					0,
				);
				if (n <= bet) {
					fail(i, "Straddle is not more than the seat's bet");
					continue;
				}
				push({ seat, street, type: "post", kind, amount: n - bet });
				continue;
			}
			push({ seat, street, type: "post", kind, amount: n });
			continue;
		}
		if (/^posts /.test(rest)) {
			fail(i, "Unsupported forced post");
			continue;
		}
		if (rest === "mucks hand") {
			showdown.push({ seat, type: "muck" });
			continue;
		}
		// A player may show one card; the summary then gives both.
		if (/^shows \[\S\S\](?: \([^()]*\))?$/.test(rest)) continue;
		const shows = /^shows \[(\S\S) (\S\S)\](?: \([^()]*\))?$/.exec(rest);
		if (shows) {
			const hole = holeCards(shows[1], shows[2], i);
			if (hole) {
				if (showdown.some((e) => e.seat === seat))
					fail(i, "Shows a second time");
				showdown.push({ seat, type: "show", cards: hole });
				remember(seat, hole, i, "shows");
			}
			continue;
		}
		const move =
			/^(folds|checks)$/.exec(rest) ??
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
		if (STREETS.some((s) => second[s])) {
			fail(i, "Action after the board was run twice");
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

	// A seat that the summary says showed, with no shows line, still showed.
	for (const s of summaryShown)
		if (!showdown.some((e) => e.seat === s.seat))
			showdown.push({ seat: s.seat, type: "show", cards: s.cards });

	// The second run copies the streets dealt before the board was run twice.
	const split = STREETS.findIndex((s) => second[s] !== undefined);
	const secondBoard: typeof board | undefined =
		split < 0
			? undefined
			: Object.fromEntries(
					STREETS.map((s, k) => [s, k < split ? board[s] : second[s]]).filter(
						([, v]) => v !== undefined,
					),
				);

	const antes = actions.filter((a) => a.type === "post" && a.kind === "ante");
	const bbSeat = actions.find(
		(a) => a.type === "post" && a.kind === "bb",
	)?.seat;
	const bbAnte = antes.length === 1 && antes[0].seat === bbSeat;
	const anteAmounts = antes.map((a) => ("amount" in a ? a.amount : 0));
	// A short big blind who is all-in on the posts paid less than the nominal
	// ante, which is taken to equal the big blind.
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
		...(straddle === undefined ? {} : { straddle }),
		currency: money ? "USD" : "chips",
		seats: seats.map((s) => {
			const hole = cards.get(s.seat);
			return hole ? { ...s, cards: hole } : s;
		}),
		buttonSeat,
		...(heroSeat === undefined ? {} : { heroSeat }),
		actions,
		board: board as Board,
		...(secondBoard ? { secondBoard: secondBoard as Board } : {}),
		...(showdown.length ? { showdown } : {}),
		rake: totalPot?.rake ?? 0,
		// An empty list is kept: "Total pot 588" is written back without parts.
		...(totalPot ? { deductions: totalPot.deductions } : {}),
		tableName: table[1],
		...(tournament ? { tournament } : {}),
		source: {
			site: "GGPoker",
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
		fmt: (n) => formatAmount(n, money),
		seatOf,
		summaryLine,
		totalPot,
		collected,
		summaryWon,
		cashedOut,
	});
	if (errors.length) return done();
	const source = hand.source as NonNullable<HandRecord["source"]>;
	return {
		hand: { ...hand, source: { ...source, fingerprint: fingerprint(hand) } },
		errors,
	};
}

const boardSize = (b: Board | undefined) =>
	(b?.flop ? 3 : 0) + (b?.turn ? 1 : 0) + (b?.river ? 1 : 0);

/**
 * Compares what the text states with what replaying the parsed actions gives:
 * the hand has finished, the total pot matches, the deductions are no larger
 * than the pot, the collected lines name players still in a pot and add up
 * to the pot less deductions, and each summary amount matches that player's
 * collected lines. GGPoker labels every pot "pot", so side pots can't be told
 * apart and only these totals are checked.
 */
function checkAgainstReplay(
	hand: HandRecord,
	text: {
		fail: (line: number, message: string) => void;
		fmt: (n: number) => string;
		seatOf: Map<string, number>;
		summaryLine: number;
		totalPot?: { line: number; amount: number };
		collected: Collected[];
		summaryWon: Map<number, { line: number; amount: number }>;
		cashedOut: Set<number>;
	},
) {
	const { fail, fmt } = text;
	const final = replay(hand).at(-1);
	if (!final) return;
	const contenders = final.players.filter((p) => !p.folded);
	if (final.toAct !== null)
		fail(
			text.summaryLine,
			`The hand has not finished: seat ${final.toAct} is still to act`,
		);
	else if (
		contenders.length > 1 &&
		(boardSize(hand.board) < 5 ||
			(hand.secondBoard && boardSize(hand.secondBoard) < 5))
	)
		fail(
			text.summaryLine,
			"The hand has not finished: the board is incomplete",
		);
	else if (contenders.length < 2 && hand.secondBoard)
		fail(text.summaryLine, "The board was run twice without a showdown");

	const potTotal = final.pots.reduce((sum, p) => sum + p.amount, 0);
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
	const bySeat = new Map<number, number>();
	let sum = 0;
	for (const c of text.collected) {
		const seat = text.seatOf.get(c.name);
		if (
			seat === undefined ||
			!final.pots.some((p) => p.eligible.includes(seat))
		) {
			fail(c.line, `"${c.name}" collects a pot but is not in it`);
			continue;
		}
		sum += c.amount;
		bySeat.set(seat, (bySeat.get(seat) ?? 0) + c.amount);
	}
	const net = potTotal - hand.rake;
	if (sum !== net)
		fail(
			text.collected[0]?.line ?? text.summaryLine,
			`Collected amounts add up to ${fmt(sum)}, but the pot less rake is ${fmt(net)}`,
		);
	for (const s of hand.seats) {
		if (text.cashedOut.has(s.seat)) continue;
		const stated = text.summaryWon.get(s.seat);
		const got = bySeat.get(s.seat) ?? 0;
		if ((stated?.amount ?? 0) !== got)
			fail(
				stated?.line ?? text.summaryLine,
				`The summary says ${s.name} won ${fmt(stated?.amount ?? 0)}, but the collected lines give ${fmt(got)}`,
			);
	}
}
