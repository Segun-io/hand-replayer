import { describe, expect, it } from "vitest";
import gtowCash from "../../../../docs/research/gtow/pokerstars_cash_6max_3bet.txt?raw";
import gtowMtt from "../../../../docs/research/gtow/pokerstars_mtt_8max_bbante_allin.txt?raw";
import sampleCash from "../../../../docs/research/samples/pokerstars_cash.txt?raw";
import sampleMtt from "../../../../docs/research/samples/pokerstars_mtt.txt?raw";
import { superlinear } from "../../test/linear";
import { evaluate } from "../evaluator";
import { type Action, type Card, fingerprint, type HandRecord } from "../hand";

type Tournament = NonNullable<HandRecord["tournament"]>;

import { exportGGPoker, parseGGPoker } from "../ggpoker";
import { exportCaveats } from "../gtow";
import { potRakes } from "../rake";
import { replay, validate } from "../rules";
import { payout, rankShowdown, tableChip } from "../showdown";
import anteAllInFolds from "./fixtures/ante_allin_sitting_out_folds.txt?raw";
import bbAllInAfterAnteFolds from "./fixtures/bb_allin_after_ante_folds.txt?raw";
import cash9maxHeroFolds from "./fixtures/cash_9max_hero_folds_turn.txt?raw";
import cash2008 from "./fixtures/cash_2008_no_currency_code.txt?raw";
import cashHeadsUp from "./fixtures/cash_heads_up_trailing_spaces.txt?raw";
import deadBlind from "./fixtures/dead_blind_sitting_out.txt?raw";
import endsPreflop from "./fixtures/ends_preflop.txt?raw";
import gameHeaderSidePots from "./fixtures/game_header_three_allins_side_pots.txt?raw";
import headsUp from "./fixtures/heads_up.txt?raw";
import sbAllInAllFold from "./fixtures/sb_allin_sitting_out_all_fold.txt?raw";
import shortBbRaiseOverCall from "./fixtures/short_bb_allin_raise_over_call.txt?raw";
import sidePots from "./fixtures/side_pots_3way_allin.txt?raw";
import splitPot from "./fixtures/split_pot.txt?raw";
import uncalledBet from "./fixtures/uncalled_bet.txt?raw";
import {
	describeHand,
	describeKicker,
	formatStakes,
	formatTime,
	namesBuyIn,
	parseTime,
} from "./format";
import { exportPokerStars, parsePokerStars } from "./index";

const fixtures = {
	"docs/research/samples/pokerstars_cash.txt": sampleCash,
	"docs/research/samples/pokerstars_mtt.txt": sampleMtt,
	"docs/research/gtow/pokerstars_cash_6max_3bet.txt": gtowCash,
	"docs/research/gtow/pokerstars_mtt_8max_bbante_allin.txt": gtowMtt,
	"side_pots_3way_allin.txt": sidePots,
	"uncalled_bet.txt": uncalledBet,
	"split_pot.txt": splitPot,
	"heads_up.txt": headsUp,
	"ends_preflop.txt": endsPreflop,
	"dead_blind_sitting_out.txt": deadBlind,
	"game_header_three_allins_side_pots.txt": gameHeaderSidePots,
	"cash_heads_up_trailing_spaces.txt": cashHeadsUp,
	"cash_9max_hero_folds_turn.txt": cash9maxHeroFolds,
	"cash_2008_no_currency_code.txt": cash2008,
};

const parseOne = (text: string) => {
	const result = parsePokerStars(text);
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

describe("parsePokerStars", () => {
	it.each(Object.entries(fixtures))("parses %s and validates it", (_, text) => {
		const hand = parseOne(text);
		expect(validate(hand)).toEqual([]);
		expect(hand.source?.rawText).toBe(text.replace(/\n+$/, ""));
	});

	it("reads the cash sample", () => {
		const hand = parseOne(sampleCash);
		expect(hand).toMatchObject({
			tableSize: 6,
			sb: 2,
			bb: 5,
			currency: "USD",
			buttonSeat: 2,
			heroSeat: 6,
			rake: 32,
			anteType: "none",
			board: { flop: ["Td", "8c", "4s"], turn: "8h", river: "Kc" },
			source: {
				site: "PokerStars",
				originalHandId: "999000000302",
				playedAt: "2017-09-18T13:42:07.000Z",
			},
		});
		// The player sitting out is not dealt in, and the mucked hand is the hero's.
		expect(hand.seats.map((s) => s.seat)).toEqual([2, 3, 4, 5, 6]);
		// The showdown keeps the text's order, the river bettor first, not the
		// seats' order.
		expect(hand.showdown).toEqual([
			{ seat: 4, type: "show", cards: ["As", "8s"] },
			{ seat: 6, type: "muck" },
			{ seat: 2, type: "show", cards: ["8d", "Qc"] },
		]);
		expect(hand.seats[4].cards).toEqual(["Qh", "Jh"]);
	});

	it("reads tournament headers, antes and all-ins", () => {
		const hand = parseOne(sampleMtt);
		expect(hand).toMatchObject({
			currency: "chips",
			sb: 250,
			bb: 500,
			ante: 60,
			anteType: "each",
			tournament: {
				id: "999000301",
				name: "$3.00+$3.00+$0.60 USD",
				buyIn: 660,
				level: 16,
			},
			source: { playedAt: "2016-07-16T19:14:51.000Z" },
		});
		expect(hand.actions).toContainEqual({
			seat: 8,
			street: "preflop",
			type: "raise",
			amount: 7780,
		});
		const bbAnte = parseOne(gtowMtt);
		expect(bbAnte).toMatchObject({ ante: 1200, anteType: "bb" });
		expect(bbAnte.actions[0]).toEqual({
			seat: 7,
			street: "preflop",
			type: "post",
			kind: "ante",
			amount: 1200,
		});
	});

	it("reads a dead blind as a live big blind and a dead small blind", () => {
		const hand = parseOne(deadBlind);
		expect(hand.actions.slice(2, 4)).toEqual([
			{ seat: 3, street: "preflop", type: "post", kind: "extraBb", amount: 10 },
			{ seat: 3, street: "preflop", type: "post", kind: "dead", amount: 5 },
		]);
		expect(hand.seats.some((s) => s.name === "HRfix_Zoe")).toBe(false);
	});

	it("reads several hands from one text", () => {
		const result = parsePokerStars(`${gtowCash}\n\n\n${sampleMtt}\n\n`);
		expect(result.errors).toEqual([]);
		expect(result.hands.map((h) => h.source?.originalHandId)).toEqual([
			"999000000001",
			"999000000301",
		]);
		expect(result.hands[1].source?.rawText).toBe(sampleMtt.trimEnd());
	});

	it("reports a broken line by its line number", () => {
		const lines = gtowCash.split("\n");
		expect(lines[18]).toBe("HRspike_Hero: calls $6");
		lines[18] = "HRspike_Hero: calls six dollars";
		const result = parsePokerStars(lines.join("\n"));
		expect(result.hands).toEqual([]);
		expect(result.errors).toEqual([
			{ line: 19, message: "Unrecognised action" },
		]);
	});

	it("counts line numbers across hands and keeps the good ones", () => {
		const broken = gtowMtt.replace("HRspike_Gus: folds", "HRspike_Gus: flods");
		const result = parsePokerStars(`${gtowCash}\n\n${broken}`);
		expect(result.hands).toHaveLength(1);
		// The cash hand is lines 1-44, two blank lines follow, and Gus folds on
		// line 18 of the tournament hand.
		expect(result.errors).toEqual([
			{ line: 64, message: "Unrecognised action" },
		]);
	});

	it("reports a rules violation at the action's line", () => {
		const result = parsePokerStars(
			gtowCash.replace(
				"HRspike_Ben: raises $6 to $8.50",
				"HRspike_Ben: raises $0.10 to $2.60",
			),
		);
		expect(result.hands).toEqual([]);
		expect(result.errors).toEqual([
			{ line: 16, message: "Illegal amount (actions.5)" },
		]);
	});

	it("rejects text that is not a hand", () => {
		expect(parsePokerStars("hello").errors).toEqual([
			{ line: 1, message: "Expected a PokerStars hand header" },
		]);
		expect(parsePokerStars("")).toEqual({ hands: [], errors: [] });
	});
});

describe("exportPokerStars", () => {
	it.each([
		["the GTO Wizard cash file", gtowCash],
		["the GTO Wizard tournament file", gtowMtt],
		["side_pots_3way_allin.txt", sidePots],
		["uncalled_bet.txt", uncalledBet],
		["split_pot.txt", splitPot],
		["heads_up.txt", headsUp],
		["ends_preflop.txt", endsPreflop],
		["cash_heads_up_trailing_spaces.txt", cashHeadsUp],
	])("reproduces %s byte for byte", (_, text) => {
		expect(exportPokerStars(withoutRaw(parseOne(text)))).toBe(text);
	});

	it("names the lower kicker, and keeps the showdown's order", () => {
		// Two players show three Eights and the ace kicker wins: the loser's line
		// says "- lower kicker", as real PokerStars hands do, and the winner's
		// says nothing more. The river bettor shows first, not seat 2.
		const lines = exportPokerStars(parseOne(sampleCash)).split("\n");
		const from = lines.indexOf("*** SHOW DOWN ***");
		expect(lines.slice(from + 1, from + 5)).toEqual([
			"HRdoc_Lark: shows [As 8s] (three of a kind, Eights)",
			"HRdoc_Kit: mucks hand ",
			"HRdoc_Nell: shows [8d Qc] (three of a kind, Eights - lower kicker)",
			"HRdoc_Lark collected $6.15 from pot",
		]);
	});

	it("doesn't call a kicker lower against a hand that was mucked", () => {
		// The hero mucks three Eights with an ace kicker, above the button's queen
		// kicker, and a full house wins: only a shown hand makes a kicker lower.
		const text = edit(
			sampleCash,
			["Dealt to HRdoc_Kit [Qh Jh]", "Dealt to HRdoc_Kit [As 8s]"],
			[
				"HRdoc_Lark: shows [As 8s] (three of a kind, Eights)",
				"HRdoc_Lark: shows [Kd Kh] (a full house, Kings full of Eights)",
			],
			[
				" (three of a kind, Eights - lower kicker)",
				" (three of a kind, Eights)",
			],
			[
				"showed [As 8s] and won ($6.15) with three of a kind, Eights",
				"showed [Kd Kh] and won ($6.15) with a full house, Kings full of Eights",
			],
			["HRdoc_Kit mucked [Qh Jh]", "HRdoc_Kit mucked [As 8s]"],
		);
		expect(exportPokerStars(parseOne(text)).split("\n")).toContain(
			"HRdoc_Nell: shows [8d Qc] (three of a kind, Eights)",
		);
	});

	it("names the kickers of a better hand shown after one with the same words (#97, item 3)", () => {
		// The sample with the two shows the other way round: the queen kicker
		// is shown first and gets nothing, and the ace kicker after it names the
		// kicker that beats it.
		const text = edit(sampleCash, [
			"HRdoc_Lark: shows [As 8s] (three of a kind, Eights)\nHRdoc_Kit: mucks hand\nHRdoc_Nell: shows [8d Qc] (three of a kind, Eights - lower kicker)",
			"HRdoc_Nell: shows [8d Qc] (three of a kind, Eights)\nHRdoc_Kit: mucks hand\nHRdoc_Lark: shows [As 8s] (three of a kind, Eights - Ace kicker)",
		]);
		const record = parseOne(text);
		const lines = exportPokerStars(record).split("\n");
		const from = lines.indexOf("*** SHOW DOWN ***");
		expect(lines.slice(from + 1, from + 4)).toEqual([
			"HRdoc_Nell: shows [8d Qc] (three of a kind, Eights)",
			"HRdoc_Kit: mucks hand ",
			"HRdoc_Lark: shows [As 8s] (three of a kind, Eights - Ace kicker)",
		]);
		expect(fingerprint(parseOne(exportPokerStars(record)))).toBe(
			fingerprint(record),
		);
	});

	it("drops only the sitting-out seat, which the hand record has no place for", () => {
		expect(exportPokerStars(parseOne(deadBlind))).toBe(
			deadBlind.replace(
				"Seat 5: HRfix_Zoe ($6.30 in chips) is sitting out\n",
				"",
			),
		);
	});

	it.each(Object.entries(fixtures))("round-trips %s", (_, text) => {
		const hand = parseOne(text);
		expect(withoutRaw(parseOne(exportPokerStars(hand)))).toEqual(
			withoutRaw(hand),
		);
	});

	it.each(Object.entries(fixtures))(
		"matches the snapshot for %s",
		(_, text) => {
			expect(exportPokerStars(parseOne(text))).toMatchSnapshot();
		},
	);
});

const post = (
	seat: number,
	kind: "sb" | "bb" | "ante",
	amount: number,
): Action => ({ seat, street: "preflop", type: "post", kind, amount });
const act = (
	seat: number,
	street: Action["street"],
	type: "fold" | "check" | "call" | "bet" | "raise",
	amount = 0,
): Action =>
	type === "fold" || type === "check"
		? { seat, street, type }
		: { seat, street, type, amount };

/** A €1/€2 cash hand made in the editor: no source, so the export invents an id and table. */
const editorCash: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 6,
	sb: 100,
	bb: 200,
	ante: 0,
	anteType: "none",
	currency: "EUR",
	seats: [
		{ seat: 1, name: "Hero", stack: 20000, cards: ["Qc", "Qd"] },
		{ seat: 3, name: "Villain One", stack: 15050 },
		{ seat: 4, name: "Villain: Two", stack: 31000, cards: ["Jh", "Js"] },
	],
	buttonSeat: 1,
	heroSeat: 1,
	actions: [
		post(3, "sb", 100),
		post(4, "bb", 200),
		act(1, "preflop", "raise", 600),
		act(3, "preflop", "call", 500),
		act(4, "preflop", "call", 400),
		act(3, "flop", "check"),
		act(4, "flop", "bet", 1200),
		act(1, "flop", "call", 1200),
		act(3, "flop", "fold"),
		act(4, "turn", "check"),
		act(1, "turn", "check"),
		act(4, "river", "bet", 2500),
		act(1, "river", "raise", 18200),
		act(4, "river", "call", 15700),
	],
	board: { flop: ["Qs", "8d", "3c"], turn: "Th", river: "2s" },
	showdown: [
		{ seat: 1, type: "show", cards: ["Qc", "Qd"] },
		{ seat: 4, type: "show", cards: ["Jh", "Js"] },
	],
	rake: 300,
};

/** A tournament hand with antes from everyone, two all-ins and a side pot. */
const codedTournamentHand: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 9,
	sb: 100,
	bb: 200,
	ante: 25,
	anteType: "each",
	currency: "chips",
	seats: [
		{ seat: 2, name: "short", stack: 1000, cards: ["5c", "5d"] },
		{ seat: 5, name: "Hero", stack: 4000, cards: ["Ac", "Kc"] },
		{ seat: 7, name: "middle", stack: 2525, cards: ["Th", "Td"] },
		{ seat: 8, name: "folder", stack: 9000 },
	],
	buttonSeat: 8,
	heroSeat: 5,
	actions: [
		post(2, "ante", 25),
		post(5, "ante", 25),
		post(7, "ante", 25),
		post(8, "ante", 25),
		post(2, "sb", 100),
		post(5, "bb", 200),
		act(7, "preflop", "raise", 2500),
		act(8, "preflop", "fold"),
		act(2, "preflop", "call", 875),
		act(5, "preflop", "call", 2300),
	],
	board: { flop: ["2c", "7s", "Jd"], turn: "5h", river: "Kd" },
	showdown: [
		// The order PokerStars writes: the side pot's players, then the main pot's.
		{ seat: 7, type: "show", cards: ["Th", "Td"] },
		{ seat: 5, type: "show", cards: ["Ac", "Kc"] },
		{ seat: 2, type: "show", cards: ["5c", "5d"] },
	],
	rake: 0,
	tournament: {
		id: "3456789012",
		name: "$3.00+$0.30 USD",
		buyIn: 330,
		level: 4,
		playersLeft: 0,
		payouts: [],
	},
	tableName: "3456789012 7",
	source: {
		site: "PokerStars",
		originalHandId: "245678901234",
		playedAt: "2026-07-04T23:59:30.000Z",
	},
};
/** The same hand as imported and unedited, so it keeps its hand id. */
const codedTournament: HandRecord = {
	...codedTournamentHand,
	source: {
		...(codedTournamentHand.source as NonNullable<HandRecord["source"]>),
		fingerprint: fingerprint(codedTournamentHand),
	},
};

describe("records built in code", () => {
	it("are valid", () => {
		expect(validate(editorCash)).toEqual([]);
		expect(validate(codedTournament)).toEqual([]);
	});

	it("export with a synthetic numeric id and table name", () => {
		const text = exportPokerStars(editorCash, {
			playedAt: "2026-11-28T12:00:00.000Z",
		});
		expect(text).toMatchSnapshot();
		const [header, table] = text.split("\n");
		expect(header).toMatch(
			/^PokerStars Hand #9\d{11}: {2}Hold'em No Limit \(€1\/€2 EUR\) - 2026\/11\/28 12:00:00 UTC \[2026\/11\/28 07:00:00 ET\]$/,
		);
		expect(table).toBe("Table 'Replayer' 6-max Seat #1 is the button");
		// The same hand always gets the same id.
		expect(
			exportPokerStars(editorCash, { playedAt: "2026-11-28T12:00:00.000Z" }),
		).toBe(text);
		const { source, ...parsed } = parseOne(text);
		expect(parsed).toEqual({ ...editorCash, tableName: "Replayer" });
		expect(source).toMatchObject({ playedAt: "2026-11-28T12:00:00.000Z" });
	});

	it("round-trip through export", () => {
		const text = exportPokerStars(codedTournament);
		expect(text).toMatchSnapshot();
		const parsed = withoutRaw(parseOne(text));
		const { headerTime: _headerTime, ...source } = parsed.source as NonNullable<
			HandRecord["source"]
		>;
		expect({ ...parsed, source }).toEqual(codedTournament);
	});

	it("refuse to export a hand that has not finished", () => {
		expect(() =>
			exportPokerStars({
				...editorCash,
				actions: editorCash.actions.slice(0, 4),
				board: {},
			}),
		).toThrow("has not finished");
	});
});

/** The error list for a text that should give no hand. */
const rejected = (text: string) => {
	const result = parsePokerStars(text);
	expect(result.hands).toEqual([]);
	return result.errors;
};
const lineOf = (text: string, needle: string) =>
	text.split("\n").findIndex((l) => l.startsWith(needle)) + 1;

describe("tournament seats marked sitting out (R1)", () => {
	it("keeps the seat in the 2009 hand, where that player antes and folds", () => {
		const hand = parseOne(
			gameHeaderSidePots.replace("PokerStars Game #", "PokerStars Hand #"),
		);
		expect(validate(hand)).toEqual([]);
		expect(hand.seats.find((s) => s.seat === 6)).toEqual({
			seat: 6,
			name: "HRfix_Ora",
			stack: 18450,
		});
		expect(hand.actions.filter((a) => a.seat === 6)).toEqual([
			{ seat: 6, street: "preflop", type: "post", kind: "ante", amount: 50 },
			{ seat: 6, street: "preflop", type: "fold" },
		]);
	});

	it("keeps the seat in the repo's tournament sample with the mark added", () => {
		const text = sampleMtt.replace(
			"Seat 2: HRdoc_Bram (13090 in chips)",
			"Seat 2: HRdoc_Bram (13090 in chips) is sitting out",
		);
		const hand = parseOne(text);
		expect(hand.seats.map((s) => s.seat)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
		expect(withoutRaw(hand)).toEqual(withoutRaw(parseOne(sampleMtt)));
	});

	it("still leaves a sitting-out seat out of a cash hand", () => {
		expect(parseOne(deadBlind).seats.map((s) => s.name)).not.toContain(
			"HRfix_Zoe",
		);
	});
});

describe("side-pot showdown order (R2)", () => {
	it("writes each pot's collected lines after its players show, top side pot first", () => {
		const text = exportPokerStars(parseOne(gameHeaderSidePots));
		const lines = text.split("\n");
		const from = lines.indexOf("*** SHOW DOWN ***");
		const to = lines.indexOf("*** SUMMARY ***");
		// The fixture's block, without the "has returned" line and the stray
		// trailing space after "side pot-2" and "side pot-1".
		expect(lines.slice(from + 1, to)).toEqual([
			"HRfix_Max: shows [Ks Qd] (two pair, Kings and Sevens)",
			"HRfix_Hero: shows [Ad Ac] (two pair, Aces and Sevens)",
			"HRfix_Hero collected 14130 from side pot-2",
			"HRfix_Pip: shows [Th Tc] (two pair, Tens and Sevens)",
			"HRfix_Hero collected 27480 from side pot-1",
			"HRfix_Jon: shows [7s 4d] (a full house, Sevens full of Fours)",
			"HRfix_Jon collected 25110 from main pot",
		]);
		// Everything after the showdown matches the fixture line for line. The
		// fixture was written for this repo in the layout of a 2009 hand, so this
		// shows only that the importer and exporter agree on that layout; the
		// comparison with real text is the one described in PRs #69 and #76.
		const written = gameHeaderSidePots.split("\n").map((l) => l.trimEnd());
		expect(lines.slice(to)).toEqual(
			written.slice(written.indexOf("*** SUMMARY ***")),
		);
	});
});

describe("tournament winner line (R3)", () => {
	it.each([
		"HRdoc_Eli wins the tournament and receives $60.00 - congratulations!",
		"HRdoc_Eli wins the tournament and received $60.00 - congratulations!",
	])("ignores %s", (line) => {
		parseOne(
			sampleMtt.replace("Hero finished the tournament in 2417th place", line),
		);
	});
});

describe("what the text states is checked against the replay (R4)", () => {
	it("rejects a hand cut right after *** SUMMARY ***", () => {
		const cut = sampleCash.slice(
			0,
			sampleCash.indexOf("*** SUMMARY ***") + "*** SUMMARY ***".length,
		);
		expect(rejected(cut)).toEqual([
			{ line: 40, message: "Missing the Total pot line" },
		]);
	});

	it("rejects a hand missing its last call", () => {
		expect(
			rejected(sampleCash.replace("HRdoc_Nell: calls $1.20\n", "")),
		).toContainEqual({
			line: 39,
			message: "The hand has not finished: seat 2 is still to act",
		});
	});

	it("rejects collected and Total pot amounts the actions don't give", () => {
		const errors = rejected(
			sampleCash
				.replace("collected $6.15", "collected $9.99")
				.replace("Total pot $6.47", "Total pot $10")
				.replace("won ($6.15)", "won ($9.99)"),
		);
		expect(errors).toContainEqual({
			line: 41,
			message: "Total pot $10 does not match the actions, which give $6.47",
		});
		expect(errors).toContainEqual({
			line: 39,
			message:
				"Collected amounts add up to $9.99, but the pot less rake is $6.15",
		});
	});

	it("rejects a summary amount that differs from the collected lines", () => {
		expect(rejected(sampleCash.replace("won ($6.15)", "won ($0.20)"))).toEqual([
			{
				line: 45,
				message:
					"The summary says HRdoc_Lark won $0.20, but the collected lines give $6.15",
			},
		]);
	});

	it("rejects a rake larger than the pot", () => {
		expect(
			rejected(sampleCash.replace("Rake $0.32", "Rake $9")),
		).toContainEqual({
			line: 41,
			message: "Rake $9 is more than the pot, $6.47",
		});
	});

	it("rejects a pot collected by a player who folded", () => {
		const text = gtowCash.replace(
			"HRspike_Hero collected $138.50 from pot",
			"HRspike_Ana collected $138.50 from pot",
		);
		expect(rejected(text)).toContainEqual({
			line: 35,
			message: '"HRspike_Ana" collects a pot but is not in it',
		});
	});

	it("rejects collected lines that pay a hand the cards say lost (#43, R2)", () => {
		// The mucked hand is paid. The hand is raked, so only who is paid is
		// compared, not how much.
		const text = headsUp
			.replace("HRfix_Oli collected $10.50", "HRfix_Hero collected $10.50")
			.replace(
				"showed [As 9c] and won ($10.50) with a pair of Aces",
				"showed [As 9c] and lost with a pair of Aces",
			)
			.replace("mucked [8s 8d]", "mucked [8s 8d] and won ($10.50)");
		expect(rejected(text)).toEqual([
			{
				line: lineOf(text, "HRfix_Hero collected"),
				message:
					"The collected lines pay HRfix_Hero, but the cards give the pot to HRfix_Oli",
			},
		]);
		// The side pot's winner paid the main pot too.
		const both = sidePots
			.replace("HRfix_Bo collected 3610", "HRfix_Cal collected 3610")
			.replace("and won (3610) with three", "and lost with three")
			.replace("and won (2600) with three", "and won (6210) with three");
		expect(rejected(both)).toEqual([
			{
				line: lineOf(both, "HRfix_Cal collected 2600"),
				message:
					"The collected lines pay HRfix_Cal, but the cards give the pot to HRfix_Bo, HRfix_Cal",
			},
		]);
	});

	// Three guards keep the winner check from refusing a correct history
	// (review of #76, N1). Each test below is refused when its guard is taken
	// out of `awardsByCards` or `failWrongWinners` in parse-shared.ts.
	it("takes a shared pot's odd chips as the text gives them", () => {
		// A real GGPoker pot of $0.38 shared three ways paid $0.14, $0.12 and
		// $0.12, where the engine gives $0.13, $0.13 and $0.12. Text written for
		// this test, with no rake. Guard: a sharer's amount may differ from the
		// engine's even share by the pot's odd chips (`range`).
		const text = [
			"PokerStars Hand #999000000190:  Hold'em No Limit ($0.01/$0.02 USD) - 2026/11/22 16:45:09 ET",
			"Table 'Replayer N1' 4-max Seat #1 is the button",
			"Seat 1: HRfix_Dot ($2 in chips) ",
			"Seat 2: HRfix_Sam ($2 in chips) ",
			"Seat 3: HRfix_Bea ($2 in chips) ",
			"Seat 4: HRfix_Ada ($2 in chips) ",
			"HRfix_Sam: posts small blind $0.01",
			"HRfix_Bea: posts big blind $0.02",
			"*** HOLE CARDS ***",
			"HRfix_Ada: raises $0.10 to $0.12",
			"HRfix_Dot: calls $0.12",
			"HRfix_Sam: calls $0.11",
			"HRfix_Bea: folds ",
			"*** FLOP *** [Ts Jd Qc]",
			"HRfix_Sam: checks ",
			"HRfix_Ada: checks ",
			"HRfix_Dot: checks ",
			"*** TURN *** [Ts Jd Qc] [Kh]",
			"HRfix_Sam: checks ",
			"HRfix_Ada: checks ",
			"HRfix_Dot: checks ",
			"*** RIVER *** [Ts Jd Qc Kh] [Ad]",
			"HRfix_Sam: checks ",
			"HRfix_Ada: checks ",
			"HRfix_Dot: checks ",
			"*** SHOW DOWN ***",
			"HRfix_Sam: shows [6s 7s] (a straight, Ten to Ace)",
			"HRfix_Ada: shows [2c 3c] (a straight, Ten to Ace)",
			"HRfix_Dot: shows [4h 5h] (a straight, Ten to Ace)",
			"HRfix_Sam collected $0.14 from pot",
			"HRfix_Ada collected $0.12 from pot",
			"HRfix_Dot collected $0.12 from pot",
			"*** SUMMARY ***",
			"Total pot $0.38 | Rake $0 ",
			"Board [Ts Jd Qc Kh Ad]",
			"Seat 1: HRfix_Dot (button) showed [4h 5h] and won ($0.12) with a straight, Ten to Ace",
			"Seat 2: HRfix_Sam (small blind) showed [6s 7s] and won ($0.14) with a straight, Ten to Ace",
			"Seat 3: HRfix_Bea (big blind) folded before Flop",
			"Seat 4: HRfix_Ada showed [2c 3c] and won ($0.12) with a straight, Ten to Ace",
			"",
		].join("\n");
		expect(parseOne(text).rake).toBe(0);
	});

	it("refuses a shared pot paid by more than its odd chips (#72, N6)", () => {
		// `split_pot.txt` with no rake: $9.25 shared by two equal straights.
		const noRake = (hero: string, lea: string) =>
			splitPot
				.replace("Rake $0.46", "Rake $0")
				.replace("HRfix_Hero collected $4.40", `HRfix_Hero collected $${hero}`)
				.replace("HRfix_Lea collected $4.39", `HRfix_Lea collected $${lea}`)
				.replace("won ($4.40)", `won ($${hero})`)
				.replace("won ($4.39)", `won ($${lea})`);
		expect(parseOne(noRake("4.63", "4.62")).rake).toBe(0);
		expect(parseOne(noRake("4.62", "4.63")).rake).toBe(0);
		const text = noRake("9.24", "0.01");
		const line = lineOf(text, "HRfix_Hero collected");
		expect(rejected(text)).toEqual([
			{
				line,
				message:
					"The collected lines pay HRfix_Hero $9.24, but the cards give $4.62 to $4.63",
			},
			{
				line,
				message:
					"The collected lines pay HRfix_Lea $0.01, but the cards give $4.62 to $4.63",
			},
		]);
		expect(rejected(noRake("4.64", "4.61"))).toHaveLength(2);
	});

	it("doesn't judge a contested pot when a hand in it isn't known", () => {
		// The loser shows and the winner's cards aren't in the text. Guard: a
		// pot two players contest without both hands known isn't judged
		// (`left.every(known)`); else the shown pair beats a hand ranked 0.
		const text = headsUp
			.replace(
				"HRfix_Oli: shows [As 9c] (a pair of Aces)\nHRfix_Hero: mucks hand \n",
				"HRfix_Hero: shows [8s 8d] (a pair of Eights)\n",
			)
			.replace(
				"showed [As 9c] and won ($10.50) with a pair of Aces",
				"collected ($10.50)",
			)
			.replace(
				"mucked [8s 8d]",
				"showed [8s 8d] and lost with a pair of Eights",
			);
		expect(parseOne(text).showdown).toEqual([
			{ seat: 2, type: "show", cards: ["8s", "8d"] },
		]);
	});

	it("lets the last hand win without showing when the other mucks", () => {
		// Guard: a mucked hand ranks below one nobody saw (-1, not 0); else the
		// pot is shared between them.
		const text = headsUp
			.replace("HRfix_Oli: shows [As 9c] (a pair of Aces)\n", "")
			.replace(
				"showed [As 9c] and won ($10.50) with a pair of Aces",
				"collected ($10.50)",
			);
		expect(parseOne(text).showdown).toEqual([{ seat: 2, type: "muck" }]);
	});

	it("lets a mucked hand lose even when its cards would have won", () => {
		// Guard: a mucked hand is not ranked at all (`mucked` in
		// `awardsByCards`); else the mucked set of sevens wins the pot.
		const text = headsUp
			.replace("Dealt to HRfix_Hero [8s 8d]", "Dealt to HRfix_Hero [7s 7h]")
			.replace("mucked [8s 8d]", "mucked [7s 7h]");
		expect(parseOne(text).seats[1].cards).toEqual(["7s", "7h"]);
	});

	it("checks each pot's collected amount when there is no rake", () => {
		const text = gameHeaderSidePots
			.replace(
				"collected 14130 from side pot-2",
				"collected 14100 from side pot-2",
			)
			.replace(
				"collected 27480 from side pot-1",
				"collected 27510 from side pot-1",
			);
		expect(rejected(text)).toContainEqual({
			line: lineOf(text, "HRfix_Hero collected 14100"),
			message: "Collected 14100 from side pot-2, but that pot is 14130",
		});
	});
});

describe("smaller review findings", () => {
	it("ends a hand at the first blank line after its summary (R5)", () => {
		const result = parsePokerStars(`${sampleCash}\n\nThanks!\n`);
		expect(result.hands).toHaveLength(1);
		expect(result.errors).toEqual([
			{ line: 50, message: "Expected a PokerStars hand header" },
		]);
		const two = parsePokerStars(
			`${gtowCash}\nsome note between hands\n\n${gtowMtt}`,
		);
		expect(two.hands).toHaveLength(2);
		expect(two.errors).toEqual([
			{ line: 46, message: "Expected a PokerStars hand header" },
		]);
	});

	it("reports one error for a stretch of text that is not a hand (R6)", () => {
		const junk = Array.from({ length: 100000 }, () => "junk").join("\n");
		expect(parsePokerStars(junk).errors).toEqual([
			{ line: 1, message: "Expected a PokerStars hand header" },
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
		expect(parsePokerStars(text.join("\n"))).toEqual({
			hands: [],
			errors: [
				{ line: 9, message: "More than 6 seat lines for a 6-max table" },
			],
		});
		// A larger table is held to 10 seat lines; validate refuses it anyway.
		const big = [header, table.replace("6-max", "99999-max"), ...seats];
		expect(parsePokerStars(big.join("\n")).errors).toEqual([
			{ line: 13, message: "More than 10 seat lines for a 99999-max table" },
		]);
		// A 2005 table line gives no size; the hand is stored as 9 seats, and
		// the error doesn't name a size the text didn't give (review of #76, N9).
		const sizeless = [header, table.replace(" 6-max", ""), ...seats];
		expect(sizeless[1]).not.toMatch(/-max/);
		expect(parsePokerStars(sizeless.join("\n")).errors).toEqual([
			{
				line: 12,
				message: "More than 9 seat lines; a hand record holds 9 seats",
			},
		]);
	});

	it("caps the errors from one hand instead of throwing (R6)", () => {
		const lines = sampleCash.trimEnd().split("\n");
		const junk = Array.from({ length: 130000 }, () => "HRdoc_Lark: dances");
		const text = [...lines.slice(0, 20), ...junk, ...lines.slice(20)];
		const result = parsePokerStars(text.join("\n"));
		expect(result.hands).toEqual([]);
		expect(result.errors).toHaveLength(101);
		expect(result.errors.at(-1)?.message).toBe(
			"Too many errors: only the first 100 are listed",
		);
	});

	// Each line is read at 25 and at 100 KB in the same run (see
	// `test/linear.ts`), so a slow runner slows both (#57).
	const lines = (n: number) => [
		[
			"a cash header",
			`PokerStars Hand #1:  Hold'em No Limit ($0.01/$0.02 USD) - ${" ".repeat(n)}x`,
		],
		[
			"a cash header with no currency code (#89)",
			`PokerStars Game #1:  Hold'em No Limit ($0.10/$0.25) - ${" ".repeat(n)}x`,
		],
		[
			"the stakes of a cash header with no currency code (#89)",
			`PokerStars Game #1:  Hold'em No Limit ($${"1".repeat(n)}/$0.25) - x`,
		],
		[
			"a tournament header",
			`PokerStars Hand #1: Tournament #2, ${" ".repeat(n)}x`,
		],
		[
			"a finished-the-tournament line",
			sampleMtt.replace("2417th", `${"1".repeat(n)}x`),
		],
	];
	it.each(lines(100000).map(([label], i) => [label, i] as const))(
		"reads a 100 KB line in %s in linear time (R6)",
		(label, i) => {
			const texts = [lines(25000)[i][1], lines(100000)[i][1]] as const;
			expect(superlinear(label, texts, parsePokerStars)).toBe(undefined);
		},
	);

	it("refuses a cash currency it can't write instead of writing chips (R7)", () => {
		const hand = parseOne(sampleCash.replace("USD)", "CAD)"));
		expect(hand.currency).toBe("CAD");
		expect(() => exportPokerStars(hand)).toThrow(
			"does not support the currency CAD",
		);
	});

	it("refuses a show with no cards (R8)", () => {
		const hand = parseOne(gtowCash);
		const broken: HandRecord = {
			...hand,
			seats: hand.seats.map(({ cards: _, ...s }) => s),
			showdown: hand.showdown?.map(({ cards: _, ...e }) => e),
		};
		expect(validate(broken)).toEqual([]);
		expect(() => exportPokerStars(broken)).toThrow("shows but has no cards");
	});

	it("keeps a buy-in with no currency code (R10)", () => {
		const hand = parseOne(gameHeaderSidePots);
		expect(hand.tournament?.name).toBe("$0.25+$0.00");
		expect(exportPokerStars(hand).split("\n")[0]).toBe(
			"PokerStars Hand #999000000201: Tournament #999000201, $0.25+$0.00 Hold'em No Limit - Level XIII (200/400) - 2009/09/14 21:07:52 ET",
		);
		const plain = {
			...hand,
			tournament: {
				...(hand.tournament as Tournament),
				name: "1000+100",
				buyIn: 0,
			},
		};
		expect(parseOne(exportPokerStars(plain)).tournament?.name).toBe("1000+100");
	});

	it("reads older and variant headers, or gives one error (R11)", () => {
		// The 2009 fixture starts with "PokerStars Game #", as 2009 hands do.
		expect(parseOne(gameHeaderSidePots).source?.originalHandId).toBe(
			"999000000201",
		);
		// Stakes with no currency code are read from their sign since #89.
		expect(
			parseOne(sampleCash.replace("($0.02/$0.05 USD)", "($0.02/$0.05)"))
				.currency,
		).toBe("USD");
		expect(
			rejected(sampleCash.replace("Hold'em No Limit", "Omaha Pot Limit")),
		).toHaveLength(1);
		parseOne(gtowMtt.replace("8-max Seat", "8-max (Play Money) Seat"));
	});

	it("keeps the repeated hour when the clocks go back (R15)", () => {
		const text = formatTime("2026-11-01T06:30:00.000Z");
		expect(text).toBe("2026/11/01 06:30:00 UTC [2026/11/01 01:30:00 ET]");
		expect(parseTime(text)).toBe("2026-11-01T06:30:00.000Z");
	});

	it("gives a clear error for an invalid playedAt (R15)", () => {
		expect(() => exportPokerStars(editorCash, { playedAt: "garbage" })).toThrow(
			'Invalid playedAt "garbage"',
		);
	});

	it("never reports a line past the end of the text (R15)", () => {
		const header = sampleCash.split("\n")[0];
		expect(parsePokerStars(header).errors).toEqual([
			{ line: 1, message: "Expected the table line" },
		]);
		const twoLines = sampleCash.split("\n").slice(0, 2).join("\n");
		expect(parsePokerStars(twoLines).errors.every((e) => e.line <= 2)).toBe(
			true,
		);
	});

	it("refuses what PokerStars can't write (R14)", () => {
		expect(() => exportPokerStars({ ...editorCash, sb: -1 })).toThrow(
			"Invalid hand",
		);
		expect(() =>
			exportPokerStars({
				...editorCash,
				secondBoard: { river: "9c" },
			} as HandRecord),
		).toThrow();
		expect(() =>
			exportPokerStars({
				...codedTournament,
				board: { flop: ["2c", "7s", "Jd"] },
			}),
		).toThrow("has not finished");
	});

	it.each([
		[["Ah", "Kd", "9c", "7s", "4h", "3d", "2c"], "high card Ace"],
		[["Ah", "Kh", "9h", "7h", "4h", "3d", "2c"], "a flush, Ace high"],
		[
			["Ah", "Ad", "Ac", "7s", "7h", "3d", "2c"],
			"a full house, Aces full of Sevens",
		],
		[["Ah", "Ad", "Ac", "As", "7h", "3d", "2c"], "four of a kind, Aces"],
		[["Ah", "2d", "3c", "4s", "5h", "9d", "Tc"], "a straight, Ace to Five"],
		[
			["9h", "Th", "Jh", "Qh", "Kh", "3d", "2c"],
			"a straight flush, Nine to King",
		],
		[["Th", "Jh", "Qh", "Kh", "Ah", "3d", "2c"], "a Royal Flush"],
	])("describes %j as %s (R14)", (cards, words) => {
		expect(describeHand(evaluate(cards as Card[]).value)).toBe(words);
	});

	// #97, item 3: what a shown hand adds against the best one shown before
	// it, on the board Ts 9d 5c 3h 2s (a flush board for the flush cases).
	const on = (board: string) => (hole: string) =>
		evaluate([...hole.split(" "), ...board.split(" ")] as Card[]).value;
	const plain = on("Ts 9d 5c 3h 2s");
	it.each([
		[
			"a pair, a better kicker",
			plain("Tc Ac"),
			plain("Td Kc"),
			" - Ace kicker",
		],
		["a pair, the second kicker", plain("Tc Ac"), plain("Td Ah"), ""],
		[
			"high card, the kickers up to the first that differs",
			plain("Ac Kc"),
			plain("Ad Qc"),
			" - King kicker",
		],
		[
			"high card, the same top two",
			plain("Ac Kc"),
			on("Ts 9d 4c 3h 2s")("Ad Kd"),
			" - King+Ten+Nine+Five kicker",
		],
		[
			"a pair, a worse kicker",
			plain("Td Kc"),
			plain("Tc Ac"),
			" - lower kicker",
		],
		["two pair, the same hand", plain("Tc 9c"), plain("Td 9h"), ""],
		["other words", plain("Tc 9c"), plain("Tc Ac"), ""],
		["other words, worse", plain("Ac Kc"), plain("Tc 2c"), ""],
	] as const)("%s", (_, value, best, words) => {
		expect(describeKicker(value, best)).toBe(words);
	});
	it("names a flush's first card that differs, and a worse flush's lower cards", () => {
		// Four hearts on the board, the ace among them: every heart makes a
		// flush, Ace high.
		const hearts = on("Ah 9h 5h 3c 2h");
		expect(describeKicker(hearts("Kh Qc"), hearts("Qh Jc"))).toBe(
			" - King higher",
		);
		expect(describeKicker(hearts("Qh Jc"), hearts("Kh Qc"))).toBe(
			" - lower cards",
		);
		// The same flush to the fourth card: the fifth is named.
		expect(describeKicker(on("Ah 9h 5h 3c 4h")("Kh 2c"), hearts("Kh 4c"))).toBe(
			" - Four higher",
		);
		// A King-high flush after the Ace-high one has other words.
		expect(describeKicker(on("Kh 9h 5h 3c 2h")("Qh Jc"), hearts("Kh Qc"))).toBe(
			"",
		);
	});
});

describe("a sitting-out tournament player all in on a forced post who folds (#37)", () => {
	// Hands written for this repo in the layout of real ones; see
	// fixtures/README.md.
	it.each([
		{
			name: "ante_allin_sitting_out_folds.txt, all in on the ante",
			text: anteAllInFolds,
			folder: 5,
			pots: [
				{ amount: 135, eligible: [1, 6] },
				{ amount: 2580, eligible: [1, 6] },
			],
		},
		{
			name: "bb_allin_after_ante_folds.txt, all in on the big blind after the ante",
			text: bbAllInAfterAnteFolds,
			folder: 6,
			pots: [
				{ amount: 1325, eligible: [1, 2, 3, 5] },
				{ amount: 1200, eligible: [1, 2, 3, 5] },
				{ amount: 870, eligible: [1, 2, 3] },
			],
		},
		{
			name: "short_bb_allin_raise_over_call.txt, all in on the big blind",
			text: shortBbRaiseOverCall,
			folder: 1,
			pots: [
				{ amount: 175, eligible: [4, 7] },
				{ amount: 4710, eligible: [4, 7] },
			],
		},
		{
			// Everyone folds, so the text has one pot, not a main and side pot.
			name: "sb_allin_sitting_out_all_fold.txt, all in on the small blind, everyone folds",
			text: sbAllInAllFold,
			folder: 7,
			pots: [{ amount: 75, eligible: [5] }],
		},
	])(
		"imports $name and replays to the stated pots",
		({ text, folder, pots }) => {
			const hand = parseOne(text);
			expect(validate(hand)).toEqual([]);
			const states = replay(hand);
			const final = states.at(-1);
			expect(final?.pots).toEqual(pots);
			expect(final?.players.find((p) => p.seat === folder)?.folded).toBe(true);

			// The fold moves no chips and no turn: only the folder's claim goes.
			const i = hand.actions.findIndex(
				(a) => a.seat === folder && a.type === "fold",
			);
			const [before, after] = [states[i], states[i + 1]];
			expect(after.toAct).toBe(before.toAct);
			expect(after.pending).toEqual(before.pending);
			expect(after.players.map((p) => p.stack)).toEqual(
				before.players.map((p) => p.stack),
			);
			expect(after.pots.map((p) => p.amount)).toEqual(
				before.pots.map((p) => p.amount),
			);
			for (const p of after.pots) expect(p.eligible).not.toContain(folder);

			// The export writes the fold back, and "1FPP" with it (#36, R10).
			expect(withoutRaw(parseOne(exportPokerStars(hand)))).toEqual(
				withoutRaw(hand),
			);
		},
	);
});

/** `text` with each [from, to] pair replaced once, failing if one is missing. */
const edit = (text: string, ...pairs: [string, string][]) =>
	pairs.reduce((t, [from, to]) => {
		expect(t).toContain(from);
		return t.replace(from, to);
	}, text);

/** A tournament hand from seats and actions, for the export checks below. */
const tournamentHand = (
	sb: number,
	bb: number,
	seats: HandRecord["seats"],
	actions: Action[],
	showdown: HandRecord["showdown"],
): HandRecord => ({
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 6,
	sb,
	bb,
	ante: 0,
	anteType: "none",
	currency: "chips",
	seats,
	buttonSeat: seats[0].seat,
	actions,
	board: { flop: ["2c", "7s", "Jd"], turn: "5h", river: "Kd" },
	showdown,
	rake: 0,
	tournament: {
		id: "1234567890",
		name: "$1.00+$0.10 USD",
		buyIn: 110,
		level: 9,
		playersLeft: 0,
		payouts: [],
	},
});

describe("follow-ups from real hands (#36)", () => {
	// The real hands behind these are in FPDB's regression files, cited by
	// hand number in the review of #30 (R6 to R18) and in #36. Their text is
	// not copied here: each test rebuilds what the real hand shows from the
	// repo's own files or a record built in code.

	it("writes whole-dollar stakes without cents, and other stakes with them (R9)", () => {
		// Real headers: "(€1/€2 EUR)" in hand 90721705235, "($1/$2 USD)" in
		// 184487904738; and the GTO Wizard file's "($0.50/$1.00 USD)".
		const text = exportPokerStars(
			{ ...editorCash, currency: "USD" },
			{ playedAt: "2026-11-28T12:00:00.000Z" },
		);
		expect(text.split("\n")[0]).toContain("Hold'em No Limit ($1/$2 USD)");
		const hand = parseOne(text);
		expect([hand.sb, hand.bb]).toEqual([100, 200]);
		expect(formatStakes(1000, 2000, "GBP")).toBe("£10/£20");
		expect(formatStakes(100, 250, "USD")).toBe("$1.00/$2.50");
		expect(formatStakes(50, 100, "USD")).toBe("$0.50/$1.00");
	});

	it("splits the rake across pots as real PokerStars hands do (R13)", () => {
		// Pots before rake, the hand's rake, and each pot's rake as the real
		// summary gives it (the pot less its "Main pot"/"Side pot" figure), for
		// the 10 raked side-pot hands from 2010 to 2026 that #36 found.
		const real: [string, number[], number, number[]][] = [
			["85998509763", [562, 786, 636], 89, [25, 36, 28]],
			["259930674102", [638, 442], 65, [38, 27]],
			["204330103254", [447, 516], 48, [22, 26]],
			["204207708283", [1013, 75, 70], 58, [51, 3, 4]],
			["205377947794", [2960, 66], 150, [148, 2]],
			["204447288239", [2668, 404], 150, [133, 17]],
			["205010165461", [269, 194], 23, [13, 10]],
		];
		for (const [, pots, rake, rakes] of real)
			expect(potRakes(pots, rake)).toEqual(rakes);
		// The three it misses were capped: the rake is less than the table's
		// percentage of the pot, so the estimate of the percentage is low.
		// 41511921426 (the review's R13 hand) has 15 and 15.
		expect(potRakes([315, 358], 30)).toEqual([14, 16]);
		expect(potRakes([3180, 798], 150)).toEqual([127, 23]); // real 143, 7
		expect(potRakes([838, 444], 70)).toEqual([46, 24]); // real 50, 20
		// Every split adds up to the rake, and no pot gives more than it holds.
		// 54 over 2001 is 2.7%, so 2.5%: 50 from the main pot leaves 4 for a
		// side pot of 1, so the main pot gives the other 3.
		expect(potRakes([2000, 1], 54)).toEqual([53, 1]);
		expect(potRakes([100, 100], 0)).toEqual([0, 0]);
		// A capped rake under a quarter of a percent of the pot still comes
		// from the main pot first (review of #69, R1): a $3 rake on $2,050.
		expect(potRakes([200000, 5000], 300)).toEqual([300, 0]);
		expect(potRakes([300000, 100000], 500)).toEqual([500, 0]);
		// The same two rules over many made-up pots and rakes (a fixed
		// sequence, so a failure repeats).
		let n = 12345;
		const next = (below: number) => {
			n = (n * 1103515245 + 12345) % 2147483648;
			return n % below;
		};
		for (let i = 0; i < 500; i++) {
			const pots = Array.from({ length: 1 + next(4) }, () => 1 + next(5000));
			const total = pots.reduce((sum, p) => sum + p, 0);
			const rake = next(Math.min(total, 400) + 1);
			const rakes = potRakes(pots, rake);
			expect(rakes.reduce((sum, r) => sum + r, 0)).toBe(rake);
			rakes.forEach((r, k) => {
				expect(r).toBeGreaterThanOrEqual(0);
				expect(r).toBeLessThanOrEqual(pots[k]);
			});
		}
	});

	it("writes each pot after its own rake, in the collected lines and the summary (R13)", () => {
		// The tournament hand from code as a raked cash hand: a main pot of
		// $30.25 and a side pot of $30.50.
		const {
			tournament: _t,
			source: _s,
			tableName: _n,
			...rest
		} = codedTournamentHand;
		const cash: HandRecord = { ...rest, currency: "USD", rake: 300 };
		expect(
			replay(cash)
				.at(-1)
				?.pots.map((p) => p.amount),
		).toEqual([3025, 3050]);
		const text = exportPokerStars(cash, {
			playedAt: "2026-11-28T12:00:00.000Z",
		});
		// $3 over $60.75 is 4.94%, so 5%: $1.51 from the main pot, and the
		// rest, $1.49, from the side pot.
		expect(text).toContain("Hero collected $29.01 from side pot");
		expect(text).toContain("short collected $28.74 from main pot");
		expect(text).toContain(
			"Total pot $60.75 Main pot $28.74. Side pot $29.01. | Rake $3 ",
		);
		expect(parseOne(text).rake).toBe(300);
	});

	it("writes a play-money or rupee buy-in as it is, and reads it back (R10)", () => {
		// Real names in 33 hands: "1FPP" (31), "250 SC", "₹136.50+₹13.50 INR".
		for (const name of ["1FPP", "250 SC", "₹136.50+₹13.50 INR"]) {
			expect(namesBuyIn(name)).toBe(true);
			const hand = {
				...codedTournament,
				tournament: { ...(codedTournament.tournament as Tournament), name },
			};
			const text = exportPokerStars(hand);
			expect(text.split("\n")[0]).toContain(`, ${name} Hold'em No Limit`);
			expect(parseOne(text).tournament?.name).toBe(name);
		}
		// Another site's name still gives way to the buy-in.
		expect(namesBuyIn("Bounty Hunters $5.50")).toBe(false);
	});

	it("checks the pot lines of a hand where a player cashed out (R17)", () => {
		// Hand 257180854570 has a cash-out line and ordinary pot lines.
		const cashedOut = edit(gtowCash, [
			"HRspike_Ben: shows",
			"HRspike_Ben cashed out the hand for $60 | Cash Out Fee $1.20\nHRspike_Ben: shows",
		]);
		expect(parseOne(cashedOut).rake).toBe(200);
		const wrong = edit(cashedOut, [
			"HRspike_Hero collected $138.50",
			"HRspike_Hero collected $99",
		]);
		expect(rejected(wrong).map((e) => e.message)).toContain(
			"Collected amounts add up to $99, but the pot less rake is $138.50",
		);
	});

	it.each([
		// A real hand at level 600/1200, "posts big blind 1028 and is
		// all-in", then "raises 1372 to 2400".
		{ sb: 600, bb: 1200, short: 1028, to: 2400, line: "raises 1372 to 2400" },
		// A real hand at level 300/600, "posts big blind 480 and is all-in",
		// then "raises 380 to 860 and is all-in".
		{
			sb: 300,
			bb: 600,
			short: 480,
			to: 860,
			line: "raises 380 to 860 and is all-in",
		},
	])(
		"counts a raise from a short all-in big blind's post, as in $line (R18)",
		({ sb, bb, short, to, line }) => {
			const hand = tournamentHand(
				sb,
				bb,
				[
					{ seat: 1, name: "Raiser", stack: 860, cards: ["Ac", "Ad"] },
					{ seat: 2, name: "Small", stack: 10000 },
					{ seat: 3, name: "Short", stack: short, cards: ["9c", "9d"] },
				],
				[
					{ seat: 2, street: "preflop", type: "post", kind: "sb", amount: sb },
					{
						seat: 3,
						street: "preflop",
						type: "post",
						kind: "bb",
						amount: short,
					},
					act(1, "preflop", "raise", to),
					act(2, "preflop", "fold"),
				],
				[
					{ seat: 3, type: "show", cards: ["9c", "9d"] },
					{ seat: 1, type: "show", cards: ["Ac", "Ad"] },
				],
			);
			hand.seats[0].stack = Math.max(to, 860) + (to === 860 ? 0 : 5000);
			expect(validate(hand)).toEqual([]);
			const text = exportPokerStars(hand, {
				playedAt: "2026-11-28T12:00:00.000Z",
			});
			expect(text).toContain(`Raiser: ${line}\n`);
			expect(withoutRaw(parseOne(text)).actions).toEqual(hand.actions);
		},
	);

	it("counts a raise from the bet, not from an all-in call for less (#72, R4)", () => {
		// Bet 100, an all-in call of 40, a raise to 300: "raises 200 to 300".
		// Counted from the short call it would be "raises 260 to 300".
		const hand = tournamentHand(
			10,
			20,
			[
				{ seat: 1, name: "Raiser", stack: 2000, cards: ["Ac", "Ad"] },
				{ seat: 2, name: "Bettor", stack: 2000, cards: ["Kc", "Kh"] },
				{ seat: 3, name: "Short", stack: 60, cards: ["9c", "9d"] },
			],
			[
				{ seat: 2, street: "preflop", type: "post", kind: "sb", amount: 10 },
				{ seat: 3, street: "preflop", type: "post", kind: "bb", amount: 20 },
				act(1, "preflop", "call", 20),
				act(2, "preflop", "call", 10),
				act(3, "preflop", "check"),
				act(2, "flop", "bet", 100),
				act(3, "flop", "call", 40),
				act(1, "flop", "raise", 300),
				act(2, "flop", "call", 200),
				act(2, "turn", "check"),
				act(1, "turn", "check"),
				act(2, "river", "check"),
				act(1, "river", "check"),
			],
			[
				{ seat: 3, type: "show", cards: ["9c", "9d"] },
				{ seat: 1, type: "show", cards: ["Ac", "Ad"] },
				{ seat: 2, type: "show", cards: ["Kc", "Kh"] },
			],
		);
		expect(validate(hand)).toEqual([]);
		const text = exportPokerStars(hand, {
			playedAt: "2026-11-28T12:00:00.000Z",
		});
		expect(text).toContain("Short: calls 40 and is all-in\n");
		expect(text).toContain("Raiser: raises 200 to 300\n");
		expect(withoutRaw(parseOne(text)).actions).toEqual(hand.actions);
	});

	it("counts a raise after a short big blind from a call of the full blind (R18)", () => {
		// short_bb_allin_raise_over_call.txt: level 25/50, "posts big blind 35
		// and is all-in", two calls of 50, then "raises 100 to 150" (counted
		// from the short post it would be "raises 115 to 150").
		const hand = parseOne(shortBbRaiseOverCall);
		const text = exportPokerStars(hand);
		expect(text).toContain("HRfix_Hero: raises 100 to 150\n");
		expect(shortBbRaiseOverCall).toContain("HRfix_Hero: raises 100 to 150\n");
	});

	it("reads lines without a quadratic search (R6)", () => {
		// Each phrase repeated on a 400 KB line that ends in a lone carriage
		// return took 2.8 to 7.5 s before (review of #30, R6). Each is read at
		// 100 and at 400 KB in the same run (see `test/linear.ts`).
		const slow: string[] = [];
		for (const phrase of [
			" cashed out the hand for x",
			" re-buys and receives x",
			" wins the tournament and receives x",
			" finished the tournament and received x",
			" wins x for eliminating x",
			" wins the x bounty for eliminating x",
		]) {
			const text = (n: number) => {
				const line = `${phrase.repeat(Math.ceil(n / phrase.length))}\ry`;
				return edit(gtowCash, [
					"HRspike_Eli: folds",
					`HRspike_Eli:${line}\nHRspike_Eli: folds`,
				]);
			};
			const texts = [text(100_000), text(400_000)] as const;
			const found = superlinear(phrase, texts, parsePokerStars);
			if (found) slow.push(found);
		}
		expect(slow).toEqual([]);
	}, 60_000);

	it("reads the 2007 time, a match round, a Zoom tournament and a 2005 table line (R11)", () => {
		// The 2007 form is in 341 real hands, as in hand 12637565869.
		const old = parseOne(
			edit(gtowMtt, [
				"2026/11/27 19:42:07 UTC [2026/11/27 14:42:07 ET]",
				"2007/10/15 - 05:34:03 (ET)",
			]),
		);
		expect(old.source?.playedAt).toBe("2007-10-15T09:34:03.000Z");
		expect(exportPokerStars(old).split("\n")[0]).toMatch(
			/ - 2007\/10\/15 - 05:34:03 \(ET\)$/,
		);
		expect(parseTime("2007/1/5 - 5:34:03 (ET)")).toBe(
			"2007-01-05T10:34:03.000Z",
		);
		// "Match Round I, Level I (10/20)", as in hand 2667630751.
		const match = parseOne(
			edit(gtowMtt, ["- Level XII", "- Match Round II, Level XII"]),
		);
		expect(match.tournament?.level).toBe(12);
		// "PokerStars Hand #…: Zoom Tournament #…", as in hand 118997670409.
		parseOne(edit(gtowMtt, [": Tournament #", ": Zoom Tournament #"]));
		// A 2005 table line with no "N-max", as in hand 3352709873.
		const table = parseOne(edit(gtowMtt, [" 8-max Seat", " Seat"]));
		expect(table.tableSize).toBe(9);
	});

	it('reads a fold that shows one card, as in "folds [Ks]", as a plain fold (R11)', () => {
		// Hand 68217212777. The record has no place for one card.
		const hand = parseOne(
			edit(gtowCash, ["HRspike_Eli: folds ", "HRspike_Eli: folds [7h]"]),
		);
		expect(hand.actions).toContainEqual({
			seat: 6,
			street: "preflop",
			type: "fold",
		});
		expect(hand.seats.find((s) => s.seat === 6)?.cards).toBeUndefined();
		expect(hand.showdown?.some((e) => e.seat === 6)).toBeFalsy();
	});

	it('keeps both cards of a fold that shows them, as in "folds [Th 3d]", and writes them back (#72, R2)', () => {
		// Half the real lines that show cards on a fold show both. The summary
		// still says only "folded before Flop".
		const text = edit(gtowCash, [
			"HRspike_Eli: folds \n",
			"HRspike_Eli: folds [7h 2c]\n",
		]);
		const hand = parseOne(text);
		expect(hand.actions).toContainEqual({
			seat: 6,
			street: "preflop",
			type: "fold",
		});
		expect(hand.seats.find((s) => s.seat === 6)?.cards).toEqual(["7h", "2c"]);
		expect(hand.showdown).toContainEqual({
			seat: 6,
			type: "show",
			cards: ["7h", "2c"],
		});
		const written = exportPokerStars(withoutRaw(hand));
		expect(written).toBe(text);
		expect(written).not.toContain("HRspike_Eli: shows");
		expect(fingerprint(parseOne(written))).toBe(fingerprint(hand));
	});

	it("keeps the dealt order of a hero who folds and shows the cards in another order (#72, R2)", () => {
		const text = edit(cash9maxHeroFolds, [
			"HRfix_Hero: folds\n",
			"HRfix_Hero: folds [Qd Ah]\n",
		]);
		const hand = parseOne(text);
		expect(hand.seats.find((s) => s.name === "HRfix_Hero")?.cards).toEqual([
			"Ah",
			"Qd",
		]);
		expect(exportPokerStars(withoutRaw(hand))).toContain(
			"HRfix_Hero: folds [Ah Qd]\n",
		);
		// The showdown entry has the dealt order too (#89, from the review of
		// #87, R5), so the fingerprint survives an export and import.
		expect(hand.showdown).toContainEqual({
			seat: hand.heroSeat,
			type: "show",
			cards: ["Ah", "Qd"],
		});
		expect(fingerprint(parseOne(exportPokerStars(withoutRaw(hand))))).toBe(
			fingerprint(hand),
		);
	});

	it("gives one error for a hand run twice (R11)", () => {
		// Hand 90721705235 gave 7 errors.
		const text = edit(
			gtowMtt,
			[
				"*** RIVER *** [Kd 8h 3s 6c] [2d]",
				"*** FIRST RIVER *** [Kd 8h 3s 6c] [2d]\n*** SECOND RIVER *** [Kd 8h 3s 6c] [9c]",
			],
			["*** SHOW DOWN ***", "*** FIRST SHOW DOWN ***"],
			[
				"Board [Kd 8h 3s 6c 2d]",
				"FIRST Board [Kd 8h 3s 6c 2d]\nSECOND Board [Kd 8h 3s 6c 9c]",
			],
		);
		expect(rejected(text)).toEqual([
			{
				line: lineOf(text, "*** FIRST RIVER"),
				message: "Run it twice is not supported",
			},
		]);
	});

	it.each([
		["*** FLOP *** [Kd 8h 3s]", "*** FIRST FLOP *** [Kd 8h 3s]"],
		["*** TURN *** [Kd 8h 3s] [6c]", "*** FIRST TURN *** [Kd 8h 3s] [6c]"],
	])("gives one error for a hand run twice from %s (#72, R4)", (from, to) => {
		const text = edit(gtowMtt, [from, to]);
		expect(rejected(text)).toEqual([
			{ line: lineOf(text, to), message: "Run it twice is not supported" },
		]);
	});

	it("reads past a line that says what a player received for a place (#72, R4)", () => {
		const line =
			"HRspike_Hal finished the tournament in 3rd place and received $12.50.";
		const text = edit(gtowMtt, [
			"Hero collected 46200 from pot\n",
			`Hero collected 46200 from pot\n${line}\n`,
		]);
		expect(withoutRaw(parseOne(text))).toEqual(withoutRaw(parseOne(gtowMtt)));
	});

	it("reads the same hole cards listed in two orders, and writes one order", () => {
		// #36's second comment: GGPoker hands written as PokerStars text listed
		// a player's cards in two orders, and the importer refused them.
		const text = edit(
			gtowCash,
			["HRspike_Hero: shows [As Kh]", "HRspike_Hero: shows [Kh As]"],
			["showed [As Kh]", "showed [Kh As]"],
		);
		const hand = parseOne(text);
		expect(hand.seats.find((s) => s.seat === 2)?.cards).toEqual(["As", "Kh"]);
		expect(rejected(edit(text, ["shows [Kh As]", "shows [Kh Ac]"]))).toEqual([
			expect.objectContaining({ message: "Conflicting hole cards" }),
		]);
		// A record whose seat and show list the cards in two orders.
		const record = withoutRaw(parseOne(gtowCash));
		const shown: HandRecord = {
			...record,
			showdown: record.showdown?.map((e) =>
				e.seat === 2 ? { ...e, cards: ["Kh", "As"] } : e,
			),
		};
		const out = exportPokerStars(shown);
		expect(out).not.toContain("Kh As");
		expect(parseOne(out).seats[1].cards).toEqual(["As", "Kh"]);
	});
});

describe("what the tests left unpinned (#36, R14)", () => {
	it("refuses a hand run twice and a straddle with their own message", () => {
		const mtt = withoutRaw(parseOne(gtowMtt));
		const twice: HandRecord = {
			...mtt,
			secondBoard: { flop: ["Kd", "8h", "3s"], turn: "6c", river: "9c" },
		};
		expect(validate(twice)).toEqual([]);
		expect(() => exportPokerStars(twice)).toThrow(
			"PokerStars export does not support run it twice",
		);
		const straddled: HandRecord = {
			...editorCash,
			straddle: 400,
			actions: [
				post(3, "sb", 100),
				post(4, "bb", 200),
				{
					seat: 1,
					street: "preflop",
					type: "post",
					kind: "straddle",
					amount: 400,
				},
				act(3, "preflop", "fold"),
				act(4, "preflop", "fold"),
			],
			board: {},
			showdown: undefined,
			rake: 0,
		};
		expect(validate(straddled)).toEqual([]);
		expect(() => exportPokerStars(straddled)).toThrow(
			"PokerStars export does not support straddles",
		);
	});

	it("rejects a hand whose board stops before the river", () => {
		const text = edit(
			gtowMtt,
			["*** TURN *** [Kd 8h 3s] [6c]\n", ""],
			["*** RIVER *** [Kd 8h 3s 6c] [2d]\n", ""],
			["Board [Kd 8h 3s 6c 2d]", "Board [Kd 8h 3s]"],
		);
		expect(rejected(text)).toEqual([
			{
				line: lineOf(text, "*** SUMMARY ***"),
				message: "The hand has not finished: the board is incomplete",
			},
		]);
	});

	it("reads a second small blind as dead and a second big blind as extra", () => {
		const posted = (line: string, pot: string, won: string) =>
			parseOne(
				edit(
					gtowCash,
					[
						"HRspike_Dee: posts big blind $1\n",
						`HRspike_Dee: posts big blind $1\n${line}\n`,
					],
					["Total pot $140.50", `Total pot ${pot}`],
					["HRspike_Hero collected $138.50", `HRspike_Hero collected ${won}`],
					["won ($138.50)", `won (${won})`],
				),
			).actions[2];
		expect(
			posted("HRspike_Eli: posts small blind $0.50", "$141", "$139"),
		).toEqual({
			seat: 6,
			street: "preflop",
			type: "post",
			kind: "dead",
			amount: 50,
		});
		expect(
			posted("HRspike_Eli: posts big blind $1", "$141.50", "$139.50"),
		).toEqual({
			seat: 6,
			street: "preflop",
			type: "post",
			kind: "extraBb",
			amount: 100,
		});
	});

	it("refuses a forced post after the deal", () => {
		const text = edit(gtowCash, [
			"Dealt to HRspike_Hero [As Kh]\n",
			"Dealt to HRspike_Hero [As Kh]\nHRspike_Eli: posts big blind $1\n",
		]);
		expect(rejected(text)).toContainEqual({
			line: lineOf(text, "HRspike_Eli: posts big blind"),
			message: "Forced post after the deal",
		});
	});

	it("keeps the nominal ante when a short big blind pays less of it", () => {
		// A big blind ante where the big blind's stack covers the blind and
		// only part of the ante.
		const mtt = withoutRaw(parseOne(gtowMtt));
		const shortAnte: HandRecord = {
			...mtt,
			seats: mtt.seats.map((s) => (s.seat === 7 ? { ...s, stack: 1500 } : s)),
			actions: mtt.actions.map((a, i) =>
				i === 0 && a.type === "post" ? { ...a, amount: 300 } : a,
			),
		};
		const states = replay(shortAnte);
		expect(states.at(-1)?.toAct).toBeNull();
		expect(validate(shortAnte)).toEqual([]);
		const text = exportPokerStars(shortAnte);
		expect(text).toContain("HRspike_Kit: posts the ante 300\n");
		expect(text).toContain("HRspike_Kit: posts big blind 1200 and is all-in");
		expect(parseOne(text).ante).toBe(1200);
	});

	it("reads hole cards from a summary's mucked line", () => {
		const hand = parseOne(
			edit(
				gtowCash,
				[
					"HRspike_Ben: shows [Qs Qc] (a pair of Queens)",
					"HRspike_Ben: mucks hand ",
				],
				["showed [Qs Qc] and lost with a pair of Queens", "mucked [Qs Qc]"],
			),
		);
		expect(hand.seats.find((s) => s.seat === 3)?.cards).toEqual(["Qs", "Qc"]);
		expect(hand.showdown).toContainEqual({ seat: 3, type: "muck" });
	});

	it("matches a player's longest name first", () => {
		const hand = parseOne(
			gtowCash.replaceAll("HRspike_Ana", "HRspike_Ben: Jr"),
		);
		expect(hand.seats[0].name).toBe("HRspike_Ben: Jr");
		expect(hand.actions).toContainEqual({
			seat: 1,
			street: "preflop",
			type: "fold",
		});
	});

	it("gives the odd chip of a split pot to the first winner clockwise from the button", () => {
		const hand: HandRecord = {
			...editorCash,
			sb: 1,
			bb: 2,
			currency: "USD",
			seats: [
				{ seat: 1, name: "Button", stack: 200, cards: ["2c", "3d"] },
				{ seat: 2, name: "Small", stack: 200 },
				{ seat: 3, name: "Big", stack: 200, cards: ["4c", "5d"] },
			],
			buttonSeat: 1,
			heroSeat: undefined,
			actions: [
				{ seat: 2, street: "preflop", type: "post", kind: "sb", amount: 1 },
				{ seat: 3, street: "preflop", type: "post", kind: "bb", amount: 2 },
				act(1, "preflop", "call", 2),
				act(2, "preflop", "fold"),
				act(3, "preflop", "check"),
				act(3, "flop", "check"),
				act(1, "flop", "check"),
				act(3, "turn", "check"),
				act(1, "turn", "check"),
				act(3, "river", "check"),
				act(1, "river", "check"),
			],
			board: { flop: ["Ah", "Kh", "Qh"], turn: "Jh", river: "Th" },
			showdown: [
				{ seat: 3, type: "show", cards: ["4c", "5d"] },
				{ seat: 1, type: "show", cards: ["2c", "3d"] },
			],
			rake: 0,
		};
		expect(validate(hand)).toEqual([]);
		const text = exportPokerStars(hand, {
			playedAt: "2026-11-28T12:00:00.000Z",
		});
		// Seat 3 is the first winner after the button, seat 1, so it gets 3 of 5.
		expect(text).toContain(
			"Big collected $0.03 from pot\nButton collected $0.02 from pot\n",
		);
	});
});

describe("cash headers with no currency code (#89)", () => {
	// Real PokerStars hands from 2008 are headed as this fixture is, with the
	// time in this form or as "2008/09/03 21:14:06 ET"; real euro hands from
	// 2025 and 2026 have "(€0.02/€0.05)" and a CET time with ET in brackets.
	// All were refused before #89.
	it("reads the currency from the stakes' sign", () => {
		const hand = parseOne(cash2008);
		expect(hand).toMatchObject({
			currency: "USD",
			sb: 10,
			bb: 25,
			rake: 95,
			tableSize: 9,
			buttonSeat: 8,
			heroSeat: 2,
		});
		expect(hand.source).toMatchObject({
			originalHandId: "999000000801",
			playedAt: "2008-09-04T01:14:06.000Z",
		});
		expect(hand.seats.find((s) => s.seat === 2)?.stack).toBe(1840);
		// The other form of the time, and one space after the hand number.
		const other = parseOne(
			edit(
				cash2008,
				["#999000000801:  Hold'em", "#999000000801: Hold'em"],
				["2008/09/03 - 21:14:06 (ET)", "2008/09/03 21:14:06 ET"],
			),
		);
		expect(other.source?.playedAt).toBe("2008-09-04T01:14:06.000Z");
		expect(parseOne(cash2008.replaceAll("$", "€")).currency).toBe("EUR");
		expect(parseOne(cash2008.replaceAll("$", "£")).currency).toBe("GBP");
	});

	it("refuses stakes whose signs differ, or with a sign on one only", () => {
		for (const stakes of ["($0.10/€0.25)", "($0.10/0.25)", "(0.10/$0.25)"])
			expect(rejected(edit(cash2008, ["($0.10/$0.25)", stakes]))).toEqual([
				{
					line: 1,
					message: "Unsupported header: cash stakes with no currency code",
				},
			]);
		// No sign and no code is play money, as before, and chips have no cents.
		expect(rejected(cash2008.replaceAll("$", ""))[0].message).toBe(
			"Unrecognised blinds",
		);
	});

	it("writes the header with the currency code, and the rest as the history has it", () => {
		const hand = parseOne(cash2008);
		const text = exportPokerStars(hand);
		const [header, ...rest] = text.split("\n");
		expect(header).toBe(
			"PokerStars Hand #999000000801:  Hold'em No Limit ($0.10/$0.25 USD) - 2008/09/03 - 21:14:06 (ET)",
		);
		// The record has no place for the join line.
		expect(rest.join("\n")).toBe(
			cash2008
				.split("\n")
				.slice(1)
				.join("\n")
				.replace("HRfix_Uma joins the table at seat #4 \n", ""),
		);
		expect(fingerprint(parseOne(text))).toBe(fingerprint(hand));
	});
});

describe("a hand that ends without a showdown (#89)", () => {
	// `short_bb_allin_raise_over_call.txt` with the flop's all-in not called,
	// so the hero wins with no showdown and then shows or mucks. Three lines
	// no test pinned (review of #90).
	const base = parseOne(shortBbRaiseOverCall);
	const won = (showdown: HandRecord["showdown"]): HandRecord => ({
		...base,
		source: undefined,
		actions: base.actions.map((a) =>
			a.seat === 4 && a.street === "flop" && a.type === "call"
				? { seat: 4, street: "flop", type: "fold" }
				: a,
		),
		board: { flop: base.board.flop },
		showdown,
	});
	const tail = (record: HandRecord) => {
		const lines = exportPokerStars(record, {
			playedAt: "2012-05-08T21:36:41.000Z",
		}).split("\n");
		const from = lines.indexOf("HRfix_Nia: folds");
		return lines.slice(from + 1, lines.indexOf("*** SUMMARY ***"));
	};

	it("writes the winner's shown hand in words from the board so far", () => {
		const record = won([{ seat: 7, type: "show" }]);
		expect(validate(record)).toEqual([]);
		expect(tail(record)).toEqual([
			"Uncalled bet (1975) returned to HRfix_Hero",
			"HRfix_Hero collected 935 from pot",
			"HRfix_Hero: shows [Ac Qh] (a pair of Aces)",
		]);
	});

	it("writes a winner who mucks as mucking", () => {
		const record = won([{ seat: 7, type: "muck" }]);
		expect(tail(record).at(-1)).toBe("HRfix_Hero: mucks hand");
		const text = exportPokerStars(record, {
			playedAt: "2012-05-08T21:36:41.000Z",
		});
		expect(parseOne(text).showdown).toEqual([{ seat: 7, type: "muck" }]);
	});

	it("has one pot, so there is no order of collected lines to keep", () => {
		// The hand above had a main and a side pot at its showdown. With one
		// player left every pot has the same players, and the rules join them
		// (rules.ts, where a pot with the same players as the last is added to
		// it), so a hand that ends with no showdown has one collected line.
		expect(replay(base).at(-1)?.pots).toHaveLength(2);
		const record = won([{ seat: 7, type: "show" }]);
		expect(replay(record).at(-1)?.pots).toEqual([
			{ amount: 935, eligible: [7] },
		]);
	});
});

describe("pots paid in 5-cent chips, in PokerStars cash hands of 2008 (#97)", () => {
	// Written for this test, with the header and table of
	// `cash_2008_no_currency_code.txt`:
	// a pot checked down after the flop, which HRfix_Oda and HRfix_Rex share
	// with the same straight. Real 2008 hands paid such a pot in 5-cent chips,
	// the odd chip to the first sharer after the button (#97, items 1 and 2).
	const limped = (call: string, rake: string, oda: string, rex: string) => {
		const each = Number(call.slice(1));
		const more = `$${(each - 0.25).toFixed(2)}`;
		const opens =
			each === 0.25
				? "HRfix_Oda: calls $0.25"
				: `HRfix_Oda: raises ${more} to ${call}`;
		const hero =
			each === 0.25 ? "HRfix_Hero: checks" : `HRfix_Hero: calls ${more}`;
		return `PokerStars Game #999000000805:  Hold'em No Limit ($0.10/$0.25) - 2008/09/03 - 21:20:41 (ET)
Table 'Replayer VIII' 9-max Seat #8 is the button
Seat 1: HRfix_Ivo ($24.90 in chips)
Seat 2: HRfix_Hero ($27.90 in chips)
Seat 3: HRfix_Jun ($25 in chips)
Seat 5: HRfix_Oda ($12.50 in chips)
Seat 6: HRfix_Pia ($31.20 in chips)
Seat 8: HRfix_Rex ($25 in chips)
HRfix_Ivo: posts small blind $0.10
HRfix_Hero: posts big blind $0.25
*** HOLE CARDS ***
Dealt to HRfix_Hero [3c 3d]
HRfix_Jun: folds
${opens}
HRfix_Pia: folds
HRfix_Rex: calls ${call}
HRfix_Ivo: folds
${hero}
*** FLOP *** [Kh Qs Jd]
HRfix_Hero: checks
HRfix_Oda: checks
HRfix_Rex: checks
*** TURN *** [Kh Qs Jd] [4c]
HRfix_Hero: checks
HRfix_Oda: checks
HRfix_Rex: checks
*** RIVER *** [Kh Qs Jd 4c] [2h]
HRfix_Hero: checks
HRfix_Oda: checks
HRfix_Rex: checks
*** SHOW DOWN ***
HRfix_Hero: shows [3c 3d] (a pair of Threes)
HRfix_Oda: shows [Ac Tc] (a straight, Ten to Ace)
HRfix_Rex: shows [Ad Td] (a straight, Ten to Ace)
HRfix_Oda collected ${oda} from pot
HRfix_Rex collected ${rex} from pot
*** SUMMARY ***
Total pot $${(0.1 + 3 * each).toFixed(2)} | Rake ${rake}
Board [Kh Qs Jd 4c 2h]
Seat 1: HRfix_Ivo (small blind) folded before Flop
Seat 2: HRfix_Hero (big blind) showed [3c 3d] and lost with a pair of Threes
Seat 3: HRfix_Jun folded before Flop (didn't bet)
Seat 5: HRfix_Oda showed [Ac Tc] and won (${oda}) with a straight, Ten to Ace
Seat 6: HRfix_Pia folded before Flop (didn't bet)
Seat 8: HRfix_Rex (button) showed [Ad Td] and won (${rex}) with a straight, Ten to Ace
`;
	};
	// $0.85 with no rake, as the 28 real hands of item 2.
	const unraked = limped("$0.25", "$0", "$0.45", "$0.40");
	// $3.10 less $0.15 of rake, as the 247 real hands of item 1.
	const raked = limped("$1", "$0.15", "$1.50", "$1.45");
	const paid = (record: HandRecord) => {
		const final = replay(record).at(-1);
		if (!final) throw new Error("no states");
		const ranks = rankShowdown(record, final.pots);
		if (!ranks) throw new Error("no ranks");
		return payout(record, final, ranks).awards;
	};

	it("reads a pot shared in 5-cent chips with no rake, which the winner check refused", () => {
		const record = parseOne(unraked);
		expect(validate(record)).toEqual([]);
		expect(tableChip(record)).toBe(5);
		expect(paid(record)).toMatchObject({ 5: 45, 8: 40 });
		// Each sharer is held to $0.40 to $0.45: more is refused.
		expect(
			rejected(
				edit(
					unraked,
					["$0.45", "$0.50"],
					["$0.40", "$0.35"],
					["won ($0.45)", "won ($0.50)"],
					["won ($0.40)", "won ($0.35)"],
				),
			),
		).toEqual([
			expect.objectContaining({
				message:
					"The collected lines pay HRfix_Oda $0.50, but the cards give $0.40 to $0.45",
			}),
			expect.objectContaining({
				message:
					"The collected lines pay HRfix_Rex $0.35, but the cards give $0.40 to $0.45",
			}),
		]);
		// A hand of 2009 is held to the cent, as every hand was before.
		expect(
			rejected(
				edit(unraked, [
					"2008/09/03 - 21:20:41 (ET)",
					"2009/11/20 - 21:20:41 (ET)",
				]),
			),
		).toEqual([
			expect.objectContaining({
				message:
					"The collected lines pay HRfix_Oda $0.45, but the cards give $0.42 to $0.43",
			}),
			expect.objectContaining({
				message:
					"The collected lines pay HRfix_Rex $0.40, but the cards give $0.42 to $0.43",
			}),
		]);
	});

	it("replays and exports a raked pot shared in 5-cent chips as the text pays it", () => {
		const record = parseOne(raked);
		expect(record.rake).toBe(15);
		expect(paid(record)).toMatchObject({ 5: 150, 8: 145 });
		const text = exportPokerStars(record);
		expect(text).toContain(
			"HRfix_Oda collected $1.50 from pot\nHRfix_Rex collected $1.45 from pot",
		);
		expect(fingerprint(parseOne(text))).toBe(fingerprint(record));
		// The same hand with a stack off the 5-cent steps is paid to the cent.
		const cents = parseOne(
			edit(raked, [
				"HRfix_Pia ($31.20 in chips)",
				"HRfix_Pia ($31.21 in chips)",
			]),
		);
		expect(tableChip(cents)).toBe(1);
		expect(paid(cents)).toMatchObject({ 5: 148, 8: 147 });
	});

	it("pays three sharers of $0.85 as $0.30, $0.30 and $0.25", () => {
		const three = edit(
			unraked,
			["Dealt to HRfix_Hero [3c 3d]", "Dealt to HRfix_Hero [Ah Th]"],
			[
				"HRfix_Hero: shows [3c 3d] (a pair of Threes)",
				"HRfix_Hero: shows [Ah Th] (a straight, Ten to Ace)",
			],
			[
				"HRfix_Oda collected $0.45 from pot\nHRfix_Rex collected $0.40 from pot",
				"HRfix_Hero collected $0.30 from pot\nHRfix_Oda collected $0.30 from pot\nHRfix_Rex collected $0.25 from pot",
			],
			[
				"showed [3c 3d] and lost with a pair of Threes",
				"showed [Ah Th] and won ($0.30) with a straight, Ten to Ace",
			],
			["won ($0.45)", "won ($0.30)"],
			["won ($0.40)", "won ($0.25)"],
		);
		expect(paid(parseOne(three))).toMatchObject({ 2: 30, 5: 30, 8: 25 });
	});

	it("writes such a pot to the cent as GGPoker text, which GGPoker's importer reads back (review of #127, R1)", () => {
		for (const [text, oda, rex] of [
			[unraked, "$0.43", "$0.42"],
			[raked, "$1.48", "$1.47"],
		]) {
			const record = parseOne(text);
			const gg = exportGGPoker(record);
			expect(gg).toContain(
				`HRfix_Oda collected ${oda} from pot\nHRfix_Rex collected ${rex} from pot`,
			);
			const back = parseGGPoker(gg);
			expect(back.errors).toEqual([]);
			expect(back.hands).toHaveLength(1);
			// The PokerStars text still pays the 5-cent chips.
			expect(exportPokerStars(record)).toContain(
				`HRfix_Oda collected ${text === raked ? "$1.50" : "$0.45"} from pot`,
			);
			// The export says so.
			expect(
				exportCaveats(record, "ggpoker").find((c) => c.kind === "crossSite")
					?.detail,
			).toContain(
				"the collected lines pay the pots by GGPoker's rule, which pays some players other amounts than PokerStars' does",
			);
		}
		// Dated 2009, the same hand pays to the cent by both rules.
		const hand = parseOne(unraked);
		const source = hand.source;
		if (!source) throw new Error("no source");
		const later = {
			...hand,
			source: { ...source, playedAt: "2009-11-21T02:20:41.000Z" },
		};
		expect(tableChip(later)).toBe(1);
		expect(
			exportCaveats(later, "ggpoker").find((c) => c.kind === "crossSite")
				?.detail,
		).not.toContain("collected lines");
	});
});
