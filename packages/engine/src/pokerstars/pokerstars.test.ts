import { describe, expect, it } from "vitest";

const env = (globalThis as { process?: { env: Record<string, string> } })
	.process?.env;

import gtowCash from "../../../../docs/research/gtow/pokerstars_cash_6max_3bet.txt?raw";
import gtowMtt from "../../../../docs/research/gtow/pokerstars_mtt_8max_bbante_allin.txt?raw";
import sampleCash from "../../../../docs/research/samples/pokerstars_cash.txt?raw";
import sampleMtt from "../../../../docs/research/samples/pokerstars_mtt.txt?raw";
import { evaluate } from "../evaluator";
import { type Action, type Card, fingerprint, type HandRecord } from "../hand";

type Tournament = NonNullable<HandRecord["tournament"]>;

import { replay, validate } from "../rules";
import deadBlind from "./fixtures/dead_blind_sitting_out.txt?raw";
import endsPreflop from "./fixtures/ends_preflop.txt?raw";
import headsUp from "./fixtures/heads_up.txt?raw";
import real2009 from "./fixtures/real_2009_mtt_three_allins.txt?raw";
import realAllInAnteFolds from "./fixtures/real_2010_mtt_allin_ante_folds.txt?raw";
import realAllInBbFolds from "./fixtures/real_2010_mtt_allin_bb_folds.txt?raw";
import realAllInSbFoldsHoldem from "./fixtures/real_2010_stt_allin_sb_folds_holdem.txt?raw";
import realAllInBbFolds2012 from "./fixtures/real_2012_stt_allin_bb_folds.txt?raw";
import realCash9max from "./fixtures/real_2016_cash_9max.txt?raw";
import realHeadsUp from "./fixtures/real_2016_cash_heads_up.txt?raw";
import sidePots from "./fixtures/side_pots_3way_allin.txt?raw";
import splitPot from "./fixtures/split_pot.txt?raw";
import uncalledBet from "./fixtures/uncalled_bet.txt?raw";
import { describeHand, formatTime, parseTime } from "./format";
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
	"real_2009_mtt_three_allins.txt": real2009,
	"real_2016_cash_heads_up.txt": realHeadsUp,
	"real_2016_cash_9max.txt": realCash9max,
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

	it("reads the real cash sample", () => {
		const hand = parseOne(sampleCash);
		expect(hand).toMatchObject({
			tableSize: 6,
			sb: 1,
			bb: 2,
			currency: "USD",
			buttonSeat: 3,
			heroSeat: 2,
			rake: 1,
			anteType: "none",
			board: { flop: ["4c", "6h", "2h"], turn: "Js", river: "4d" },
			source: {
				site: "PokerStars",
				originalHandId: "171563428861",
				playedAt: "2017-06-09T20:26:48.000Z",
			},
		});
		// The player sitting out is not dealt in, and the mucked hand is the hero's.
		expect(hand.seats.map((s) => s.seat)).toEqual([1, 2, 3, 4, 6]);
		expect(hand.showdown).toEqual([
			{ seat: 6, type: "show", cards: ["8s", "9h"] },
			{ seat: 1, type: "show", cards: ["7d", "7h"] },
			{ seat: 2, type: "muck" },
		]);
		expect(hand.seats[1].cards).toEqual(["Qh", "As"]);
	});

	it("reads tournament headers, antes and all-ins", () => {
		const hand = parseOne(sampleMtt);
		expect(hand).toMatchObject({
			currency: "chips",
			sb: 300,
			bb: 600,
			ante: 90,
			anteType: "each",
			tournament: {
				id: "1618015625",
				name: "$2.00+$2.00+$0.40 USD",
				buyIn: 440,
				level: 18,
			},
			source: { playedAt: "2016-07-29T20:25:05.000Z" },
		});
		expect(hand.actions).toContainEqual({
			seat: 6,
			street: "preflop",
			type: "raise",
			amount: 8150,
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
			"156605842579",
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
		["the real heads-up cash hand", realHeadsUp],
	])("reproduces %s byte for byte", (_, text) => {
		expect(exportPokerStars(withoutRaw(parseOne(text)))).toBe(text);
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
			/^PokerStars Hand #9\d{11}: {2}Hold'em No Limit \(€1\.00\/€2\.00 EUR\) - 2026\/11\/28 12:00:00 UTC \[2026\/11\/28 07:00:00 ET\]$/,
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
	it("keeps the seat in the real 2009 hand, where that player antes and folds", () => {
		const hand = parseOne(
			real2009.replace("PokerStars Game #", "PokerStars Hand #"),
		);
		expect(validate(hand)).toEqual([]);
		expect(hand.seats.find((s) => s.seat === 2)).toEqual({
			seat: 2,
			name: "618shooter",
			stack: 25711,
		});
		expect(hand.actions.filter((a) => a.seat === 2)).toEqual([
			{ seat: 2, street: "preflop", type: "post", kind: "ante", amount: 60 },
			{ seat: 2, street: "preflop", type: "fold" },
		]);
	});

	it("keeps the seat in the repo's tournament sample with the mark added", () => {
		const text = sampleMtt.replace(
			"Seat 2: Gr0z3LB (27895 in chips)",
			"Seat 2: Gr0z3LB (27895 in chips) is sitting out",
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
		const text = exportPokerStars(parseOne(real2009));
		const lines = text.split("\n");
		const from = lines.indexOf("*** SHOW DOWN ***");
		const to = lines.indexOf("*** SUMMARY ***");
		// The real hand's block, without the "has returned" line and the stray
		// trailing space after "side pot-2" and "side pot-1".
		expect(lines.slice(from + 1, to)).toEqual([
			"Phontaz: shows [9s 9h] (two pair, Nines and Deuces)",
			"ElT007: shows [Qd Qc] (two pair, Queens and Deuces)",
			"ElT007 collected 11018 from side pot-2",
			"Orlando I: shows [5d 5h] (two pair, Fives and Deuces)",
			"ElT007 collected 29073 from side pot-1",
			"kovilen007: shows [Kh As] (a pair of Deuces)",
			"ElT007 collected 34212 from main pot",
		]);
		// Everything after the showdown matches the real hand line for line.
		const real = real2009.split("\n").map((l) => l.trimEnd());
		expect(lines.slice(to)).toEqual(
			real.slice(real.indexOf("*** SUMMARY ***")),
		);
	});
});

describe("tournament winner line (R3)", () => {
	it.each([
		"nossoff wins the tournament and receives $60.00 - congratulations!",
		"nossoff wins the tournament and received $60.00 - congratulations!",
	])("ignores %s", (line) => {
		parseOne(
			sampleMtt.replace("Hero finished the tournament in 5028th place", line),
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
			{ line: 39, message: "Missing the Total pot line" },
		]);
	});

	it("rejects a hand missing its last call", () => {
		expect(
			rejected(sampleCash.replace("yakka34: calls $0.02\n", "")),
		).toContainEqual({
			line: 38,
			message: "The hand has not finished: seat 2 is still to act",
		});
	});

	it("rejects collected and Total pot amounts the actions don't give", () => {
		const errors = rejected(
			sampleCash
				.replace("collected $0.27", "collected $9.99")
				.replace("Total pot $0.28", "Total pot $5")
				.replace("won ($0.27)", "won ($9.99)"),
		);
		expect(errors).toContainEqual({
			line: 40,
			message: "Total pot $5 does not match the actions, which give $0.28",
		});
		expect(errors).toContainEqual({
			line: 38,
			message:
				"Collected amounts add up to $9.99, but the pot less rake is $0.27",
		});
	});

	it("rejects a summary amount that differs from the collected lines", () => {
		expect(rejected(sampleCash.replace("won ($0.27)", "won ($0.20)"))).toEqual([
			{
				line: 42,
				message:
					"The summary says zelittle won $0.20, but the collected lines give $0.27",
			},
		]);
	});

	it("rejects a rake larger than the pot", () => {
		expect(
			rejected(sampleCash.replace("Rake $0.01", "Rake $5")),
		).toContainEqual({
			line: 40,
			message: "Rake $5 is more than the pot, $0.28",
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

	it("checks each pot's collected amount when there is no rake", () => {
		const text = real2009
			.replace(
				"collected 11018 from side pot-2",
				"collected 11000 from side pot-2",
			)
			.replace(
				"collected 29073 from side pot-1",
				"collected 29091 from side pot-1",
			);
		expect(rejected(text)).toContainEqual({
			line: lineOf(text, "ElT007 collected 11000"),
			message: "Collected 11000 from side pot-2, but that pot is 11018",
		});
	});
});

describe("smaller review findings", () => {
	it("ends a hand at the first blank line after its summary (R5)", () => {
		const result = parsePokerStars(`${sampleCash}\n\nThanks!\n`);
		expect(result.hands).toHaveLength(1);
		expect(result.errors).toEqual([
			{ line: 49, message: "Expected a PokerStars hand header" },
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

	it("caps the errors from one hand instead of throwing (R6)", () => {
		const lines = sampleCash.trimEnd().split("\n");
		const junk = Array.from({ length: 130000 }, () => "Rihan2: dances");
		const text = [...lines.slice(0, 20), ...junk, ...lines.slice(20)];
		const result = parsePokerStars(text.join("\n"));
		expect(result.hands).toEqual([]);
		expect(result.errors).toHaveLength(101);
		expect(result.errors.at(-1)?.message).toBe(
			"Too many errors: only the first 100 are listed",
		);
	});

	it.runIf(!!env?.HAND_REPLAYER_BENCHMARKS).each([
		[
			"a cash header",
			`PokerStars Hand #1:  Hold'em No Limit ($0.01/$0.02 USD) - ${" ".repeat(100000)}x`,
		],
		[
			"a tournament header",
			`PokerStars Hand #1: Tournament #2, ${" ".repeat(100000)}x`,
		],
		[
			"a finished-the-tournament line",
			sampleMtt.replace("5028th", `${"1".repeat(100000)}x`),
		],
	])("reads a 100 KB line in %s quickly (R6)", (_, text) => {
		const start = performance.now();
		parsePokerStars(text);
		expect(performance.now() - start).toBeLessThan(500);
	});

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
		const hand = parseOne(real2009);
		expect(hand.tournament?.name).toBe("$0.25+$0.00");
		expect(exportPokerStars(hand).split("\n")[0]).toBe(
			"PokerStars Hand #27738502010: Tournament #160417133, $0.25+$0.00 Hold'em No Limit - Level XV (250/500) - 2009/05/02 13:32:38 ET",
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
		// The real 2009 hand starts with "PokerStars Game #".
		expect(parseOne(real2009).source?.originalHandId).toBe("27738502010");
		expect(
			rejected(sampleCash.replace("($0.01/$0.02 USD)", "($0.01/$0.02)")),
		).toEqual([
			{
				line: 1,
				message: "Unsupported header: cash stakes with no currency code",
			},
		]);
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
});

describe("a sitting-out tournament player all in on a forced post who folds (#37)", () => {
	// Real hands from FPDB's PokerStars regression files; see fixtures/README.md.
	it.each([
		{
			name: "47656382023, all in on the ante",
			text: realAllInAnteFolds,
			folder: 3,
			pots: [
				{ amount: 90, eligible: [4, 9] },
				{ amount: 905, eligible: [4, 9] },
			],
		},
		{
			name: "16652117062, all in on the big blind after the ante",
			text: realAllInBbFolds,
			folder: 3,
			pots: [
				{ amount: 1040, eligible: [2, 4, 5, 6] },
				{ amount: 920, eligible: [2, 4, 5, 6] },
				{ amount: 510, eligible: [4, 5, 6] },
			],
		},
		{
			name: "75726253875, all in on the big blind",
			text: realAllInBbFolds2012,
			folder: 6,
			pots: [
				{ amount: 100, eligible: [3, 7] },
				{ amount: 2590, eligible: [3, 7] },
			],
		},
		{
			// A real Badugi hand rewritten as Hold'em; see fixtures/README.md.
			// Everyone folds, so PokerStars writes one pot, not a main and side pot.
			name: "52589452703, all in on the small blind, everyone folds",
			text: realAllInSbFoldsHoldem,
			folder: 2,
			pots: [{ amount: 125, eligible: [1] }],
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

			// The export writes the fold back. "1FPP" comes back as "Freeroll", the
			// open buy-in finding R10 on #30, so the name is left out here.
			// The name is part of the fingerprint, so that is left out too.
			const named = (h: HandRecord) => {
				const { fingerprint: _f, ...source } = withoutRaw(h).source ?? {};
				return {
					...withoutRaw(h),
					source,
					tournament: h.tournament && { ...h.tournament, name: "" },
				};
			};
			expect(named(parseOne(exportPokerStars(hand)))).toEqual(named(hand));
		},
	);
});
