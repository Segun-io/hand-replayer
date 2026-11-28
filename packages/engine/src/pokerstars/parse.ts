import {
	type Action,
	type Board,
	type Card,
	card,
	type HandRecord,
	type Seat,
} from "../hand";
import { validate } from "../rules";
import { fromRoman, parseAmount, parseTime } from "./format";

export interface ParseError {
	/** 1-based line number in the text given to the parser. */
	line: number;
	message: string;
}

export interface ParseResult {
	hands: HandRecord[];
	errors: ParseError[];
}

const HAND_START = /^PokerStars (?:Zoom )?Hand #/;
const CASH_HEADER =
	/^PokerStars (?:Zoom )?Hand #(\d+): +Hold'em No Limit \(([^/ ]+)\/([^/ )]+)(?: ([A-Z]{3}))?\) - (.+?)\s*$/;
const TOURNAMENT_HEADER =
	/^PokerStars (?:Zoom )?Hand #(\d+): +Tournament #(\d+), (.+?) +Hold'em No Limit - Level ([IVXLCDM]+) \((\d+)\/(\d+)\) - (.+?)\s*$/;
const TABLE = /^Table '(.+)' (\d+)-max Seat #(\d+) is the button/;
const SEAT =
	/^Seat (\d+): (.+) \((\S+) in chips(?:, \S+ bounty)?\)( is sitting out| out of hand.*)?\s*$/;

/** Lines PokerStars writes that the hand record has no place for. */
const IGNORED = [
	/ said, "/,
	/ joins the table at seat #\d+\s*$/,
	/ leaves the table\s*$/,
	/ is connected\s*$/,
	/ is disconnected\s*$/,
	/ has timed out(?: while (?:being )?disconnected)?\s*$/,
	/ has returned\s*$/,
	/ is sitting out\s*$/,
	/ sits out\s*$/,
	/ finished the tournament(?: in \d+\w* place)?(?: and received .*)?\s*$/,
	/ wins the tournament and received .*$/,
	/ wins \S+ for eliminating .*$/,
	/ wins the \S+ bounty for eliminating .*$/,
	/ re-buys and receives .*$/,
	/ was removed from the table for failing to post\s*$/,
	/ will be allowed to play after the button\s*$/,
	/ cashed out the hand for .*$/,
];

/** Parses one or more PokerStars No Limit Hold'em hand histories, cash or tournament. */
export function parsePokerStars(text: string): ParseResult {
	const lines = text.replace(/^﻿/, "").split(/\r?\n/);
	const hands: HandRecord[] = [];
	const errors: ParseError[] = [];
	let start = -1;
	const flush = (end: number) => {
		if (start < 0) return;
		let last = end;
		while (last > start && lines[last - 1].trim() === "") last--;
		const result = parseHand(lines.slice(start, last), start + 1);
		if (result.hand) hands.push(result.hand);
		errors.push(...result.errors);
	};
	for (const [i, line] of lines.entries()) {
		if (HAND_START.test(line)) {
			flush(i);
			start = i;
		} else if (start < 0 && line.trim() !== "")
			errors.push({
				line: i + 1,
				message: "Expected a PokerStars hand header",
			});
	}
	flush(lines.length);
	if (start < 0 && errors.length === 0 && text.trim() !== "")
		errors.push({ line: 1, message: "No PokerStars hand found" });
	return { hands, errors };
}

function parseHand(
	lines: string[],
	firstLine: number,
): { hand?: HandRecord; errors: ParseError[] } {
	const errors: ParseError[] = [];
	const fail = (i: number, message: string) =>
		errors.push({ line: firstLine + i, message });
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
		const name = tour[3];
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
	const tableSize = Number(table[2]);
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
		if (m[4]) absent.add(m[2]);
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

	const holeCards = (a: string, b: string, at: number) => {
		if (!card(a) || !card(b)) {
			fail(at, "Invalid cards");
			return null;
		}
		return [a, b] as const;
	};
	const remember = (seat: number, hole: readonly [Card, Card]) => {
		const known = cards.get(seat);
		if (known && known.join() !== hole.join())
			fail(i, "Conflicting hole cards");
		cards.set(seat, hole);
	};

	for (; i < lines.length; i++) {
		const line = lines[i];
		if (line.trim() === "") continue;
		if (section === "summary") {
			const pot = /^Total pot (\S+) (?:Main pot .*)?\| Rake (\S+)/.exec(line);
			if (pot) {
				const r = amount(pot[2]);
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
				continue;
			}
			if (/^Seat \d+: /.test(line)) continue;
			fail(i, "Unrecognised summary line");
			continue;
		}
		if (line.startsWith("*** ")) {
			const marker = line.trimEnd();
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
		// Uncalled bets and pot awards follow from the actions, so they are not stored.
		if (/^Uncalled bet \(\S+\) returned to .+$/.test(line)) continue;
		if (/^.+ collected \S+ from (?:main |side )?pot(?:-\d+)?\s*$/.test(line))
			continue;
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
		version: 1,
		schemaVersion: 1,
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
		...(tournament ? { tournament } : {}),
		source: {
			site: "PokerStars",
			originalHandId: handId,
			playedAt,
			rawText: lines.join("\n"),
		},
	};
	for (const e of validate(hand)) {
		const index = /^actions\.(\d+)/.exec(e.path);
		const at = index ? (actionLines[Number(index[1])] ?? summaryLine) : 0;
		fail(at, `${e.reason} (${e.path})`);
	}
	return errors.length ? done() : { hand, errors };
}
