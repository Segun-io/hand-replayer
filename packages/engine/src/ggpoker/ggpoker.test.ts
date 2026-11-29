import { describe, expect, it } from "vitest";
import gtowMtt from "../../../../docs/research/gtow/ggpoker_mtt_8max.txt?raw";
import psGtowCash from "../../../../docs/research/gtow/pokerstars_cash_6max_3bet.txt?raw";
import psGtowMtt from "../../../../docs/research/gtow/pokerstars_mtt_8max_bbante_allin.txt?raw";
import sampleCash from "../../../../docs/research/samples/ggpoker_cash.txt?raw";
import sampleMtt from "../../../../docs/research/samples/ggpoker_mtt_synthetic.txt?raw";
import psSampleCash from "../../../../docs/research/samples/pokerstars_cash.txt?raw";
import psSampleMtt from "../../../../docs/research/samples/pokerstars_mtt.txt?raw";
import { superlinear } from "../../test/linear";
import { evaluate } from "../evaluator";
import type { Card, HandRecord } from "../hand";
import { inferAnte } from "../parse-shared";
import { exportPokerStars, parsePokerStars } from "../pokerstars";
import psDeadBlind from "../pokerstars/fixtures/dead_blind_sitting_out.txt?raw";
import psGameHeaderSidePots from "../pokerstars/fixtures/game_header_three_allins_side_pots.txt?raw";
import psSidePots from "../pokerstars/fixtures/side_pots_3way_allin.txt?raw";
import psSplitPot from "../pokerstars/fixtures/split_pot.txt?raw";
import { splitRake } from "../rake";
import { awardPots, replay, validate } from "../rules";
import evCashout from "./fixtures/ev_cashout.txt?raw";
import mttNoParts from "./fixtures/mtt_2020_total_pot_no_parts.txt?raw";
import bbAnte from "./fixtures/mtt_bb_ante.txt?raw";
import multiway from "./fixtures/multiway_allin.txt?raw";
import restraddle from "./fixtures/restraddle.txt?raw";
import runItTwice from "./fixtures/run_it_twice.txt?raw";
import sidePotRake from "./fixtures/side_pot_rake.txt?raw";
import straddle from "./fixtures/straddle.txt?raw";
import straddleBigBlind from "./fixtures/straddle_big_blind.txt?raw";
import straddleButton from "./fixtures/straddle_button.txt?raw";
import straddleCutoff from "./fixtures/straddle_cutoff.txt?raw";
import { describeHand, formatAmount, parseAmount, parseTime } from "./format";
import { exportGGPoker, parseGGPoker } from "./index";

const fixtures = {
	"docs/research/samples/ggpoker_cash.txt": sampleCash,
	"docs/research/samples/ggpoker_mtt_synthetic.txt": sampleMtt,
	"docs/research/gtow/ggpoker_mtt_8max.txt": gtowMtt,
	"run_it_twice.txt": runItTwice,
	"ev_cashout.txt": evCashout,
	"mtt_bb_ante.txt": bbAnte,
	"multiway_allin.txt": multiway,
	"straddle.txt": straddle,
	// Straddles from other seats (#42). Written by hand in the layout of real
	// GGPoker hands (XerOssa/poker `hh/`), whose licence doesn't allow
	// committing them; none is a real hand.
	"straddle_button.txt": straddleButton,
	"straddle_big_blind.txt": straddleBigBlind,
	"straddle_cutoff.txt": straddleCutoff,
	"restraddle.txt": restraddle,
	"side_pot_rake.txt": sidePotRake,
	"mtt_2020_total_pot_no_parts.txt": mttNoParts,
};

const parseOne = (text: string) => {
	const result = parseGGPoker(text);
	expect(result.errors).toEqual([]);
	expect(result.hands).toHaveLength(1);
	return result.hands[0];
};
/** The record with `source.rawText` removed, so only the record's fields are left. */
const withoutRaw = (h: HandRecord): HandRecord => {
	if (!h.source) return h;
	const { rawText: _rawText, ...source } = h.source;
	return { ...h, source };
};
/** The error list for a text that should give no hand. */
const rejected = (text: string) => {
	const result = parseGGPoker(text);
	expect(result.hands).toEqual([]);
	return result.errors;
};
const lineOf = (text: string, needle: string) =>
	text.split("\n").findIndex((l) => l.startsWith(needle)) + 1;

describe("parseGGPoker", () => {
	it.each(Object.entries(fixtures))("parses %s and validates it", (_, text) => {
		const hand = parseOne(text);
		expect(validate(hand)).toEqual([]);
		expect(hand.source?.rawText).toBe(text.replace(/\n+$/, ""));
	});

	it("reads the cash sample", () => {
		const hand = parseOne(sampleCash);
		expect(hand).toMatchObject({
			tableSize: 6,
			sb: 25,
			bb: 50,
			currency: "USD",
			buttonSeat: 3,
			heroSeat: 2,
			// Rake, Jackpot, Bingo, Fortune and Tax together.
			rake: 71,
			anteType: "none",
			board: { flop: ["7c", "8d", "Qs"], turn: "Jh", river: "3c" },
			showdown: [
				{ seat: 6, type: "show", cards: ["Td", "9d"] },
				{ seat: 3, type: "show", cards: ["Qh", "Kc"] },
			],
			source: {
				site: "GGPoker",
				originalHandId: "HD9990000201",
				playedAt: "2024-03-14T21:07:13.000Z",
			},
		});
		expect(hand.seats.map((s) => [s.seat, s.stack])).toEqual([
			[1, 4820],
			[2, 5000],
			[3, 6135],
			[5, 2210],
			[6, 5075],
		]);
		expect(hand.actions).toContainEqual({
			seat: 3,
			street: "preflop",
			type: "raise",
			amount: 125,
		});
	});

	it("reads tournament headers with or without the ante in the level", () => {
		expect(parseOne(gtowMtt)).toMatchObject({
			currency: "chips",
			sb: 600,
			bb: 1200,
			ante: 150,
			anteType: "each",
			heroSeat: 2,
			tournament: {
				id: "99900003",
				name: "Replayer Spike $5.50",
				buyIn: 550,
				level: 12,
			},
			source: { originalHandId: "TM9990000003" },
		});
		expect(parseOne(sampleMtt)).toMatchObject({
			sb: 50,
			bb: 100,
			ante: 10,
			anteType: "each",
			tournament: { name: "Sample Bounty Hunters $1.00", buyIn: 100, level: 1 },
		});
	});

	it("takes a show from the summary when there is no shows line", () => {
		// The synthetic sample has no shows lines.
		expect(parseOne(sampleMtt).showdown).toEqual([
			{ seat: 3, type: "show", cards: ["Qs", "Qh"] },
			{ seat: 5, type: "show", cards: ["Ah", "Kd"] },
		]);
	});

	it("maps run it twice to the second board", () => {
		const hand = parseOne(runItTwice);
		expect(hand.board).toEqual({
			flop: ["Kd", "7s", "2h"],
			turn: "Qc",
			river: "Ad",
		});
		expect(hand.secondBoard).toEqual({
			flop: ["Kd", "7s", "2h"],
			turn: "Kc",
			river: "Ks",
		});
		expect(hand.rake).toBe(55);
	});

	it("reads the form that marks every street of the first run", () => {
		// The 2026 GGPoker files write *** FIRST FLOP *** for a flop both runs share.
		const text = runItTwice.replace(
			"*** FLOP *** [Kd 7s 2h]",
			"*** FIRST FLOP *** [Kd 7s 2h]",
		);
		expect(withoutRaw(parseOne(text))).toEqual(
			withoutRaw(parseOne(runItTwice)),
		);
	});

	it("reads EV Cashout lines without storing them", () => {
		const hand = parseOne(evCashout);
		expect(hand.source?.rawText).toContain("Hero: Chooses to EV Cashout ");
		expect(hand.source?.rawText).toContain("Hero: Receives Cashout ($7.8)");
		expect(hand.actions.at(-1)).toEqual({
			seat: 3,
			street: "flop",
			type: "call",
			amount: 390,
		});
		const risk = evCashout
			.replace(
				"Hero: Chooses to EV Cashout ",
				"2b3c4d5e: Chooses to EV Cashout ",
			)
			.replace(
				"Hero: Receives Cashout ($7.8)",
				"2b3c4d5e: Pays Cashout Risk ($1.2)",
			)
			.replace(
				"Queens-High Straight\n",
				"Queens-High Straight, Cashout Risk ($1.2)\n",
			);
		expect(withoutRaw(parseOne(risk))).toEqual(withoutRaw(hand));
	});

	it("accepts a cashed-out winner the summary shows as winning $0", () => {
		// 3 of 47,676 real GGPoker hands do this: the collected lines still pay
		// the player who took an EV Cashout, and the summary says "won ($0)".
		const text = evCashout.replace(
			"won ($9.72) with Queens-High Straight",
			"won ($0) with Queens-High Straight, EV Cashout ($9)",
		);
		expect(withoutRaw(parseOne(text))).toEqual(withoutRaw(parseOne(evCashout)));
		// Without the cashout the same summary is an error.
		expect(
			rejected(evCashout.replace("won ($9.72)", "won ($0)"))[0].message,
		).toBe(
			"The summary says 2b3c4d5e won $0, but the collected lines give $9.72",
		);
	});

	it("checks any other amount on a summary line with an EV Cashout", () => {
		// #43, R4: a cashed-out seat the summary says won money it didn't collect.
		const text = evCashout.replace(
			"lost with Three Queens, EV Cashout ($7.8)",
			"won ($5) with Three Queens, EV Cashout ($7.8)",
		);
		expect(rejected(text)).toEqual([
			{
				line: lineOf(text, "Seat 3: Hero (button)"),
				message:
					"The summary says Hero won $5, but the collected lines give $0",
			},
		]);
		// A seat the summary says lost, with an EV Cashout, is not let off when
		// the collected lines pay it (review of #76, N7). Here the board makes
		// Hero's three Queens win.
		const paid = evCashout
			.replaceAll("[Qh 9c 4d] [8s]", "[Qh 9c 4d] [3s]")
			.replace("[Qh 9c 4d 8s] [2c]", "[Qh 9c 4d 3s] [2c]")
			.replace("Board [Qh 9c 4d 8s 2c]", "Board [Qh 9c 4d 3s 2c]")
			.replace("2b3c4d5e collected $9.72", "Hero collected $9.72")
			.replace("won ($9.72) with Queens-High Straight", "lost with Queen-High");
		expect(rejected(paid)).toEqual([
			{
				line: lineOf(paid, "*** SUMMARY ***"),
				message:
					"The summary says Hero won $0, but the collected lines give $9.72",
			},
		]);
	});

	it("reads a big blind ante and a straddle", () => {
		const ante = parseOne(bbAnte);
		expect(ante).toMatchObject({ ante: 800, anteType: "bb" });
		expect(ante.actions[0]).toEqual({
			seat: 4,
			street: "preflop",
			type: "post",
			kind: "ante",
			amount: 800,
		});
		const hand = parseOne(straddle);
		expect(hand.straddle).toBe(10);
		expect(hand.actions[2]).toEqual({
			seat: 3,
			street: "preflop",
			type: "post",
			kind: "straddle",
			amount: 10,
		});
	});

	// Who is first to act before the flop, the straddle posts as chips added,
	// and what each seat collects, as the text states it.
	it.each([
		// From the button: the small blind acts first, the button last.
		["straddle_button.txt", straddleButton, [[4, 10]], 5, { 2: 245 }],
		// From the big blind, raised twice: each line is the seat's whole bet.
		[
			"straddle_big_blind.txt",
			straddleBigBlind,
			[
				[1, 5],
				[1, 10],
			],
			2,
			{ 3: 362 },
		],
		// From the cutoff: the button acts first.
		["straddle_cutoff.txt", straddleCutoff, [[5, 10]], 6, { 3: 26 }],
		// Button, big blind on top of its blind, then the button again.
		[
			"restraddle.txt",
			restraddle,
			[
				[6, 10],
				[2, 15],
				[6, 30],
			],
			1,
			{ 3: 592 },
		],
	])("reads the straddles in %s", (_, text, posts, first, collected) => {
		const hand = parseOne(text);
		expect(hand.straddle).toBe(10);
		expect(
			hand.actions
				.filter((a) => a.type === "post" && a.kind === "straddle")
				.map((a) => [a.seat, "amount" in a ? a.amount : 0]),
		).toEqual(posts);
		const states = replay(hand);
		expect(states.find((s) => s.toAct !== null)?.toAct).toBe(first);
		const final = states.at(-1);
		if (!final) throw new Error("no states");
		const board = [
			...(hand.board.flop ?? []),
			hand.board.turn,
			hand.board.river,
		].filter((c): c is Card => !!c);
		const rank = (seat: number) => {
			const cards = hand.seats.find((p) => p.seat === seat)?.cards;
			return cards ? evaluate([...cards, ...board]).value : -1;
		};
		const awards = awardPots(final, { rank, rake: hand.rake });
		expect(
			Object.fromEntries(Object.entries(awards).filter(([, n]) => n > 0)),
		).toEqual(collected);
	});

	it("reads side pots from a four-way all-in", () => {
		const hand = parseOne(multiway);
		expect(replay(hand).at(-1)?.pots).toEqual([
			{ amount: 50250, eligible: [1, 2, 4, 5] },
			{ amount: 27075, eligible: [1, 2, 4] },
			{ amount: 53700, eligible: [1, 4] },
		]);
	});

	it("reads a missed blind as a dead blind", () => {
		const text = sampleCash.replace(
			"*** HOLE CARDS ***",
			"Hero: posts missed blind $0.25\n*** HOLE CARDS ***",
		);
		// The extra 25 cents are in the pot, so the totals move with them.
		const fixed = text
			.replace("collected $13.54", "collected $13.79")
			.replace("Total pot $14.25", "Total pot $14.5")
			.replace("won ($13.54)", "won ($13.79)")
			.replace(
				"Seat 2: Hero folded before Flop (didn't bet)",
				"Seat 2: Hero folded before Flop",
			);
		expect(parseOne(fixed).actions[2]).toEqual({
			seat: 2,
			street: "preflop",
			type: "post",
			kind: "dead",
			amount: 25,
		});
	});

	it("keeps the cards' order from the summary when the shows line differs", () => {
		// Real 2020 GGPoker tournament files do this, as in "shows [Ks As]" and
		// "showed [As Ks]".
		const text = gtowMtt.replace(
			"deadbeef: shows [Qs Th]",
			"deadbeef: shows [Th Qs]",
		);
		const hand = parseOne(text);
		expect(hand.seats.find((s) => s.seat === 5)?.cards).toEqual(["Qs", "Th"]);
		expect(hand.showdown?.[0]).toEqual({
			seat: 5,
			type: "show",
			cards: ["Th", "Qs"],
		});
		expect(exportGGPoker(hand)).toBe(text);
	});

	it("reads a show of one card, taking both from the summary", () => {
		const text = gtowMtt.replace(
			"deadbeef: shows [Qs Th] (Pair of Queens)",
			"deadbeef: shows [Qs] (Queen-High)",
		);
		expect(parseOne(text).showdown).toEqual([
			{ seat: 2, type: "show", cards: ["Ad", "Jd"] },
			{ seat: 5, type: "show", cards: ["Qs", "Th"] },
		]);
	});

	it("reads several hands from one text", () => {
		const result = parseGGPoker(`${gtowMtt}\n\n\n${sampleCash}\n\n`);
		expect(result.errors).toEqual([]);
		expect(result.hands.map((h) => h.source?.originalHandId)).toEqual([
			"TM9990000003",
			"HD9990000201",
		]);
		expect(result.hands[1].source?.rawText).toBe(sampleCash.trimEnd());
	});

	it("reads Windows line ends and a byte order mark", () => {
		const text = `﻿${sampleCash.replaceAll("\n", "\r\n")}`;
		expect(withoutRaw(parseOne(text))).toEqual(
			withoutRaw(parseOne(sampleCash)),
		);
	});
});

describe("errors carry the line they are on", () => {
	it("reports a broken line by its line number", () => {
		const line = lineOf(gtowMtt, "deadbeef: calls 1,440");
		expect(line).toBe(37);
		const text = gtowMtt.replace(
			"deadbeef: calls 1,440",
			"deadbeef: calls 1,4,40",
		);
		expect(rejected(text)).toEqual([{ line, message: "Unrecognised amount" }]);
	});

	it("counts line numbers across hands and keeps the good ones", () => {
		const bad = sampleCash.replace("Hero: folds", "Hero: dances");
		const text = `${gtowMtt}\n\n${bad}`;
		const result = parseGGPoker(text);
		expect(result.hands.map((h) => h.source?.originalHandId)).toEqual([
			"TM9990000003",
		]);
		expect(result.errors).toEqual([
			{ line: lineOf(text, "Hero: dances"), message: "Unrecognised action" },
		]);
		expect(result.errors[0].line).toBe(81);
	});

	it("reports a rules violation at the action's line", () => {
		const text = gtowMtt.replace(
			"Hero: raises 1,440 to 2,640",
			"Hero: raises 1 to 1,201",
		);
		expect(rejected(text)).toEqual([
			{
				line: lineOf(text, "Hero: raises 1 to 1,201"),
				message: "Illegal amount (actions.14)",
			},
		]);
	});

	it("rejects text that is not a hand", () => {
		expect(rejected("hello\nworld\n\nmore")).toEqual([
			{ line: 1, message: "Expected a GGPoker hand header" },
		]);
		expect(rejected(psGtowCash)[0].message).toBe(
			"Expected a GGPoker hand header",
		);
	});

	it("never reports a line past the end of the text", () => {
		const header = sampleCash.split("\n")[0];
		expect(rejected(header)).toEqual([
			{ line: 1, message: "Expected the table line" },
		]);
		const twoLines = sampleCash.split("\n").slice(0, 2).join("\n");
		for (const e of rejected(twoLines)) expect(e.line).toBeLessThanOrEqual(2);
	});
});

describe("what the text states is checked against the replay", () => {
	it("rejects a hand cut right after *** SUMMARY ***", () => {
		const text = gtowMtt.slice(0, gtowMtt.indexOf("Total pot"));
		expect(rejected(text)).toEqual([
			{
				line: lineOf(text, "*** SUMMARY ***"),
				message: "Missing the Total pot line",
			},
		]);
	});

	it("rejects a hand missing its last call", () => {
		const text = gtowMtt.replace("Hero: calls 5,000\n", "");
		expect(rejected(text)[0]).toEqual({
			line: lineOf(text, "*** SUMMARY ***"),
			message: "The hand has not finished: seat 2 is still to act",
		});
	});

	it("rejects a total pot, collected or summary amount the actions don't give", () => {
		expect(
			rejected(gtowMtt.replace("Total pot 21,680", "Total pot 21,000")),
		).toEqual([
			{
				line: lineOf(gtowMtt, "Total pot"),
				message:
					"Total pot 21,000 does not match the actions, which give 21,680",
			},
		]);
		const collected = gtowMtt.replace(
			"Hero collected 21,680",
			"Hero collected 21,600",
		);
		expect(rejected(collected)).toEqual([
			{
				line: lineOf(gtowMtt, "Hero collected"),
				message:
					"Collected amounts add up to 21,600, but the pot less rake is 21,680",
			},
			{
				line: lineOf(gtowMtt, "Seat 2: Hero showed"),
				message:
					"The summary says Hero won 21,680, but the collected lines give 21,600",
			},
		]);
		expect(rejected(gtowMtt.replace("won (21,680)", "won (21,000)"))).toEqual([
			{
				line: lineOf(gtowMtt, "Seat 2: Hero showed"),
				message:
					"The summary says Hero won 21,000, but the collected lines give 21,680",
			},
		]);
	});

	it("rejects deductions that don't match the collected lines", () => {
		const text = sampleCash.replace("Jackpot $0 |", "Jackpot $0.05 |");
		expect(rejected(text)).toEqual([
			{
				line: lineOf(text, "a2a3a4a5 collected"),
				message:
					"Collected amounts add up to $13.54, but the pot less rake is $13.49",
			},
		]);
		expect(
			rejected(sampleCash.replace("Rake $0.71", "Rake $50"))[0].message,
		).toBe("Rake $50 is more than the pot, $14.25");
	});

	it("rejects a pot collected by a player who folded", () => {
		const text = gtowMtt.replace("Hero collected", "c0ffee01 collected");
		expect(rejected(text)[0]).toEqual({
			line: lineOf(text, "c0ffee01 collected"),
			message: '"c0ffee01" collects a pot but is not in it',
		});
	});

	it("rejects collected lines that pay a hand the cards say lost (#43, R2)", () => {
		// The pair of aces wins; this history pays the pair of queens.
		const text = gtowMtt
			.replace("Hero collected 21,680", "deadbeef collected 21,680")
			.replace(
				"and won (21,680) with Pair of Aces",
				"and lost with Pair of Aces",
			)
			.replace(
				"and lost with Pair of Queens",
				"and won (21,680) with Pair of Queens",
			);
		expect(rejected(text)).toEqual([
			{
				line: lineOf(text, "deadbeef collected"),
				message:
					"The collected lines pay deadbeef, but the cards give the pot to Hero",
			},
		]);
	});

	it("rejects two winners' amounts swapped when there is no rake (#43, R2)", () => {
		const text = multiway
			.replace("ee55ff66 collected 50,250", "ee55ff66 collected 27,075")
			.replace("aa11bb22 collected 27,075", "aa11bb22 collected 50,250")
			.replace("won (27,075) with Three Kings", "won (50,250) with Three Kings")
			.replace(
				"won (50,250) with Nines-High Straight",
				"won (27,075) with Nines-High Straight",
			);
		const line = lineOf(text, "ee55ff66 collected");
		expect(rejected(text)).toEqual([
			{
				line,
				message:
					"The collected lines pay aa11bb22 50,250, but the cards give 27,075",
			},
			{
				line,
				message:
					"The collected lines pay ee55ff66 27,075, but the cards give 50,250",
			},
		]);
	});

	it("rejects a street whose board so far isn't the cards dealt", () => {
		// #43, R7: without its SECOND TURN line the second run took the first
		// run's turn, although its river line says the turn was the Kc.
		const text = runItTwice.replace(
			"*** SECOND TURN *** [Kd 7s 2h] [Kc]\n",
			"",
		);
		expect(rejected(text)).toEqual([
			{
				line: lineOf(text, "*** SECOND RIVER ***"),
				message:
					"The river follows [Kd 7s 2h Kc], but the board so far is [Kd 7s 2h Qc]",
			},
		]);
		const turn = sampleCash.replace(
			/\*\*\* TURN \*\*\* \[(\S\S) /,
			"*** TURN *** [2c ",
		);
		expect(rejected(turn)[0].message).toMatch(/^The turn follows \[2c /);
		// The same cards in another order are the same board.
		const reordered = sampleCash.replace(
			"*** TURN *** [7c 8d Qs]",
			"*** TURN *** [Qs 7c 8d]",
		);
		expect(withoutRaw(parseOne(reordered))).toEqual(
			withoutRaw(parseOne(sampleCash)),
		);
	});

	it("refuses a pot run twice and paid by more than its odd chips (#72, N6)", () => {
		// `run_it_twice.txt` with no rake: each run wins half of $16.70.
		const noRake = (first: string, second: string) =>
			runItTwice
				.replace("Rake $0.5 | Jackpot $0.05", "Rake $0 | Jackpot $0")
				.replace("5e6f7a8b collected $8.07", `5e6f7a8b collected $${first}`)
				.replace("Hero collected $8.08", `Hero collected $${second}`)
				.replace("won ($8.07)", `won ($${first})`)
				.replace("won ($8.08)", `won ($${second})`);
		expect(parseOne(noRake("8.35", "8.35")).rake).toBe(0);

		const text = noRake("16.69", "0.01");
		const line = lineOf(text, "5e6f7a8b collected");
		expect(rejected(text)).toEqual([
			{
				line,
				message: "The collected lines pay Hero $0.01, but the cards give $8.35",
			},
			{
				line,
				message:
					"The collected lines pay 5e6f7a8b $16.69, but the cards give $8.35",
			},
		]);
		// An even pot halves evenly: no odd chip goes to either run.
		expect(rejected(noRake("8.36", "8.34"))).toHaveLength(2);
	});

	it("rejects run-it-twice amounts that don't add up", () => {
		const text = runItTwice.replace(
			"Hero collected $8.08",
			"Hero collected $8.09",
		);
		expect(rejected(text)[0].message).toBe(
			"Collected amounts add up to $16.16, but the pot less rake is $16.15",
		);
	});

	it("writes GGPoker's odd chip of a pot run twice for a hand from any site (#97)", () => {
		// `run_it_twice.txt` as a hand from no site: the hero, first after the
		// button, wins the second run and takes the odd cent in GGPoker text,
		// as in 189 of 190 real hands run twice.
		const { source: _source, ...record } = parseOne(runItTwice);
		const lines = exportGGPoker(record).split("\n");
		expect(lines).toContain("5e6f7a8b collected $8.07 from pot");
		expect(lines).toContain("Hero collected $8.08 from pot");
	});
});

describe("what GGPoker writes that the hand record can't hold", () => {
	it("rejects run it three times, a Cash Drop, a third blind and other games, with one error each", () => {
		const three = runItTwice.replace(
			"*** FIRST SHOWDOWN ***",
			"*** THIRD TURN *** [Kd 7s 2h] [3c]\n*** FIRST SHOWDOWN ***",
		);
		expect(rejected(three)).toEqual([
			{
				line: lineOf(three, "*** THIRD TURN"),
				message: "Unsupported: the board was run three times",
			},
		]);
		const drop = sampleCash.replace(
			"f1f2f3f4: posts small blind",
			"Cash Drop to Pot : total $1 \nf1f2f3f4: posts small blind",
		);
		expect(rejected(drop)).toEqual([
			{
				line: 8,
				message:
					"Unsupported: a Cash Drop adds money to the pot that the hand record can't hold",
			},
		]);
		const third = sampleCash.replace(
			"*** HOLE CARDS ***",
			"Hero: posts third blind $1\n*** HOLE CARDS ***",
		);
		expect(rejected(third)).toEqual([
			{ line: 10, message: "Unsupported forced post" },
		]);
		expect(
			rejected(sampleCash.replace("Hold'em No Limit", "Omaha Pot Limit")),
		).toEqual([
			{
				line: 1,
				message:
					"Unsupported header: expected a No Limit Hold'em cash or tournament hand",
			},
		]);
	});

	it("reads a straddle from any seat, not only the one after the big blind", () => {
		// This used to be rejected with "Incorrect straddle position" (#42).
		// GGPoker deals straddles from the button, the blinds and other seats.
		// Here the straddle moves from Hero to the next seat, which then acts
		// last before the flop and first after it.
		const text = straddle
			.replace("Hero: straddle $0.1", "8c9d0e1f: straddle $0.1")
			.replace("8c9d0e1f: folds\n", "")
			.replace(
				"Hero: calls $0.2\n*** FLOP *** [Jh 5s 5d]\nHero: checks\n2a3b4c5d: bets $0.25\nHero: folds",
				"Hero: folds\n8c9d0e1f: calls $0.2\n*** FLOP *** [Jh 5s 5d]\n8c9d0e1f: checks\n2a3b4c5d: bets $0.25\n8c9d0e1f: folds",
			)
			.replace(
				"Seat 3: Hero folded on the Flop",
				"Seat 3: Hero folded before Flop (didn't bet)",
			)
			.replace(
				"Seat 4: 8c9d0e1f folded before Flop (didn't bet)",
				"Seat 4: 8c9d0e1f folded on the Flop",
			);
		const hand = parseOne(text);
		expect(validate(hand)).toEqual([]);
		expect(replay(hand).find((s) => s.toAct !== null)?.toAct).toBe(5);
		expect(exportGGPoker(hand)).toBe(text);
	});

	it("reads a straddle that puts the seat all in for more than the next level", () => {
		// As in real hands: the seat after the big blind straddles to $0.10
		// and then goes all in, where a re-straddle would be $0.20.
		const text = [
			"Poker Hand #HD9990000111: Hold'em No Limit ($0.02/$0.05) - 2026/11/28 10:20:00",
			"Table 'NLHReplayer3' 6-max Seat #6 is the button",
			"Seat 1: 1b2c3d4e ($5 in chips)",
			"Seat 2: Hero ($5.4 in chips)",
			"Seat 3: 5f6a7b8c ($1.01 in chips)",
			"Seat 6: 9d0e1f2a ($6 in chips)",
			"1b2c3d4e: posts small blind $0.02",
			"Hero: posts big blind $0.05",
			"5f6a7b8c: straddle $0.1",
			"5f6a7b8c: straddle $1.01 and is all-in",
			"*** HOLE CARDS ***",
			"Dealt to 1b2c3d4e ",
			"Dealt to Hero [Ah Kh]",
			"Dealt to 5f6a7b8c ",
			"Dealt to 9d0e1f2a ",
			"9d0e1f2a: folds",
			"1b2c3d4e: folds",
			"Hero: calls $0.96",
			"Hero: shows [Ah Kh]",
			"5f6a7b8c: shows [7c 7d]",
			"*** FLOP *** [2s 9c Jd]",
			"*** TURN *** [2s 9c Jd] [4h]",
			"*** RIVER *** [2s 9c Jd 4h] [Kc]",
			"*** SHOWDOWN ***",
			"Hero collected $1.94 from pot",
			"*** SUMMARY ***",
			"Total pot $2.04 | Rake $0.1 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0",
			"Board [2s 9c Jd 4h Kc]",
			"Seat 1: 1b2c3d4e (small blind) folded before Flop",
			"Seat 2: Hero (big blind) showed [Ah Kh] and won ($1.94) with Pair of Kings",
			"Seat 3: 5f6a7b8c showed [7c 7d] and lost with Pair of Sevens",
			"Seat 6: 9d0e1f2a (button) folded before Flop (didn't bet)",
		]
			.join("\n")
			.concat("\n");
		const hand = parseOne(text);
		expect(
			hand.actions.filter((a) => a.type === "post" && a.kind === "straddle"),
		).toMatchObject([{ amount: 10 }, { amount: 91 }]);
		expect(exportGGPoker(hand)).toBe(text);
	});

	it("rejects a later straddle all in for no more than the bet to call", () => {
		// Putting in $0.03 after a straddle to $0.10 is a short call, not a
		// re-straddle. Read as one, it made the bet to call $0.20 and put the
		// first straddler first to act, as the folds here are written, and
		// the hand imported though no pot could be awarded.
		const text = [
			"Poker Hand #HD9990000112: Hold'em No Limit ($0.02/$0.05) - 2026/11/28 10:25:00",
			"Table 'NLHReplayer3' 6-max Seat #6 is the button",
			"Seat 1: 1b2c3d4e ($5 in chips)",
			"Seat 2: Hero ($5.4 in chips)",
			"Seat 3: 5f6a7b8c ($5 in chips)",
			"Seat 4: 3a4b5c6d ($0.03 in chips)",
			"Seat 5: 7e8f9a0b ($5 in chips)",
			"Seat 6: 9d0e1f2a ($6 in chips)",
			"1b2c3d4e: posts small blind $0.02",
			"Hero: posts big blind $0.05",
			"7e8f9a0b: straddle $0.1",
			"3a4b5c6d: straddle $0.03 and is all-in",
			"*** HOLE CARDS ***",
			"Dealt to 1b2c3d4e ",
			"Dealt to Hero [Ah Kh]",
			"Dealt to 5f6a7b8c ",
			"Dealt to 3a4b5c6d ",
			"Dealt to 7e8f9a0b ",
			"Dealt to 9d0e1f2a ",
			"7e8f9a0b: folds",
			"9d0e1f2a: folds",
			"1b2c3d4e: folds",
			"Hero: folds",
			"5f6a7b8c: folds",
			"*** SHOWDOWN ***",
			"3a4b5c6d collected $0.15 from pot",
			"*** SUMMARY ***",
			"Total pot $0.15 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0",
			"Seat 1: 1b2c3d4e (small blind) folded before Flop",
			"Seat 2: Hero (big blind) folded before Flop",
			"Seat 3: 5f6a7b8c folded before Flop (didn't bet)",
			"Seat 4: 3a4b5c6d collected ($0.15)",
			"Seat 5: 7e8f9a0b folded before Flop",
			"Seat 6: 9d0e1f2a (button) folded before Flop (didn't bet)",
		]
			.join("\n")
			.concat("\n");
		expect(rejected(text)[0]).toEqual({
			line: lineOf(text, "3a4b5c6d: straddle"),
			message: "Incorrect forced post amount (actions.3)",
		});
	});

	it("rejects a first straddle from the button all in for less than the blinds", () => {
		// A button with $0.01 can't raise a $0.05 big blind, so it can't
		// straddle. Read as a straddle, the $0.02 the big blind put in above
		// the button's cent was a pot nobody could win: the pot check passed
		// on totals, and awarding the pots or exporting the hand threw.
		const text = [
			"Poker Hand #HD9990000113: Hold'em No Limit ($0.02/$0.05) - 2026/11/28 10:30:00",
			"Table 'NLHReplayer3' 6-max Seat #4 is the button",
			"Seat 1: 1b2c3d4e ($5 in chips)",
			"Seat 2: 5f6a7b8c ($5 in chips)",
			"Seat 3: Hero ($5 in chips)",
			"Seat 4: 3a4b5c6d ($0.01 in chips)",
			"1b2c3d4e: posts small blind $0.02",
			"5f6a7b8c: posts big blind $0.05",
			"3a4b5c6d: straddle $0.01 and is all-in",
			"*** HOLE CARDS ***",
			"Dealt to 1b2c3d4e ",
			"Dealt to 5f6a7b8c ",
			"Dealt to Hero [Ah Kh]",
			"Dealt to 3a4b5c6d ",
			"1b2c3d4e: folds",
			"5f6a7b8c: folds",
			"Hero: folds",
			"Uncalled bet ($0.03) returned to 5f6a7b8c",
			"*** SHOWDOWN ***",
			"3a4b5c6d collected $0.05 from pot",
			"*** SUMMARY ***",
			"Total pot $0.05 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0",
			"Seat 1: 1b2c3d4e (small blind) folded before Flop",
			"Seat 2: 5f6a7b8c (big blind) folded before Flop",
			"Seat 3: Hero folded before Flop (didn't bet)",
			"Seat 4: 3a4b5c6d (button) collected ($0.05)",
		]
			.join("\n")
			.concat("\n");
		expect(rejected(text)[0]).toEqual({
			line: lineOf(text, "3a4b5c6d: straddle"),
			message: "Incorrect forced post amount (actions.2)",
		});
	});

	it("reads a straddle line as the bet without the seat's ante", () => {
		// An ante is dead money, so it isn't part of the bet a straddle line
		// gives: the cutoff's "straddle $0.1" still adds $0.10.
		const text = straddleCutoff
			.replace(
				"8e9f0a1b: posts small blind $0.02",
				[
					"8e9f0a1b: posts the ante $0.01",
					"2c3d4e5f: posts the ante $0.01",
					"Hero: posts the ante $0.01",
					"6a7b8c9d: posts the ante $0.01",
					"0e1f2a3b: posts the ante $0.01",
					"4c5d6e7f: posts the ante $0.01",
					"8e9f0a1b: posts small blind $0.02",
				].join("\n"),
			)
			.replace("Hero collected $0.26 from pot", "Hero collected $0.32 from pot")
			.replace("Total pot $0.27", "Total pot $0.33")
			.replace("Hero collected ($0.26)", "Hero collected ($0.32)");
		const hand = parseOne(text);
		expect(hand).toMatchObject({ ante: 1, anteType: "each", straddle: 10 });
		expect(
			hand.actions.filter((a) => a.type === "post" && a.kind === "straddle"),
		).toMatchObject([{ seat: 5, amount: 10 }]);
		expect(validate(hand)).toEqual([]);
		expect(replay(hand).find((s) => s.toAct !== null)?.toAct).toBe(6);
	});

	it.each([
		[
			"a re-straddle that is not twice the bet",
			"7e6f5a4b: straddle $0.2",
			"7e6f5a4b: straddle $0.3",
			"Incorrect forced post amount (actions.3)",
		],
		[
			"a straddle line that is not more than the seat's bet",
			"7e6f5a4b: straddle $0.2",
			"7e6f5a4b: straddle $0.05",
			"Straddle is not more than the seat's bet",
		],
	])("rejects %s", (_, from, to, message) => {
		const text = restraddle.replace(from, to);
		expect(rejected(text)[0]).toEqual({
			line: lineOf(text, to),
			message,
		});
	});
});

describe("hostile input", () => {
	it("reports one error for a stretch of text that is not a hand", () => {
		const junk = Array.from({ length: 100000 }, () => "junk").join("\n");
		expect(parseGGPoker(junk).errors).toEqual([
			{ line: 1, message: "Expected a GGPoker hand header" },
		]);
	});

	it("stops at more seat lines than the table has (#43, R6)", () => {
		// 20,000 seat lines and 20,000 action lines took seconds: every action
		// line was tried against every name.
		const [header, table] = sampleCash.split("\n");
		const seats = Array.from(
			{ length: 20000 },
			(_, k) => `Seat ${k + 1}: p${k} ($1 in chips)`,
		);
		const folds = Array.from({ length: 20000 }, (_, k) => `p${k}: folds`);
		const text = [header, table, ...seats, "*** HOLE CARDS ***", ...folds];
		expect(parseGGPoker(text.join("\n"))).toEqual({
			hands: [],
			errors: [
				{ line: 9, message: "More than 6 seat lines for a 6-max table" },
			],
		});
		// A larger table is held to 10 seat lines; validate refuses it anyway.
		const big = [header, table.replace("6-max", "99999-max"), ...seats];
		expect(parseGGPoker(big.join("\n")).errors).toEqual([
			{ line: 13, message: "More than 10 seat lines for a 99999-max table" },
		]);
	});

	it("caps the errors from one hand instead of throwing", () => {
		const lines = sampleCash.trimEnd().split("\n");
		const junk = Array.from({ length: 130000 }, () => "Hero: dances");
		const text = [...lines.slice(0, 18), ...junk, ...lines.slice(18)];
		const result = parseGGPoker(text.join("\n"));
		expect(result.hands).toEqual([]);
		expect(result.errors).toHaveLength(101);
		expect(result.errors.at(-1)?.message).toBe(
			"Too many errors: only the first 100 are listed",
		);
	});

	// Each line is read at 25 and at 100 KB in the same run (see
	// `test/linear.ts`), so a slow runner slows both (#57).
	const lines = (n: number) => {
		const long = (s: string) => s.repeat(Math.ceil(n / s.length));
		return [
			["a cash header", `Poker Hand #HD1: Hold'em No Limit ${long(" ")}x`],
			[
				"a tournament header",
				`Poker Hand #TM1: Tournament #2, ${long(" Hold'em No Limit ")}- Level`,
			],
			["a table line", `${sampleCash.split("\n")[0]}\nTable '${long("' ")}`],
			[
				"a seat line",
				sampleCash.replace("Seat 1: d1d2d3d4", `Seat 1: ${long(" ($1")}`),
			],
			[
				"a dealt line",
				sampleCash.replace("Dealt to Hero", `Dealt to ${long(" [")}`),
			],
			[
				"a collected line",
				sampleCash.replace("a2a3a4a5 collected", long(" collected ")),
			],
			["a total pot line", sampleCash.replace("| Tax $0", long("| Tax $0 "))],
			[
				"a summary seat line",
				sampleCash.replace(
					"Seat 3: e1e2e3e4",
					`Seat 3: ${long(" showed [ won (")}`,
				),
			],
			[
				"a street marker",
				sampleCash.replace(
					"*** FLOP *** [7c 8d Qs]",
					`*** FLOP *** ${long("[")}`,
				),
			],
		];
	};
	it.each(lines(100000).map(([label], i) => [label, i] as const))(
		"reads a 100 KB line in %s in linear time",
		(label, i) => {
			const texts = [lines(25000)[i][1], lines(100000)[i][1]] as const;
			expect(superlinear(label, texts, parseGGPoker)).toBe(undefined);
		},
	);
});

describe("exportGGPoker", () => {
	// The cash sample was a real 2024 hand until #84 and is now written for
	// this repo in that layout, so it shows only that the importer and exporter
	// agree on it. The GTO Wizard file is the owner's own upload.
	it.each([
		["the GTO Wizard tournament file", gtowMtt],
		["the cash sample", sampleCash],
		["run_it_twice.txt", runItTwice],
		["mtt_bb_ante.txt", bbAnte],
		["multiway_allin.txt", multiway],
		["straddle.txt", straddle],
		["straddle_button.txt", straddleButton],
		["straddle_big_blind.txt", straddleBigBlind],
		["straddle_cutoff.txt", straddleCutoff],
		["restraddle.txt", restraddle],
		["side_pot_rake.txt", sidePotRake],
	])("reproduces %s byte for byte", (_, text) => {
		expect(exportGGPoker(withoutRaw(parseOne(text)))).toBe(text);
	});

	it("takes the Jackpot fee from the largest pot and 5% of each pot as rake", () => {
		// The amounts are those of a real raked GGPoker side-pot hand: $0.54
		// taken from pots of $11.58 and $0.24 leaves $11.05 and $0.23.
		const text = exportGGPoker(parseOne(sidePotRake));
		expect(text).toContain(
			"Hero collected $11.05 from pot\nHero collected $0.23 from pot",
		);
	});

	it.each([
		// #43, R3: the review's two real hands that splitting in proportion
		// missed, given as pots, Rake and Jackpot, and what each pot paid out.
		["HD1141773192", [56, 93], 6, 0, [54, 89]],
		["HD1141714708", [318, 866], 49, 5, [305, 825]],
		// No cap: 5% of $1.07 after the fee is 5 cents, of $0.62 3 cents.
		["the fee from a main pot", [107, 62], 8, 5, [97, 59]],
		// A capped rake scaled down: 15 and 43 cents become 13 and 36.
		["a capped rake", [318, 866], 49, 0, [305, 830]],
	] as const)(
		"splits the rake across pots as in %s",
		(_, pots, rake, jackpot, paid) => {
			const shares = splitRake(
				pots.map((amount) => ({ amount, eligible: [] })),
				rake + jackpot,
				[
					{ kind: "rake", amount: rake },
					{ kind: "jackpot", amount: jackpot },
				],
			);
			expect(pots.map((p, k) => p - shares[k])).toEqual(paid);
		},
	);

	it("counts the whole rake as Rake when its parts don't add up to it", () => {
		const pots = [
			{ amount: 400, eligible: [] },
			{ amount: 200, eligible: [] },
		];
		// 5% is 20 and 10 cents, so the largest pot takes the other 5.
		expect(splitRake(pots, 35, undefined)).toEqual([25, 10]);
		expect(splitRake(pots, 35, [{ kind: "rake", amount: 30 }])).toEqual([
			25, 10,
		]);
		// A capped rake whose parts add up to 15 of 20: all 20 is Rake, scaled
		// from 20 and 10 cents to 13 and 7. Used as listed, the 5 cent fee would
		// come from the largest pot first, giving 15 and 5 (review of #76, N7).
		expect(
			splitRake(pots, 20, [
				{ kind: "rake", amount: 10 },
				{ kind: "jackpot", amount: 5 },
			]),
		).toEqual([13, 7]);
	});

	it("never has a pot give less than nothing or more than it holds", () => {
		const shares = (amounts: number[], rake: number, jackpot = 0) =>
			splitRake(
				amounts.map((amount) => ({ amount, eligible: [] })),
				rake + jackpot,
				jackpot
					? [
							{ kind: "rake", amount: rake },
							{ kind: "jackpot", amount: jackpot },
						]
					: undefined,
			);
		expect(shares([3, 400, 200], 600)).toEqual([3, 400, 197]);
		// Review of #76, N2: each pot's 1 cent scaled by a half rounds back up
		// to 1, and the largest pot was left to give -1.
		expect(shares([20, 20, 20, 20], 2)).toEqual([0, 1, 1, 0]);
		expect(shares([20, 20, 20, 20, 20], 2, 1)).toEqual([0, 1, 1, 1, 0]);
		// The same over many made-up pots, rakes and fees (a fixed sequence, so
		// a failure repeats): every share is between 0 and its pot, and they
		// add up to the deductions.
		let n = 4321;
		const next = (below: number) => {
			n = (n * 1103515245 + 12345) % 2147483648;
			return n % below;
		};
		for (let i = 0; i < 500; i++) {
			const pots = Array.from({ length: 1 + next(6) }, () => 1 + next(3000));
			const total = pots.reduce((sum, p) => sum + p, 0);
			const all = next(Math.min(total, 400) + 1);
			const jackpot = next(2) ? next(all + 1) : 0;
			const split = shares(pots, all - jackpot, jackpot);
			expect(split.reduce((sum, r) => sum + r, 0)).toBe(all);
			split.forEach((r, k) => {
				expect(r).toBeGreaterThanOrEqual(0);
				expect(r).toBeLessThanOrEqual(pots[k]);
			});
		}
	});

	it("writes the level without the ante", () => {
		// The rest of the synthetic sample's export is in its snapshot: it gains
		// shows lines and GGPoker's hand words.
		expect(exportGGPoker(parseOne(sampleMtt)).split("\n")[0]).toBe(
			sampleMtt.split("\n")[0].replace("Level1(50/100(10))", "Level1(50/100)"),
		);
	});

	it("leaves out the EV Cashout lines, which the record doesn't hold", () => {
		expect(exportGGPoker(parseOne(evCashout))).toBe(
			evCashout
				.replace("Hero: Chooses to EV Cashout \n", "")
				.replace("Hero: Receives Cashout ($7.8)\n", "")
				.replace(", EV Cashout ($7.8)", ""),
		);
	});

	it.each(Object.entries(fixtures))("round-trips %s", (_, text) => {
		const hand = parseOne(text);
		expect(withoutRaw(parseOne(exportGGPoker(hand)))).toEqual(withoutRaw(hand));
	});

	it.each(Object.entries(fixtures))("snapshots the export of %s", (_, text) => {
		expect(exportGGPoker(parseOne(text))).toMatchSnapshot();
	});

	it("writes the second run's hand words only when it was dealt from the flop", () => {
		// All in before the flop, so both runs deal all five cards.
		const record: HandRecord = {
			...editorCash,
			secondBoard: { flop: ["Kc", "4c", "9h"], turn: "2d", river: "3d" },
		};
		const text = exportGGPoker(record, {
			playedAt: "2026-11-28T12:00:00.000Z",
		});
		expect(text).toContain("*** FIRST FLOP *** [Qd 8c 3s]");
		expect(text).toContain("*** SECOND FLOP *** [Kc 4c 9h]");
		expect(text).toContain(
			"Seat 3: Hero (small blind) showed [Js Jh] and won ($22.35) with Pair of Queens and Pair of Jacks, and lost with Pair of Jacks",
		);
		expect(text).toContain(
			"Seat 4: Bo (big blind) showed [Ac Kd] and lost with Pair of Queens, and won ($22.35) with Pair of Kings",
		);
		const parsed = parseOne(text);
		expect(parsed.secondBoard).toEqual(record.secondBoard);
		expect(withoutRaw(parseOne(exportGGPoker(parsed)))).toEqual(
			withoutRaw(parsed),
		);
	});
});

/** The parts of the rake GGPoker writes for a record with only a rake. */
const rakeOnly = (rake: number) =>
	(["rake", "jackpot", "bingo", "fortune", "tax"] as const).map((kind) => ({
		kind,
		amount: kind === "rake" ? rake : 0,
	}));

/** A hand as the editor would build it: cash, no source. */
const editorCash: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 6,
	sb: 25,
	bb: 50,
	ante: 0,
	anteType: "none",
	currency: "USD",
	seats: [
		{ seat: 1, name: "Ana", stack: 5000 },
		{ seat: 3, name: "Hero", stack: 7340, cards: ["Js", "Jh"] },
		{ seat: 4, name: "Bo", stack: 2210 },
		{ seat: 6, name: "Cy", stack: 10000 },
	],
	buttonSeat: 1,
	heroSeat: 3,
	actions: [
		{ seat: 3, street: "preflop", type: "post", kind: "sb", amount: 25 },
		{ seat: 4, street: "preflop", type: "post", kind: "bb", amount: 50 },
		{ seat: 6, street: "preflop", type: "raise", amount: 150 },
		{ seat: 1, street: "preflop", type: "fold" },
		{ seat: 3, street: "preflop", type: "raise", amount: 500 },
		{ seat: 4, street: "preflop", type: "raise", amount: 2210 },
		{ seat: 6, street: "preflop", type: "fold" },
		{ seat: 3, street: "preflop", type: "call", amount: 1710 },
	],
	board: { flop: ["Qd", "8c", "3s"], turn: "Th", river: "Qs" },
	showdown: [
		{ seat: 4, type: "show", cards: ["Ac", "Kd"] },
		{ seat: 3, type: "show" },
	],
	rake: 100,
};

describe("records built in code", () => {
	it("are valid", () => {
		expect(validate(editorCash)).toEqual([]);
	});

	it("export with a synthetic id and table name, and round-trip", () => {
		const text = exportGGPoker(editorCash, {
			playedAt: "2026-11-28T12:00:00.000Z",
		});
		expect(text).toMatchSnapshot();
		const [header, table] = text.split("\n");
		expect(header).toMatch(
			/^Poker Hand #HD9\d{9}: Hold'em No Limit \(\$0\.25\/\$0\.5\) - 2026\/11\/28 12:00:00$/,
		);
		expect(table).toBe("Table 'Replayer' 6-max Seat #1 is the button");
		expect(
			exportGGPoker(editorCash, { playedAt: "2026-11-28T12:00:00.000Z" }),
		).toBe(text);
		const { source, ...parsed } = parseOne(text);
		// The show with no cards of its own takes the seat's cards.
		expect(parsed).toEqual({
			...editorCash,
			tableName: "Replayer",
			deductions: rakeOnly(100),
			showdown: [
				{ seat: 4, type: "show", cards: ["Ac", "Kd"] },
				{ seat: 3, type: "show", cards: ["Js", "Jh"] },
			],
			seats: editorCash.seats.map((s) =>
				s.seat === 4 ? { ...s, cards: ["Ac", "Kd"] } : s,
			),
		});
		expect(source).toMatchObject({
			site: "GGPoker",
			playedAt: "2026-11-28T12:00:00.000Z",
		});
	});

	it("list a split pot's winners clockwise from the button", () => {
		// Real split pots are listed this way in 319 of 334 cases.
		const hand = parseOne(gtowMtt);
		const text = exportGGPoker({
			...hand,
			board: { flop: ["Ac", "Ks", "Qh"], turn: "Jc", river: "Tc" },
		});
		// The button is seat 3, so seat 5 comes before seat 2.
		expect(text).toContain(
			"*** SHOWDOWN ***\ndeadbeef collected 10,840 from pot\nHero collected 10,840 from pot\n",
		);
	});

	it("write only (small blind) for the button heads-up", () => {
		const { showdown: _showdown, ...noShowdown } = editorCash;
		const headsUp: HandRecord = {
			...noShowdown,
			seats: editorCash.seats.filter((s) => s.seat === 1 || s.seat === 3),
			heroSeat: 3,
			actions: [
				{ seat: 1, street: "preflop", type: "post", kind: "sb", amount: 25 },
				{ seat: 3, street: "preflop", type: "post", kind: "bb", amount: 50 },
				{ seat: 1, street: "preflop", type: "fold" },
			],
			board: {},
			rake: 0,
		};
		const text = exportGGPoker(headsUp, {
			playedAt: "2026-11-28T12:00:00.000Z",
		});
		expect(text).toContain("Seat 1: Ana (small blind) folded before Flop\n");
		expect(text).toContain("Seat 3: Hero (big blind) collected ($0.5)\n");
		const { source: _source, ...parsed } = parseOne(text);
		expect(parsed).toEqual({
			...headsUp,
			tableName: "Replayer",
			deductions: rakeOnly(0),
		});
	});

	it("write a folded player's show after the last card", () => {
		// As in a real hand where a player who folded before the flop shows
		// after an all-in is run out.
		const record: HandRecord = {
			...editorCash,
			seats: editorCash.seats.map((s) =>
				s.seat === 6 ? { ...s, cards: ["9d", "9c"] } : s,
			),
			showdown: [{ seat: 6, type: "show" }, ...(editorCash.showdown ?? [])],
		};
		const text = exportGGPoker(record, {
			playedAt: "2026-11-28T12:00:00.000Z",
		});
		expect(text).toContain(
			"*** RIVER *** [Qd 8c 3s Th] [Qs]\nCy: shows [9d 9c] (Pair of Queens and Pair of Nines)\n*** SHOWDOWN ***",
		);
		expect(text).toContain(
			"Bo: shows [Ac Kd]\nHero: shows [Js Jh]\n*** FLOP ***",
		);
	});

	it("refuse what GGPoker can't write", () => {
		expect(() =>
			exportGGPoker({
				...editorCash,
				actions: editorCash.actions.slice(0, 4),
				board: {},
			}),
		).toThrow("has not finished");
		expect(() => exportGGPoker({ ...editorCash, currency: "EUR" })).toThrow(
			"does not support the currency EUR",
		);
		expect(() =>
			exportGGPoker({
				...editorCash,
				seats: editorCash.seats.map((s) => ({ ...s, cards: undefined })),
			}),
		).toThrow("shows but has no cards");
		expect(() => exportGGPoker(editorCash, { playedAt: "garbage" })).toThrow(
			'Invalid playedAt "garbage"',
		);
		const twice = parseOne(runItTwice);
		expect(() =>
			exportGGPoker({
				...twice,
				secondBoard: { flop: ["4d", "4c", "9h"], turn: "Jc", river: "3d" },
			}),
		).toThrow("second board must differ");
	});
});

describe("between GGPoker and PokerStars", () => {
	// PokerStars writes a tournament name it can't keep as its buy-in, so the
	// name is left out; the buy-in is compared on its own in each direction.
	const comparable = (h: HandRecord) => {
		// PokerStars lists only the rake, where GGPoker lists its parts.
		const { source: _source, tournament, deductions: _deductions, ...rest } = h;
		return {
			...rest,
			// A PokerStars tournament table is "<tournament id> <table number>",
			// a GGPoker one the number alone. A cash table from the other site
			// gets a made-up name.
			tableName: tournament ? rest.tableName?.replace(/^\d+ /, "") : undefined,
			showdown:
				rest.showdown && [...rest.showdown].sort((a, b) => a.seat - b.seat),
			tournament: tournament && { ...tournament, name: "", buyIn: 0 },
		};
	};
	it.each(
		Object.entries(fixtures).filter(
			// PokerStars has no run it twice or straddles.
			([name]) => name !== "run_it_twice.txt" && !name.includes("straddle"),
		),
	)(
		"a GGPoker hand exported as PokerStars text parses back equal: %s",
		(_, text) => {
			const hand = parseOne(text);
			const back = parsePokerStars(exportPokerStars(hand));
			expect(back.errors).toEqual([]);
			expect(comparable(back.hands[0])).toEqual(comparable(hand));
			expect(back.hands[0].tournament?.buyIn).toBe(hand.tournament?.buyIn);
		},
	);

	it.each([
		["the PokerStars cash sample", psSampleCash],
		["the PokerStars tournament sample", psSampleMtt],
		["the PokerStars GTO Wizard cash file", psGtowCash],
		["the PokerStars GTO Wizard tournament file", psGtowMtt],
		["game_header_three_allins_side_pots.txt", psGameHeaderSidePots],
		["side_pots_3way_allin.txt", psSidePots],
		["split_pot.txt", psSplitPot],
		["dead_blind_sitting_out.txt", psDeadBlind],
	])(
		"a PokerStars hand exported as GGPoker text parses back equal: %s",
		(_, text) => {
			const ps = parsePokerStars(text);
			expect(ps.errors).toEqual([]);
			const back = parseGGPoker(exportGGPoker(ps.hands[0]));
			expect(back.errors).toEqual([]);
			expect(comparable(back.hands[0])).toEqual(comparable(ps.hands[0]));
			expect(back.hands[0].tournament?.buyIn).toBe(
				ps.hands[0].tournament?.buyIn,
			);
		},
	);

	it.each([
		// #43, R1: the GGPoker importer took the first part alone.
		["the PokerStars GTO Wizard tournament file", psGtowMtt, 1100],
		["the PokerStars tournament sample", psSampleMtt, 660],
		["side_pots_3way_allin.txt", psSidePots, 550],
	])(
		"keeps a PokerStars buy-in of several parts in GGPoker text: %s",
		(_, text, buyIn) => {
			const [hand] = parsePokerStars(text).hands;
			expect(hand.tournament?.buyIn).toBe(buyIn);
			expect(parseOne(exportGGPoker(hand)).tournament?.buyIn).toBe(buyIn);
		},
	);

	it.each([
		// Only a name that is all buy-in is added up (review of #76, N7);
		// anything else gives its first dollar amount, as before.
		["$10+$1", 1100],
		["Bounty $10+$1", 1000],
		["$10+$1 Turbo", 1000],
	])("reads the buy-in of a GGPoker tournament named %s", (name, buyIn) => {
		const [hand] = parsePokerStars(psGtowMtt).hands;
		const text = exportGGPoker(hand);
		expect(text).toContain("$10.00+$1.00 USD");
		const renamed = text.replaceAll("$10.00+$1.00 USD", name);
		expect(parseOne(renamed).tournament?.buyIn).toBe(buyIn);
	});
});

describe("amounts and words", () => {
	it("reads and writes GGPoker amounts", () => {
		expect(parseAmount("$0.1", true)).toBe(10);
		expect(parseAmount("$2.19", true)).toBe(219);
		expect(parseAmount("$2,000", true)).toBe(200000);
		expect(parseAmount("$3,270.7", true)).toBe(327070);
		expect(parseAmount("21,680", false)).toBe(21680);
		for (const bad of ["$1.", "$ .5", "1,2,3", "$1,0000", "1.5", "$1.234"])
			expect(parseAmount(bad, bad.startsWith("$"))).toBeNull();
		expect(
			[10, 219, 230, 1000, 200000, 327070].map((n) => formatAmount(n, true)),
		).toEqual(["$0.1", "$2.19", "$2.3", "$10", "$2,000", "$3,270.7"]);
		expect(formatAmount(1234567, false)).toBe("1,234,567");
	});

	const words = (cards: string) =>
		describeHand(evaluate(cards.split(" ") as Card[]).value);
	it.each([
		["Ah Jc 9d 6s 2c", "Ace-High"],
		["Ah Ac 9d 6s 2c", "Pair of Aces"],
		["2h 2c 9d 9s Kc", "Pair of Nines and Pair of Twos"],
		["3h 3c 3d 6s 2c", "Three Treys"],
		["Ah 2c 3d 4s 5c", "Fives-High Straight"],
		["Th Jc Qd Ks Ac", "Aces-High Straight"],
		["Kh 9h 6h 4h 2h", "King High Flush"],
		["7h 7c 7d Js Jc", "Sevens Full over Jacks"],
		["Kh Kc Kd Ks 2c", "Four Kings"],
		["7h 8h 9h Th Jh", "Jack-High Straight Flush"],
		["Ah 2h 3h 4h 5h", "Five-High Straight Flush"],
		["Th Jh Qh Kh Ah", "Royal Flush"],
	])("describes %s as %s", (cards, expected) => {
		expect(words(cards)).toBe(expected);
	});
});

// #43, R5: each test here fails under a change to the importer or exporter
// that the review of PR #41 found no test caught.
describe("what the review's surviving mutations showed untested (#43, R5)", () => {
	it("reads the two older header forms", () => {
		// Two spaces before the stakes, as in every real 2023 cash file.
		const spaced = sampleCash.replace(
			"Hold'em No Limit ($0.25/$0.5)",
			"Hold'em No Limit  ($0.25/$0.5)",
		);
		expect(withoutRaw(parseOne(spaced))).toEqual({
			...withoutRaw(parseOne(sampleCash)),
			source: expect.objectContaining({
				headerTime: "2024/03/14 21:07:13",
			}),
		});
		// A space after the level, as in real 2020 and 2021 tournament files.
		const level = gtowMtt.replace("Level12(600/1,200)", "Level12 (600/1,200)");
		expect(parseOne(level)).toMatchObject({
			sb: 600,
			bb: 1200,
			tournament: { level: 12 },
		});
	});

	it("rejects a board run twice that is missing a street", () => {
		for (const line of [
			"*** FIRST RIVER *** [Kd 7s 2h Qc] [Ad]\n",
			"*** SECOND RIVER *** [Kd 7s 2h Kc] [Ks]\n",
		])
			expect(rejected(runItTwice.replace(line, ""))).toContainEqual({
				line: lineOf(runItTwice, "*** SUMMARY ***") - 1,
				message: "The hand has not finished: the board is incomplete",
			});
	});

	it("rejects a second run of the board when a player folded", () => {
		const text = sampleCash.replace(
			"e1e2e3e4: calls $4.25\na2a3a4a5: shows [Td 9d] (Queens-High Straight)\ne1e2e3e4: shows [Qh Kc] (Pair of Queens)\n",
			"e1e2e3e4: folds\n*** SECOND RIVER *** [7c 8d Qs Jh] [2h]\n",
		);
		expect(rejected(text)).toContainEqual({
			line: lineOf(text, "*** SUMMARY ***"),
			message: "The board was run twice without a showdown",
		});
	});

	it("rejects action after the board was run twice", () => {
		const text = runItTwice.replace(
			"*** SECOND RIVER *** [Kd 7s 2h Kc] [Ks]\n",
			"*** SECOND RIVER *** [Kd 7s 2h Kc] [Ks]\nHero: checks\n",
		);
		expect(rejected(text)).toEqual([
			{
				line: lineOf(text, "Hero: checks"),
				message: "Action after the board was run twice",
			},
		]);
	});

	it("reads a second small blind as a dead blind", () => {
		// The button posts a missed small blind, which goes into the pot.
		const text = sampleCash
			.replace(
				"a2a3a4a5: posts big blind $0.5\n",
				"a2a3a4a5: posts big blind $0.5\ne1e2e3e4: posts small blind $0.25\n",
			)
			.replace("Total pot $14.25 |", "Total pot $14.5 |")
			.replaceAll("$13.54", "$13.79");
		expect(parseOne(text).actions[2]).toEqual({
			seat: 3,
			street: "preflop",
			type: "post",
			kind: "dead",
			amount: 25,
		});
	});

	it("takes the nominal ante as the largest one posted", () => {
		const post = (seat: number, kind: "ante" | "bb", amount: number) =>
			({ seat, street: "preflop", type: "post", kind, amount }) as const;
		const seats = [1, 2, 3].map((seat) => ({
			seat,
			name: `p${seat}`,
			stack: 1000,
		}));
		// A player all in for less on the ante is listed first.
		expect(
			inferAnte(
				[post(1, "ante", 40), post(2, "ante", 100), post(3, "ante", 100)],
				seats,
				200,
			),
		).toEqual({ ante: 100, anteType: "each" });
	});

	it.each([
		[
			"a forced post after the deal",
			"Dealt to f1f2f3f4 \n",
			"Dealt to f1f2f3f4 \nf1f2f3f4: posts the ante $0.05\n",
			"f1f2f3f4: posts the ante",
			"Forced post after the deal",
		],
		[
			"an action before the deal",
			"*** HOLE CARDS ***\n",
			"Hero: folds\n*** HOLE CARDS ***\n",
			"Hero: folds",
			"Action before *** HOLE CARDS ***",
		],
		[
			"hole cards dealt to two players",
			"Dealt to f1f2f3f4 \n",
			"Dealt to f1f2f3f4 [5c 5h]\n",
			"Dealt to f1f2f3f4 [5c 5h]",
			"Hole cards dealt to two players",
		],
		[
			"a summary's cards that conflict with the shows line",
			"showed [Td 9d] and won",
			"showed [Td 9c] and won",
			"Seat 6: a2a3a4a5 (big blind) showed",
			"Conflicting hole cards",
		],
		[
			"a player who shows twice",
			"e1e2e3e4: shows [Qh Kc] (Pair of Queens)\n",
			"e1e2e3e4: shows [Qh Kc] (Pair of Queens)\ne1e2e3e4: shows [Qh Kc] (Pair of Queens)\n",
			"*** SHOWDOWN ***",
			"Shows a second time",
		],
	])("rejects %s", (_, from, to, at, message) => {
		const text = sampleCash.replace(from, to);
		const line =
			at === "*** SHOWDOWN ***" ? lineOf(text, at) - 1 : lineOf(text, at);
		expect(rejected(text)).toContainEqual({ line, message });
	});

	it("rejects a hand with no summary", () => {
		const text = sampleCash.slice(0, sampleCash.indexOf("*** SUMMARY ***"));
		expect(rejected(text)).toContainEqual({
			line: text.trimEnd().split("\n").length,
			message: "Missing *** SUMMARY ***",
		});
	});

	it("rejects a summary that leaves out what a player collected", () => {
		const text = gtowMtt.replace(
			"and won (21,680) with Pair of Aces",
			"and lost with Pair of Aces",
		);
		expect(rejected(text)).toEqual([
			{
				line: lineOf(text, "*** SUMMARY ***"),
				message:
					"The summary says Hero won 0, but the collected lines give 21,680",
			},
		]);
	});

	it("reads a name that starts with another name and a colon", () => {
		const text = sampleCash.replaceAll("f1f2f3f4", "a2a3a4a5: b");
		const hand = parseOne(text);
		expect(hand.seats.find((s) => s.seat === 5)?.name).toBe("a2a3a4a5: b");
		expect(hand.actions).toContainEqual({
			seat: 5,
			street: "preflop",
			type: "fold",
		});
	});

	it("keeps the dealt order of a hero's cards over a later shows line", () => {
		const text = gtowMtt
			.replace("Hero: shows [Ad Jd]", "Hero: shows [Jd Ad]")
			.replace("Hero showed [Ad Jd]", "Hero showed [Jd Ad]");
		const hand = parseOne(text);
		expect(hand.seats.find((s) => s.seat === 2)?.cards).toEqual(["Ad", "Jd"]);
		expect(hand.showdown?.find((e) => e.seat === 2)?.cards).toEqual([
			"Jd",
			"Ad",
		]);
	});

	it("rejects a date that doesn't exist", () => {
		expect(parseTime("2026/02/30 12:00:00")).toBeNull();
		expect(parseTime("2026/02/28 24:00:00")).toBeNull();
		expect(parseTime("2026/02/28 23:59:59")).toBe("2026-02-28T23:59:59.000Z");
	});

	it("refuses a record it can't write, each with its own reason", () => {
		expect(() => exportGGPoker({ ...editorCash, sb: -1 })).toThrow(
			/^Invalid hand: /,
		);
		expect(() =>
			exportGGPoker({
				...editorCash,
				actions: editorCash.actions.slice(0, 4),
				board: {},
			}),
		).toThrow(/^The hand has not finished$/);
		expect(() =>
			exportGGPoker({ ...editorCash, board: { flop: ["Qd", "8c", "3s"] } }),
		).toThrow(/^The hand has not finished: the board is incomplete$/);
		// The big blind folds, so no one is left to run the board twice for.
		const folded: HandRecord = {
			...editorCash,
			actions: [
				...editorCash.actions.slice(0, 7),
				{ seat: 3, street: "preflop", type: "fold" },
			],
			board: {},
			showdown: undefined,
			secondBoard: { flop: ["4d", "4c", "9h"], turn: "Jc", river: "3d" },
		};
		expect(() => exportGGPoker(folded)).toThrow(
			/^A second board needs a showdown/,
		);
	});

	it("writes a seat that mucks without cards as mucked, and no board when there is none", () => {
		const muck: HandRecord = {
			...editorCash,
			showdown: [
				{ seat: 3, type: "show" },
				{ seat: 4, type: "muck" },
			],
		};
		const text = exportGGPoker(muck, { playedAt: "2026-11-28T12:00:00.000Z" });
		expect(text).toContain("Seat 4: Bo (big blind) mucked\n");
		const preflop = exportGGPoker(
			{
				...editorCash,
				actions: [
					...editorCash.actions.slice(0, 7),
					{ seat: 3, street: "preflop", type: "fold" },
				],
				board: {},
				showdown: undefined,
			},
			{ playedAt: "2026-11-28T12:00:00.000Z" },
		);
		expect(preflop).not.toContain("Board [");
	});

	it("doesn't keep a hand id from another site, or a tournament id that isn't a number", () => {
		const [ps] = parsePokerStars(psGtowMtt).hands;
		const source = ps.source as NonNullable<HandRecord["source"]>;
		const tournament = ps.tournament as NonNullable<HandRecord["tournament"]>;
		// An id in GGPoker's form, on an unedited PokerStars hand.
		const other = exportGGPoker({
			...ps,
			source: { ...source, originalHandId: "TM1234567890" },
		}).split("\n")[0];
		expect(other).not.toContain("TM1234567890");
		expect(other).toMatch(/^Poker Hand #TM\d{10}: Tournament #9990000002, /);
		const header = exportGGPoker({
			...ps,
			tournament: { ...tournament, id: "T-77" },
		}).split("\n")[0];
		expect(header).toMatch(/^Poker Hand #TM\d{10}: Tournament #\d{10}, /);
	});

	it("writes the buy-in, or else 'Tournament', for a name it can't write", () => {
		const [ps] = parsePokerStars(psGtowMtt).hands;
		const tournament = ps.tournament as NonNullable<HandRecord["tournament"]>;
		const title = (name: string, buyIn: number) =>
			exportGGPoker({ ...ps, tournament: { ...tournament, name, buyIn } })
				.split("\n")[0]
				.replace(/^.*?Tournament #\d+, /, "")
				.replace(/ Hold'em.*$/, "");
		expect(title(" padded ", 1100)).toBe("$11");
		expect(title(" padded ", 0)).toBe("Tournament");
	});
});
