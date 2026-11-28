import { describe, expect, it } from "vitest";
import ggGtowMtt from "../../../docs/research/gtow/ggpoker_mtt_8max.txt?raw";
import psGtowCash from "../../../docs/research/gtow/pokerstars_cash_6max_3bet.txt?raw";
import psGtowMtt from "../../../docs/research/gtow/pokerstars_mtt_8max_bbante_allin.txt?raw";
import ggSampleCash from "../../../docs/research/samples/ggpoker_cash.txt?raw";
import psSampleCash from "../../../docs/research/samples/pokerstars_cash.txt?raw";
import { exportGGPoker, parseGGPoker } from "./ggpoker";
import ggRunItTwice from "./ggpoker/fixtures/run_it_twice.txt?raw";
import ggSidePotRake from "./ggpoker/fixtures/side_pot_rake.txt?raw";
import { fingerprint, type HandRecord, migrate } from "./hand";
import { exportPokerStars, parsePokerStars } from "./pokerstars";
import psSidePots from "./pokerstars/fixtures/side_pots_3way_allin.txt?raw";
import psSplitPot from "./pokerstars/fixtures/split_pot.txt?raw";
import { replay } from "./rules";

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
		collected: _collected,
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
];

describe("migrate", () => {
	it.each(all)(
		"brings a version 1 record of %s to version 2 as the importer makes it",
		(_, hand) => {
			const { collected: _collected, ...source } = sourceOf(hand);
			// Version 1 has no collected amounts, and they are not recovered.
			expect(migrate(asVersion1(hand))).toEqual({ ...hand, source });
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
	});

	it("rejects an invalid version 1 record", () => {
		const v1 = asVersion1(stars(psGtowCash)) as Record<string, unknown>;
		expect(() => migrate({ ...v1, sb: -1 })).toThrow("sb");
	});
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
		expect(sourceOf(hand).fingerprint).toBe(fingerprint(hand));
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

describe("collected amounts", () => {
	it("hold what each seat collected, as the history states it", () => {
		expect(sourceOf(stars(psGtowCash)).collected).toEqual([
			{ seat: 2, amount: 13850 },
		]);
		expect(sourceOf(stars(psSplitPot)).collected).toEqual([
			{ seat: 2, amount: 440 },
			{ seat: 3, amount: 439 },
		]);
		expect(sourceOf(gg(ggGtowMtt)).collected).toEqual([
			{ seat: 2, amount: 21680 },
		]);
	});

	it("add up a seat's share of every pot and run", () => {
		for (const text of [psSidePots, ggRunItTwice, ggSidePotRake]) {
			const hand = text === psSidePots ? stars(text) : gg(text);
			const total = (sourceOf(hand).collected ?? []).reduce(
				(sum, c) => sum + c.amount,
				0,
			);
			const states = replay(hand);
			const pots = states[states.length - 1].pots;
			expect(total).toBe(
				pots.reduce((sum, p) => sum + p.amount, 0) - hand.rake,
			);
		}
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
		expect(text).toMatch(/\| Rake \$0\.1 \| Jackpot \$0 \| Bingo \$0 \|/);
	});
});
