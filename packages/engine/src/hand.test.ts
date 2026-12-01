import { describe, expect, it } from "vitest";
import ggGtowMtt from "../../../docs/research/gtow/ggpoker_mtt_8max.txt?raw";
import psGtowCash from "../../../docs/research/gtow/pokerstars_cash_6max_3bet.txt?raw";
import psGtowMtt from "../../../docs/research/gtow/pokerstars_mtt_8max_bbante_allin.txt?raw";
import ggSampleCash from "../../../docs/research/samples/ggpoker_cash.txt?raw";
import psSampleCash from "../../../docs/research/samples/pokerstars_cash.txt?raw";
import { superlinear } from "../test/linear";
import pins from "./fingerprint.pins.json";
import { exportGGPoker, parseGGPoker } from "./ggpoker";
import ggMttNoParts from "./ggpoker/fixtures/mtt_2020_total_pot_no_parts.txt?raw";
import ggRunItTwice from "./ggpoker/fixtures/run_it_twice.txt?raw";
import ggSidePotRake from "./ggpoker/fixtures/side_pot_rake.txt?raw";
import {
	type Card,
	contentKey,
	fingerprint,
	type HandRecord,
	hash64,
	migrate,
	type Seat,
	validateSchema,
} from "./hand";
import { exportPokerStars, parsePokerStars } from "./pokerstars";
import psHeroFolds from "./pokerstars/fixtures/cash_9max_hero_folds_turn.txt?raw";
import psDeadBlind from "./pokerstars/fixtures/dead_blind_sitting_out.txt?raw";
import psEndsPreflop from "./pokerstars/fixtures/ends_preflop.txt?raw";
import psSidePots from "./pokerstars/fixtures/side_pots_3way_allin.txt?raw";
import { validate } from "./rules";

const one = (result: { hands: HandRecord[]; errors: unknown[] }) => {
	expect(result.errors).toEqual([]);
	expect(result.hands).toHaveLength(1);
	return result.hands[0];
};
const stars = (text: string) => one(parsePokerStars(text));
const gg = (text: string) => one(parseGGPoker(text));
type Source = NonNullable<HandRecord["source"]>;
const sourceOf = (h: HandRecord) => h.source as Source;
const withoutRaw = (h: HandRecord): HandRecord => {
	const { rawText: _rawText, ...source } = sourceOf(h);
	return { ...h, source };
};

/** A record as version 1 stored it: the table name and header time only in the raw text. */
function asVersion1(h: HandRecord): unknown {
	const {
		version: _v,
		schemaVersion: _s,
		tableName: _tableName,
		deductions: _deductions,
		...rest
	} = h;
	const {
		headerTime: _headerTime,
		fingerprint: _fingerprint,
		...source
	} = sourceOf(h);
	return JSON.parse(
		JSON.stringify({ version: 1, schemaVersion: 1, ...rest, source }),
	);
}

const all: [string, HandRecord][] = [
	["the PokerStars GTO Wizard cash file", stars(psGtowCash)],
	["the PokerStars GTO Wizard tournament file", stars(psGtowMtt)],
	["the PokerStars cash sample", stars(psSampleCash)],
	["side_pots_3way_allin.txt", stars(psSidePots)],
	["the GGPoker GTO Wizard tournament file", gg(ggGtowMtt)],
	["the GGPoker cash sample", gg(ggSampleCash)],
	["run_it_twice.txt", gg(ggRunItTwice)],
	["side_pot_rake.txt", gg(ggSidePotRake)],
	["mtt_2020_total_pot_no_parts.txt", gg(ggMttNoParts)],
];

describe("migrate", () => {
	it.each(all)(
		"brings a version 1 record of %s to version 2 as the importer makes it",
		(_, hand) => {
			const migrated = migrate(asVersion1(hand));
			expect(migrated).toEqual(hand);
			// Migrating again changes nothing.
			expect(migrate(JSON.parse(JSON.stringify(migrated)))).toEqual(hand);
		},
	);

	it("keeps a migrated hand's id and exports it byte for byte", () => {
		const migrated = withoutRaw(migrate(asVersion1(stars(psGtowCash))));
		expect(exportPokerStars(migrated)).toBe(psGtowCash);
		const ggMigrated = withoutRaw(migrate(asVersion1(gg(ggGtowMtt))));
		expect(exportGGPoker(ggMigrated)).toBe(ggGtowMtt);
	});

	it("migrates a version 1 record built in code, with no source", () => {
		const { source: _source, ...hand } = stars(psGtowCash);
		const v1 = asVersion1({ ...hand, source: sourceOf(stars(psGtowCash)) });
		const { source: _s, ...noSource } = v1 as Record<string, unknown>;
		const { tableName: _t, ...expected } = hand;
		expect(migrate(noSource)).toEqual(expected);
	});

	it("passes a version 2 record through and rejects other versions", () => {
		const hand = stars(psGtowCash);
		expect(migrate(JSON.parse(JSON.stringify(hand)))).toEqual(hand);
		expect(() => migrate({ ...hand, version: 3, schemaVersion: 3 })).toThrow(
			"Expected version 2",
		);
		// The two version fields must agree (R10).
		expect(() => migrate({ ...hand, version: 1, schemaVersion: 2 })).toThrow(
			"Expected version 2",
		);
		expect(() => migrate({ ...hand, version: 2, schemaVersion: 1 })).toThrow(
			"Expected schema version 2",
		);
	});

	it("rejects an invalid version 1 record", () => {
		const v1 = asVersion1(stars(psGtowCash)) as Record<string, unknown>;
		expect(() => migrate({ ...v1, sb: -1 })).toThrow("sb");
	});
});

// `migrate()` reads a version 1 text with a linear scan, where version 1's
// code used a regex and `split`. These are the edge cases where a slip in the
// scan would differ (review of #45, R15); the expected values are what that
// code gave.
describe("what migrate reads from a version 1 text", () => {
	const v1Of = (h: HandRecord, rawText: string) => {
		const v1 = asVersion1(h) as Record<string, unknown>;
		return { ...v1, source: { ...(v1.source as object), rawText } };
	};
	const read = (h: HandRecord, rawText: string) => {
		const migrated = migrate(v1Of(h, rawText));
		return {
			headerTime: migrated.source?.headerTime,
			tableName: migrated.tableName,
			deductions: migrated.deductions,
		};
	};
	const header = "PokerStars Hand #1: Hold'em No Limit ($0.50/$1.00 USD)";
	const table = "Table 'Replayer II' 6-max Seat #3 is the button";
	it.each<[string, string, string | undefined]>([
		["a time", `${header} - 2026/11/27 14:05:12 ET`, "2026/11/27 14:05:12 ET"],
		[
			"white space at the end",
			`${header} - 2026/11/27 ET \t `,
			"2026/11/27 ET",
		],
		["one space after the slash", `${header} - 2026/ `, "2026/ "],
		["one character after the slash", `${header} - 2026/1`, "2026/1"],
		["nothing after the slash", `${header} - 2026/`, undefined],
		["a U+2028 after the slash", `${header} - 2026/\u2028x`, undefined],
		[
			"a U+2028 at the end, after the slash",
			`${header} - 2026/\u2028`,
			undefined,
		],
		["a U+2029 and spaces at the end", `${header} - 2026/1\u2029 `, "2026/1"],
		["a lone CR after the slash", `${header} - 2026/\rx`, undefined],
		["a time cut by a lone CR", `${header} - 2026/x\ry`, undefined],
		["a time after a lone CR", `${header} - 2026/x\r - 2027/y`, "2027/y"],
		["a time after a U+2029", `x - 2026/1\u2029 - 2027/2 `, "2027/2"],
		["two times", `${header} - 2026/1 - 2027/2`, "2026/1 - 2027/2"],
		["no year", `${header} - 26/11/27`, undefined],
	])("reads the header time with %s", (_, first, headerTime) => {
		const hand = stars(psGtowCash);
		expect(read(hand, `${first}\n${table}\n`).headerTime).toBe(headerTime);
		expect(read(hand, `${first}\r\n${table}\r\n`).headerTime).toBe(headerTime);
	});

	it.each<[string, string, string | undefined]>([
		["a table line", `${table}\n`, "Replayer II"],
		["a CRLF table line", `${table}\r\nSeat 1`, "Replayer II"],
		["a last line", table, "Replayer II"],
		["a table line ending at its size", "Table 'x' 6-max \r\n", "x"],
		["a CR in the name", "Table 'x\ry' 6-max \n", undefined],
		["no size", "Table 'x' Seat #3\n", undefined],
	])("reads the table name from %s", (_, rest, tableName) => {
		const hand = stars(psGtowCash);
		expect(read(hand, `${header} - 2026/1\r\n${rest}`).tableName).toBe(
			tableName,
		);
	});

	const rake = (rake: number, jackpot: number) => [
		{ kind: "rake", amount: rake },
		{ kind: "jackpot", amount: jackpot },
	];
	it.each<[string, string, unknown]>([
		[
			"a line",
			"H\nT\nTotal pot $1 | Rake $0.49 | Jackpot $0.05\n",
			rake(49, 5),
		],
		[
			"a CRLF line",
			"H\r\nT\r\nTotal pot $1 | Rake $0.5 | Jackpot $0\r\n",
			rake(50, 0),
		],
		["the first line", "Total pot $1 | Rake $0.5 | Jackpot $0\nT", rake(50, 0)],
		[
			"the last line",
			"H\nTotal pot $1 | Rake $0.5 | Jackpot $1",
			rake(50, 100),
		],
		[
			"the first of two lines",
			"H\nTotal pot $1 | Rake $1 | Jackpot $1\nTotal pot $1 | Rake $2 | Jackpot $2",
			rake(100, 100),
		],
		[
			"a line that doesn't start with it",
			"H\n Total pot $1 | Rake $1\n",
			undefined,
		],
		[
			"a part it can't read",
			"H\nTotal pot $1 | Rake $1 | Other $1\n",
			undefined,
		],
	])("reads GGPoker's rake parts from %s", (_, rawText, deductions) => {
		const hand = gg(ggSidePotRake);
		expect(
			read({ ...hand, deductions: undefined }, rawText).deductions,
		).toEqual(deductions);
	});
});

// The save endpoint (#12) runs `migrate()` and `validate` on records from
// anyone, so their time must stay linear in the record's size. What was
// quadratic took far longer: a run of spaces in the first line took 2.5 s at
// 64 KB and 40 s at 256 KB, a run of " - 2020/" before a U+2028 1.5 s and
// 23 s, and each of the validator's old loops 2.4 to 9 s at 256 KB (review of
// #45, R14). Every case takes under 60 ms at 256 KB on a developer's Mac.
// Each is timed at 64 and 256 KB in the same run (see `test/linear.ts`), so a
// slow or loaded runner slows both (#57).
describe("migrate and validate on hostile records", () => {
	const run = (record: unknown) => {
		try {
			validate(migrate(structuredClone(record)));
		} catch {
			// An invalid record is refused, which is what the endpoint does.
		}
	};
	const fill = (head: string, unit: string, size: number, tail = "x") =>
		head +
		unit.repeat(Math.ceil((size - head.length - tail.length) / unit.length)) +
		tail;
	const withRaw = (h: HandRecord, rawText: string) => {
		const v1 = asVersion1(h) as Record<string, unknown>;
		return { ...v1, source: { ...(v1.source as object), rawText } };
	};
	const starsHand = stars(psGtowCash);
	const ggHand = gg(ggSidePotRake);
	const header = "PokerStars Hand #1: Hold'em No Limit ($0.5/$1) - 2026/";
	const texts = (n: number): [string, string][] => [
		["a run of spaces in the header", fill(header, " ", n)],
		["a run of ' - 2026/' before U+2028", fill("H", " - 2026/", n, " x")],
		["a run of digits in the header", fill("H - ", "1", n)],
		["one long line of ' - ' and text", fill("", "ab - c", n)],
		["many short lines", fill("", "a\n", n)],
		["many CRLF line ends", fill("", "\r\n", n)],
		["quotes and digits in the table line", fill("H\nTable '", "' 1", n, "")],
		["a run of spaces in the table line", fill("H\nTable '", " ", n, "")],
		[
			"a Total pot line of many parts",
			fill("H\nT\nTotal pot 1", " | Rake 1,111", n, ""),
		],
		[
			"a run of spaces in the Total pot line",
			fill("H\nT\nTotal pot 1 | Rake ", " ", n),
		],
		[
			"a run of digits in the Total pot line",
			fill("H\nT\nTotal pot 1 | Rake $", "1", n),
		],
	];
	const records = (n: number): [string, unknown][] => {
		const seat = (i: number) => starsHand.seats[i].seat;
		const many = (unit: unknown) =>
			Array(Math.ceil(n / JSON.stringify(unit).length)).fill(unit);
		const v1 = asVersion1(starsHand) as Record<string, unknown>;
		const seats = v1.seats as Record<string, unknown>[];
		return [
			[
				"many showdown entries for two seats",
				{
					...v1,
					showdown: [
						...many({ seat: seat(0), type: "muck" }).slice(0, n / 50),
						...many({ seat: seat(1), type: "show" }).slice(0, n / 50),
					],
				},
			],
			// A search of the seats for each entry's seat passes over every
			// one. They are `null`, which the schema check refuses with one
			// error, not `{}`, which gets three. Over the two checks
			// `migrate()` makes, `{}` gave 236,000 errors at 256 KB (`null`
			// gives 105,000), and collecting their garbage made the case's time
			// grow faster than its size: 5.6, 12.9 and 35 times at 4, 8 and 16
			// times the size on a quiet machine (#99).
			[
				"many null seats and showdown entries with cards",
				{
					...v1,
					seats: [...seats, ...many(null).slice(0, n / 8)],
					showdown: many({ seat: 0, cards: [] }).slice(0, n / 40),
				},
			],
			[
				"a seat's many cards against a showdown entry's",
				{
					...v1,
					seats: [
						{ ...seats[0], cards: [...many("x").slice(0, n / 10), "Ac"] },
						...seats.slice(1),
					],
					showdown: [
						{ seat: seat(0), type: "show", cards: many("Ac").slice(0, n / 10) },
					],
				},
			],
			[
				"a seat's many cards against many showdown entries",
				{
					...v1,
					seats: [
						{ ...seats[0], cards: many("x").slice(0, n / 10) },
						...seats.slice(1),
					],
					showdown: many({ seat: seat(0), cards: [] }).slice(0, n / 40),
				},
			],
			[
				"a long tournament name",
				{
					...(asVersion1(stars(psGtowMtt)) as object),
					tournament: {
						...(stars(psGtowMtt).tournament as object),
						name: fill("$1", "+$1.11", n, " USD!"),
					},
				},
			],
			[
				"a long session name",
				{
					...v1,
					session: { id: "0".repeat(16), name: fill("", "🂡 ", n) },
				},
			],
			[
				"long seat names and notes",
				{
					...v1,
					seats: seats.map((s) => ({ ...s, name: fill("", " -", n / 8) })),
					notes: { 0: fill("", " \r\n", n / 2) },
				},
			],
		];
	};
	it("stays linear from 64 to 256 KB", () => {
		const cases = (n: number): [string, unknown][] => [
			...texts(n).flatMap(([label, text]): [string, unknown][] => [
				[`PokerStars, ${label}`, withRaw(starsHand, text)],
				[`GGPoker, ${label}`, withRaw(ggHand, text)],
			]),
			...records(n),
		];
		const sizes = [64 * 1024, 256 * 1024];
		const [small, large] = sizes.map(cases);
		const slow: string[] = [];
		for (const [i, [label]] of small.entries()) {
			const pair = [small[i][1], large[i][1]] as const;
			for (const [k, record] of pair.entries())
				expect(JSON.stringify(record).length).toBeGreaterThan(sizes[k] * 0.9);
			const found = superlinear(label, pair, run);
			if (found) slow.push(found);
		}
		expect(slow).toEqual([]);
	}, 120_000);
});

// The fingerprint reads every showdown entry, and looks up each entry's seat.
// With one seat's entries all before the other's, a search through the
// entries for the first one of a seat (`find` where `firstBySeat` is) takes
// time quadratic in their number. The record is timed at two sizes in the
// same run (see `test/linear.ts`), as the save endpoint's cases are; it was
// timed against entries in turns at one size, best of 2, which a loaded
// runner failed (#99).
describe("fingerprint scaling", () => {
	it("takes the fingerprint in linear time", () => {
		const hand = withoutRaw(stars(psGtowCash));
		const shown = (hand.showdown ?? []).filter((e) => e.type === "show");
		expect(shown.length).toBe(2);
		const grouped = (n: number): HandRecord => ({
			...hand,
			showdown: [...Array(n).fill(shown[0]), ...Array(n).fill(shown[1])],
		});
		const pair = [grouped(10_000), grouped(40_000)] as const;
		expect(JSON.stringify(pair[1]).length).toBeGreaterThan(3_500_000);
		expect(validateSchema(pair[1])).toEqual([]);
		expect(
			superlinear("one seat's entries after the other's", pair, fingerprint),
		).toBe(undefined);
	}, 60_000);
});

/** What each exporter writes for the hand, or the reason it can't. */
const written = (h: HandRecord) =>
	[exportPokerStars, exportGGPoker].map((write) => {
		try {
			return write(h);
		} catch (e) {
			return (e as Error).message;
		}
	});

describe("fingerprint", () => {
	it("does not depend on key order, the source or the notes", () => {
		const hand = stars(psGtowCash);
		const reordered = Object.fromEntries(
			Object.entries(hand).reverse(),
		) as unknown as HandRecord;
		expect(fingerprint(reordered)).toBe(fingerprint(hand));
		expect(
			fingerprint({ ...hand, source: undefined, notes: { 0: "note" } }),
		).toBe(fingerprint(hand));
		expect(
			fingerprint({ ...hand, session: { id: "0".repeat(16), name: "S" } }),
		).toBe(fingerprint(hand));
		expect(sourceOf(hand).fingerprint).toBe(fingerprint(hand));
	});

	it("is pinned, so a change to what it covers can't pass unnoticed", () => {
		// Stored fingerprints (#12) are compared with this function: changing
		// what it covers or how it hashes needs a migration that re-stamps them.
		expect(fingerprint(stars(psGtowCash))).toBe("1f81354d2826b5da");
		expect(fingerprint(gg(ggGtowMtt))).toBe("0b682eb8c009b795");
		expect(hash64("hand 5682285")).toBe(0x5cc4acd092f114ebn);
	});

	// fingerprint.pins.json holds records as they would be stored, with the
	// fingerprint each had when fingerprints were frozen (#54): every fixture
	// and sample hand there was then, as imported, and records in the
	// forms each rule on
	// `contentKey` writes one way. Seven of those fixtures were replaced
	// under #70, and three samples and one more fixture under #84, because
	// they were copied hands with real players' names; under #85 their
	// records, and the records built from them, were replaced by the records
	// of the hands written in their place, each with the fingerprint
	// today's unchanged code gives it. Never update a value here without the
	// migration `contentKey` describes.
	it.each(
		(pins as { label: string; fingerprint: string; record: unknown }[]).map(
			(p): [string, string, unknown] => [p.label, p.fingerprint, p.record],
		),
	)("is pinned for %s", (_, pinned, record) => {
		expect(validateSchema(record)).toEqual([]);
		expect(fingerprint(record as HandRecord)).toBe(pinned);
	});

	// Each of these means the same hand as played and exports the same text
	// (review of #45, R3).
	const cash = withoutRaw(stars(psGtowCash));
	const mtt = withoutRaw(stars(psGtowMtt));
	const preflop = withoutRaw(stars(psEndsPreflop));
	it.each<[string, HandRecord, HandRecord]>([
		[
			"the seats in another order",
			cash,
			{ ...cash, seats: [...cash.seats].reverse() },
		],
		[
			"cards: null on the seats with no cards",
			cash,
			{
				...cash,
				seats: cash.seats.map((s) => (s.cards ? s : { ...s, cards: null })),
			},
		],
		[
			"showdown: [] on a hand with no showdown",
			preflop,
			{ ...preflop, showdown: [] },
		],
		[
			"the tournament's players left and payouts filled in",
			mtt,
			{
				...mtt,
				tournament: {
					...(mtt.tournament as NonNullable<HandRecord["tournament"]>),
					playersLeft: 47,
					payouts: [5000, 3000, 2000],
				},
			},
		],
	])("stays the same with %s", (_, hand, same) => {
		expect(preflop.showdown).toBeUndefined();
		expect(validateSchema(same)).toEqual([]);
		expect(fingerprint(same)).toBe(fingerprint(hand));
		expect(exportPokerStars(same)).toBe(exportPokerStars(hand));
	});

	// Each of these is written alike by both exporters, so it is the same hand
	// as played (review of #45, R9). No importer makes these forms.
	const ggMtt = withoutRaw(gg(ggGtowMtt));
	const dead = withoutRaw(stars(psDeadBlind));
	const heroSeat = cash.heroSeat as number;
	const entrySeats = new Set(cash.showdown?.map((e) => e.seat));
	const shownSeat = cash.showdown?.find(
		(e) => e.type === "show" && e.seat !== heroSeat,
	)?.seat;
	const foldedSeat = cash.seats.find(
		(s) => !s.cards && s.seat !== heroSeat && !entrySeats.has(s.seat),
	)?.seat;
	const unknown = { zz: 1 };
	const levelled = (hand: HandRecord, level: number): HandRecord => ({
		...hand,
		tournament: {
			...(hand.tournament as NonNullable<HandRecord["tournament"]>),
			level,
		},
	});
	it.each<[string, HandRecord, HandRecord]>([
		[
			"a showdown entry's cards left out where the seat holds them",
			cash,
			{
				...cash,
				showdown: cash.showdown?.map(({ cards: _cards, ...e }) => e),
			},
		],
		[
			"a shown player's cards held only on the showdown entry",
			cash,
			{
				...cash,
				seats: cash.seats.map(({ cards, ...s }) =>
					s.seat === shownSeat ? s : { ...s, cards },
				),
			},
		],
		[
			"cards on a seat that folded",
			cash,
			{
				...cash,
				seats: cash.seats.map((s) =>
					s.seat === foldedSeat ? { ...s, cards: ["2c", "3c"] as const } : s,
				),
			},
		],
		[
			"keys the schema doesn't know, at every depth",
			cash,
			{
				...cash,
				...unknown,
				seats: cash.seats.map((s) => ({ ...s, ...unknown })),
				actions: cash.actions.map((a) =>
					a.type === "call" ? { ...a, kind: "bb" } : { ...a, ...unknown },
				) as HandRecord["actions"],
				board: { ...cash.board, ...unknown },
				showdown: cash.showdown?.map((e) => ({ ...e, ...unknown })),
			},
		],
		["anteType bb with no ante", cash, { ...cash, anteType: "bb" }],
		["deductions: [] on a PokerStars hand", cash, { ...cash, deductions: [] }],
		["a currency on a tournament hand", mtt, { ...mtt, currency: "USD" }],
		[
			"no rake's parts where they are all rake",
			ggMtt,
			{ ...ggMtt, deductions: undefined },
		],
		[
			"rake's parts that don't add up to the rake",
			ggMtt,
			{ ...ggMtt, deductions: [{ kind: "jackpot", amount: 1 }] },
		],
		[
			"a buy-in where the tournament's name is written",
			mtt,
			{
				...mtt,
				tournament: {
					...(mtt.tournament as NonNullable<HandRecord["tournament"]>),
					buyIn: 1,
				},
			},
		],
		["level 0 for level 1", levelled(mtt, 1), levelled(mtt, 0)],
		[
			"a hero with no cards",
			{ ...preflop, heroSeat: undefined },
			{
				...preflop,
				heroSeat: preflop.seats.find((s) => !s.cards)?.seat,
			},
		],
		[
			"a big blind after the first as bb",
			dead,
			{
				...dead,
				actions: dead.actions.map((a) =>
					a.type === "post" && a.kind === "extraBb" ? { ...a, kind: "bb" } : a,
				),
			},
		],
	])("stays the same with %s, as both exports do", (_, hand, same) => {
		expect(same).not.toEqual(hand);
		expect(validateSchema(same)).toEqual([]);
		expect(fingerprint(same)).toBe(fingerprint(hand));
		expect(written(same)).toEqual(written(hand));
		expect(exportPokerStars(same)).toContain("*** SUMMARY ***");
	});

	const ggCash = withoutRaw(gg(ggSampleCash));
	const action = cash.actions.findIndex((a) => a.type === "raise");
	it.each<[string, HandRecord, HandRecord]>([
		[
			"an action",
			cash,
			{
				...cash,
				actions: cash.actions.map((a, i) =>
					i === action && "amount" in a ? { ...a, amount: a.amount + 1 } : a,
				),
			},
		],
		[
			"the action order",
			cash,
			{ ...cash, actions: [...cash.actions].reverse() },
		],
		[
			"a stack",
			cash,
			{
				...cash,
				seats: cash.seats.map((s, i) =>
					i === 0 ? { ...s, stack: s.stack + 1 } : s,
				),
			},
		],
		[
			"a name",
			cash,
			{
				...cash,
				seats: cash.seats.map((s, i) => (i === 0 ? { ...s, name: "X" } : s)),
			},
		],
		[
			"the hero's cards",
			cash,
			{
				...cash,
				seats: cash.seats.map(({ cards, ...s }) =>
					s.seat === heroSeat && cards
						? { ...s, cards: [cards[1], cards[0]] as const }
						: { ...s, cards },
				),
			},
		],
		["the hero", cash, { ...cash, heroSeat: 1 }],
		["the button", cash, { ...cash, buttonSeat: 4 }],
		["the blinds", cash, { ...cash, sb: 25, bb: 50 }],
		["the currency", cash, { ...cash, currency: "EUR" }],
		["the board", cash, { ...cash, board: { ...cash.board, river: "2h" } }],
		[
			"the showdown order",
			cash,
			{ ...cash, showdown: [...(cash.showdown ?? [])].reverse() },
		],
		["the rake", cash, { ...cash, rake: cash.rake + 1 }],
		["the table name", cash, { ...cash, tableName: "Other" }],
		[
			"the rake's parts",
			ggCash,
			{
				...ggCash,
				deductions: [
					{ kind: "rake", amount: ggCash.rake - 1 },
					{ kind: "jackpot", amount: 1 },
				],
			},
		],
		[
			"the tournament's level",
			mtt,
			{
				...mtt,
				tournament: {
					...(mtt.tournament as NonNullable<HandRecord["tournament"]>),
					level: 1,
				},
			},
		],
		[
			"the tournament's name",
			mtt,
			{
				...mtt,
				tournament: {
					...(mtt.tournament as NonNullable<HandRecord["tournament"]>),
					name: "Other",
				},
			},
		],
	])("changes with %s", (_, hand, changed) => {
		expect(fingerprint(changed)).not.toBe(fingerprint(hand));
		// So does an export, apart from the hand id.
		const noId = (text: string) => text.replace(/#[A-Z]*\d+:/, "#:");
		expect(written(changed).map(noId)).not.toEqual(written(hand).map(noId));
	});
});

// The schema check looks seats and their cards up in maps (review of #45,
// R15).
describe("the schema check of showdown cards", () => {
	const hand = withoutRaw(stars(psGtowCash));
	const entry = hand.showdown?.find(
		(e) => e.type === "show" && e.seat !== hand.heroSeat,
	) as NonNullable<HandRecord["showdown"]>[number];
	const seat = hand.seats.find((s) => s.seat === entry.seat) as Seat;
	const [a, b] = seat.cards as readonly [Card, Card];
	const withEntry = (cards: readonly Card[], seats = hand.seats) => ({
		...hand,
		seats,
		showdown: [
			...(hand.showdown ?? []).filter((e) => e !== entry),
			{ ...entry, cards },
		],
	});
	const reasons = (value: unknown) =>
		validateSchema(value).map((e) => `${e.path}: ${e.reason}`);
	const at = `showdown.${(hand.showdown?.length ?? 1) - 1}.cards`;

	it("accepts a seat's own cards in either order", () => {
		expect(reasons(withEntry([a, b]))).toEqual([]);
		expect(reasons(withEntry([b, a]))).toEqual([]);
	});

	it("refuses cards that differ from the seat's", () => {
		const other = (["2c", "2d", "2h", "2s"] as const).find(
			(c) => !JSON.stringify(hand).includes(`"${c}"`),
		) as Card;
		expect(reasons(withEntry([a, other]))).toEqual([
			`${at}: Conflicting hole cards`,
		]);
	});

	it("refuses cards that another seat holds", () => {
		const hero = hand.seats.find((s) => s.seat === hand.heroSeat) as Seat;
		const [h] = hero.cards as readonly [Card, Card];
		expect(reasons(withEntry([a, h]))).toEqual([
			`${at}: Duplicate card`,
			`${at}: Conflicting hole cards`,
		]);
	});

	it("reports flops nested deep on both boards, without comparing them (R12)", () => {
		// Comparing them first took time in the depth, and threw a RangeError
		// past about 4,500 levels.
		let nested: unknown = "Ac";
		for (let i = 0; i < 10_000; i++) nested = [nested];
		const record = {
			...hand,
			board: { flop: nested },
			secondBoard: { flop: nested },
		};
		expect(reasons(record)).toEqual([
			"board.flop: Invalid cards",
			"secondBoard.flop: Invalid cards",
		]);
	});

	it("looks up only seats with a valid number (R13)", () => {
		// A seat numbered outside the table is not a seat, so an entry for it
		// holds cards of its own, which repeat that seat's.
		const [x, y] = (["2c", "2d", "2h", "2s"] as const).filter(
			(c) => !JSON.stringify(hand).includes(`"${c}"`),
		);
		const record = {
			...hand,
			seats: [...hand.seats, { seat: 10, name: "X", stack: 1, cards: [x, y] }],
			showdown: [{ seat: 10, type: "show", cards: [x, y] }],
		};
		expect(reasons(record)).toEqual([
			`seats.${hand.seats.length}.seat: Invalid seat number`,
			"showdown.0.seat: Unknown seat",
			"showdown.0.cards: Duplicate card",
			"showdown.0.cards: Duplicate card",
		]);
	});

	it("checks the cards against the first seat with that number", () => {
		const twice = [...hand.seats, { ...seat, cards: null }];
		expect(reasons(withEntry([a, b], twice))).toEqual([
			`seats.${hand.seats.length}.seat: Duplicate seat`,
		]);
		// With the copy that has no cards first, the entry's cards are not its
		// own, so they repeat the cards of the seat that holds them.
		const swapped = [{ ...seat, cards: null }, ...hand.seats];
		expect(reasons(withEntry([a, b], swapped))).toEqual([
			`seats.${hand.seats.indexOf(seat) + 1}.seat: Duplicate seat`,
			`${at}: Duplicate card`,
			`${at}: Duplicate card`,
		]);
	});
});

describe("the fingerprint of a hero who folds", () => {
	it("covers the hero's cards", () => {
		const hand = withoutRaw(stars(psHeroFolds));
		const hero = hand.seats.find((s) => s.seat === hand.heroSeat) as Seat;
		expect(hand.actions).toContainEqual(
			expect.objectContaining({ seat: hero.seat, type: "fold" }),
		);
		const [a, b] = hero.cards as readonly [Card, Card];
		const changed = {
			...hand,
			seats: hand.seats.map((s) => (s === hero ? { ...s, cards: [b, a] } : s)),
		} as HandRecord;
		expect(fingerprint(changed)).not.toBe(fingerprint(hand));
		expect(exportPokerStars(changed)).not.toBe(exportPokerStars(hand));
	});
});

/** The hand with its last action, a call on the river, changed to a fold. */
function foldLast(hand: HandRecord): HandRecord {
	const last = hand.actions[hand.actions.length - 1];
	expect(last.type).toBe("call");
	return {
		...hand,
		actions: [
			...hand.actions.slice(0, -1),
			{ seat: last.seat, street: last.street, type: "fold" },
		],
		showdown: hand.showdown?.filter((e) => e.seat !== last.seat),
	};
}

describe("an imported hand that was edited", () => {
	it("exports from PokerStars with a new hand id and the original table name", () => {
		const hand = withoutRaw(stars(psGtowCash));
		const edited = foldLast(hand);
		expect(fingerprint(edited)).not.toBe(sourceOf(hand).fingerprint);
		const text = exportPokerStars(edited);
		const [header, table] = text.split("\n");
		expect(header).toMatch(
			/^PokerStars Hand #9\d{11}: {2}Hold'em No Limit \(\$0\.50\/\$1\.00 USD\) - 2026\/11\/27 14:05:12 ET$/,
		);
		expect(header).not.toContain("#999000000001:");
		expect(table).toBe("Table 'Replayer II' 6-max Seat #3 is the button");
		// The new id is the edited hand's own, and stays with it.
		expect(exportPokerStars(edited)).toBe(text);
		const back = stars(text);
		expect(sourceOf(back).originalHandId).not.toBe("999000000001");
		expect(exportPokerStars(withoutRaw(back))).toBe(text);
	});

	it("exports from GGPoker with a new hand id and the original table name", () => {
		const hand = withoutRaw(gg(ggGtowMtt));
		const text = exportGGPoker(foldLast(hand));
		const [header, table] = text.split("\n");
		expect(header).toMatch(/^Poker Hand #TM9\d{9}: Tournament #99900003, /);
		expect(header).not.toContain("#TM9990000003:");
		expect(table).toBe("Table '7' 8-max Seat #3 is the button");
	});

	it("keeps its id when only the notes change", () => {
		const hand = withoutRaw(stars(psGtowCash));
		expect(exportPokerStars({ ...hand, notes: { 0: "Note" } })).toBe(
			psGtowCash,
		);
	});
});

describe("GGPoker deductions", () => {
	it("hold the parts of the rake and are written back while they add up", () => {
		const hand = withoutRaw(gg(ggSampleCash));
		expect(hand.deductions?.reduce((sum, d) => sum + d.amount, 0)).toBe(
			hand.rake,
		);
		expect(exportGGPoker(hand)).toBe(ggSampleCash);
		// Once the rake no longer matches, it is written as rake alone.
		const text = exportGGPoker({ ...hand, rake: hand.rake - 1 });
		expect(text).toMatch(/\| Rake \$0\.7 \| Jackpot \$0 \| Bingo \$0 \|/);
	});
});

describe("a GGPoker Total pot line that lists no parts (R1)", () => {
	// The file is in GGPoker's 2020 layout ("Level4 (100/200)"), which the
	// exporter does not write, so only the Total pot line is compared.
	it("is written back with no parts, imported or migrated", () => {
		const hand = withoutRaw(gg(ggMttNoParts));
		expect(hand.deductions).toEqual([]);
		const text = exportGGPoker(hand);
		expect(text.split("\n")).toContain("Total pot 2,375");
		expect(ggMttNoParts.split("\n")).toContain("Total pot 2,375");
		const migrated = withoutRaw(migrate(asVersion1(gg(ggMttNoParts))));
		expect(exportGGPoker(migrated)).toBe(text);
	});
});

describe("a table name from the other site (R2)", () => {
	it("is written as PokerStars names a tournament table", () => {
		const text = exportPokerStars(withoutRaw(gg(ggGtowMtt)));
		expect(text.split("\n")[1]).toBe(
			"Table '99900003 7' 8-max Seat #3 is the button",
		);
	});

	it("is written as GGPoker names a tournament table", () => {
		const text = exportGGPoker(withoutRaw(stars(psGtowMtt)));
		expect(text.split("\n")[1]).toBe("Table '14' 8-max Seat #5 is the button");
	});

	it("is made up for a cash hand, as before", () => {
		expect(exportPokerStars(withoutRaw(gg(ggSampleCash))).split("\n")[1]).toBe(
			"Table 'Replayer' 6-max Seat #3 is the button",
		);
		expect(exportGGPoker(withoutRaw(stars(psGtowCash))).split("\n")[1]).toBe(
			"Table 'Replayer' 6-max Seat #3 is the button",
		);
	});

	it("is made up when it has neither site's form", () => {
		const fromGG = { ...withoutRaw(gg(ggGtowMtt)), tableName: "Final" };
		expect(exportPokerStars(fromGG).split("\n")[1]).toMatch(
			/^Table '99900003 1' /,
		);
		const fromStars = { ...withoutRaw(stars(psGtowMtt)), tableName: "Final" };
		expect(exportGGPoker(fromStars).split("\n")[1]).toMatch(/^Table '1' /);
	});
});

describe("a PokerStars hand with a cash-out line (R4)", () => {
	// The record has no place for the cash-out; the record must still be
	// valid and export. (Its pot lines are checked like any hand's, #36 R17.)
	const text = psGtowCash.replace(
		"HRspike_Hero: calls $35\n",
		"HRspike_Hero: calls $35\nHRspike_Hero cashed out the hand for $130 | Cash Out Fee $1.30\n",
	);

	it("imports as a valid record that exports", () => {
		const hand = stars(text);
		expect(validateSchema(hand)).toEqual([]);
		expect(Object.keys(sourceOf(hand))).not.toContain("collected");
		expect(exportPokerStars(hand).split("\n")[0]).toContain("#999000000001:");
		expect(migrate(asVersion1(hand))).toEqual(hand);
	});
});

describe("the version 2 fields' checks", () => {
	const hand = stars(psGtowCash);
	const source = sourceOf(hand);
	it.each<[string, Record<string, unknown>]>([
		["tableName", { tableName: "Two\nlines" }],
		["tableName", { tableName: "" }],
		["tableName", { tableName: 7 }],
		["deductions", { deductions: "Rake 2" }],
		["deductions", { deductions: [{ kind: "vig", amount: 1 }] }],
		["deductions", { deductions: [{ kind: "rake", amount: -1 }] }],
		["deductions", { deductions: [{ kind: "rake", amount: 0.5 }] }],
		["source", { source: { ...source, headerTime: 5 } }],
		["source", { source: { ...source, fingerprint: 5 } }],
		["source", { source: { ...source, rawText: 5 } }],
	])("reject a bad %s: %j", (path, patch) => {
		expect(validateSchema({ ...hand, ...patch })).toEqual([
			expect.objectContaining({ path }),
		]);
	});

	it("write the header time again only while it reads as playedAt", () => {
		const moved = (h: HandRecord): HandRecord => ({
			...withoutRaw(h),
			source: { ...sourceOf(h), playedAt: "2026-11-27T20:05:13.000Z" },
		});
		expect(exportPokerStars(moved(hand)).split("\n")[0]).toMatch(
			/ - 2026\/11\/27 20:05:13 UTC \[2026\/11\/27 15:05:13 ET\]$/,
		);
		expect(exportGGPoker(moved(gg(ggGtowMtt))).split("\n")[0]).toMatch(
			/ - 2026\/11\/27 20:05:13$/,
		);
	});
});

describe("the session a hand was played in (#167)", () => {
	const hand = stars(psGtowCash);
	const session = { id: "a1B2c3D4e5F6g7H8", name: "Cash, Mon 30 Nov" };
	const withSession = (h: HandRecord): HandRecord => ({ ...h, session });

	it.each<[string, unknown]>([
		["a name", session],
		["an empty name", { ...session, name: "" }],
		["a name of 100 characters", { ...session, name: "n".repeat(100) }],
		// Characters, not UTF-16 units: each of these is two.
		["a name of 100 emoji", { ...session, name: "🂡".repeat(100) }],
	])("is accepted with %s", (_, value) => {
		expect(validate({ ...hand, session: value })).toEqual([]);
		expect(
			migrate(JSON.parse(JSON.stringify({ ...hand, session: value }))),
		).toEqual({ ...hand, session: value });
	});

	it.each<[string, unknown]>([
		["an id of 15 characters", { ...session, id: "a1B2c3D4e5F6g7H" }],
		["an id of 17 characters", { ...session, id: "a1B2c3D4e5F6g7H8i" }],
		["an id with a dash", { ...session, id: "a1B2c3D4e5F6g7-8" }],
		[
			"an id with a line break at its end",
			{ ...session, id: `${session.id}\n` },
		],
		["an id that is a number", { ...session, id: 1234567890123456 }],
		["no id", { name: session.name }],
		["a name with a line feed", { ...session, name: "Two\nlines" }],
		["a name with a carriage return", { ...session, name: "Two\rlines" }],
		["a name with a line separator", { ...session, name: "Two\u2028lines" }],
		["a name of 101 characters", { ...session, name: "n".repeat(101) }],
		["a name of 101 emoji", { ...session, name: "🂡".repeat(101) }],
		["no name", { id: session.id }],
		["a name that is a number", { ...session, name: 7 }],
		["a string", "a1B2c3D4e5F6g7H8"],
		["an array", [session.id, session.name]],
		["null", null],
	])("is refused at path session with %s", (_, value) => {
		expect(validateSchema({ ...hand, session: value })).toEqual([
			{ path: "session", reason: "Invalid session" },
		]);
		expect(validate({ ...hand, session: value })).toEqual([
			expect.objectContaining({ path: "session" }),
		]);
		expect(() => migrate({ ...hand, session: value })).toThrow("session");
	});

	it("is not needed: a version 2 record without one migrates and validates unchanged", () => {
		for (const [, h] of all) {
			expect(h).not.toHaveProperty("session");
			const stored = JSON.parse(JSON.stringify(h));
			expect(migrate(stored)).toEqual(h);
			expect(migrate(stored)).not.toHaveProperty("session");
			expect(validate(stored)).toEqual([]);
		}
	});

	it("changes neither the content key nor the fingerprint", () => {
		for (const [, h] of all) {
			expect(contentKey(withSession(h))).toBe(contentKey(h));
			expect(fingerprint(withSession(h))).toBe(fingerprint(h));
			// An imported hand given a session is not edited.
			expect(sourceOf(h).fingerprint).toBe(fingerprint(withSession(h)));
		}
	});

	it("changes no line of either export, imported or edited", () => {
		const edited = (h: HandRecord): HandRecord => ({
			...withoutRaw(h),
			tableName: "Edited",
		});
		const built = (h: HandRecord): HandRecord => {
			const { source: _source, ...rest } = h;
			return rest;
		};
		// The text, or the reason a format can't write the hand (PokerStars
		// has no run it twice).
		// A record with no source is written with the time it is exported at,
		// unless the caller gives one; both exports of a pair get the same.
		const playedAt = "2026-11-30T12:00:00.000Z";
		const written = (
			write: (r: HandRecord, o: { playedAt: string }) => string,
			r: HandRecord,
		) => {
			try {
				return write(r, { playedAt });
			} catch (error) {
				return `refused: ${(error as Error).message}`;
			}
		};
		let texts = 0;
		for (const [, h] of all)
			for (const record of [h, withoutRaw(h), edited(h), built(h)])
				for (const write of [exportPokerStars, exportGGPoker]) {
					const text = written(write, record);
					expect(written(write, withSession(record))).toBe(text);
					if (!text.startsWith("refused")) texts++;
				}
		expect(texts).toBeGreaterThan(60);
	});
});

describe("synthetic hand ids", () => {
	it("take their two parts from independent bits (R6)", () => {
		const hand = withoutRaw(stars(psGtowCash));
		const ids = new Set<string>();
		const gaps = new Set<number>();
		for (let i = 0; i < 400; i++) {
			const text = exportPokerStars({ ...hand, tableName: `T${i}` });
			const id = /#(\d{12}):/.exec(text)?.[1] as string;
			ids.add(id);
			// The old ids had their sixth digit block always 2 more than the
			// first, modulo 4.
			gaps.add((((Number(id.slice(6)) - Number(id.slice(1, 6))) % 4) + 4) % 4);
		}
		expect(ids.size).toBe(400);
		expect(gaps.size).toBe(4);
		// This checks ids, not speed, but its 400 exports took up to 2.4 s with
		// 24 busy processes on 8 cores, half of vitest's default 5 s (#57).
	}, 60_000);
});
