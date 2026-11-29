import { describe, expect, it } from "vitest";
import ggGtowMtt from "../../../docs/research/gtow/ggpoker_mtt_8max.txt?raw";
import psGtowCash from "../../../docs/research/gtow/pokerstars_cash_6max_3bet.txt?raw";
import psGtowMtt from "../../../docs/research/gtow/pokerstars_mtt_8max_bbante_allin.txt?raw";
import ggSampleCash from "../../../docs/research/samples/ggpoker_cash.txt?raw";
import { superlinear } from "../test/linear";
import { exportGGPoker, parseGGPoker } from "./ggpoker";
import evCashout from "./ggpoker/fixtures/ev_cashout.txt?raw";
import mttTotalPot from "./ggpoker/fixtures/mtt_2020_total_pot_no_parts.txt?raw";
import multiwayAllIn from "./ggpoker/fixtures/multiway_allin.txt?raw";
import sidePotRake from "./ggpoker/fixtures/side_pot_rake.txt?raw";
import {
	type ExportFormat,
	exportCaveats,
	gtowTested,
	gtowWarnings,
	SITES,
} from "./gtow";
import type { HandRecord } from "./hand";
import { exportPokerStars, parsePokerStars } from "./pokerstars";
import fppMtt from "./pokerstars/fixtures/bb_allin_after_ante_folds.txt?raw";
import cash2008 from "./pokerstars/fixtures/cash_2008_no_currency_code.txt?raw";
import deadBlindSittingOut from "./pokerstars/fixtures/dead_blind_sitting_out.txt?raw";
import { CASH_CURRENCIES } from "./stats";

const one = (text: string, parse: typeof parsePokerStars): HandRecord => {
	const { hands, errors } = parse(text);
	expect(errors).toEqual([]);
	expect(hands).toHaveLength(1);
	return hands[0];
};
/** The hand with every amount doubled, so it stays valid. */
const twice = (h: HandRecord): HandRecord => ({
	...h,
	sb: h.sb * 2,
	bb: h.bb * 2,
	ante: h.ante * 2,
	rake: h.rake * 2,
	seats: h.seats.map((s) => ({ ...s, stack: s.stack * 2 })),
	actions: h.actions.map((a) =>
		"amount" in a ? { ...a, amount: a.amount * 2 } : a,
	),
	deductions: undefined,
});
const kinds = (warnings: { kind: string }[]) => warnings.map((w) => w.kind);

const psCash = one(psGtowCash, parsePokerStars);
const psMtt = one(psGtowMtt, parsePokerStars);
const ggMtt = one(ggGtowMtt, parseGGPoker);
const ggCash = one(ggSampleCash, parseGGPoker);

describe("gtowWarnings", () => {
	it("has nothing to say about the two PokerStars hands GTO Wizard imported", () => {
		for (const format of ["pokerstars", "ggpoker"] as const) {
			expect(gtowWarnings(psCash, format)).toEqual([]);
			expect(gtowWarnings(psMtt, format)).toEqual([]);
		}
	});

	it("says one GGPoker hand with an ante from every player imported, and only as GGPoker text", () => {
		const [gg] = gtowWarnings(ggMtt, "ggpoker");
		expect(gg.kind).toBe("anteEach");
		expect(gg.basis).toBe("tested");
		expect(gg.detail).toContain("One GGPoker hand");
		expect(gg.detail).toContain("isn't confirmed");
		expect(gg.detail).not.toMatch(/doesn't parse/);
		// No PokerStars text with an ante from every player was uploaded.
		const [ps] = gtowWarnings(ggMtt, "pokerstars");
		expect(ps.kind).toBe("anteEach");
		expect(ps.basis).toBe("unconfirmed");
		expect(ps.detail).toContain("No PokerStars text");
	});

	it("does not warn about a big blind ante", () => {
		expect(psMtt.anteType).toBe("bb");
		expect(kinds(gtowWarnings(psMtt, "pokerstars"))).not.toContain("anteEach");
	});

	it("warns when three or more players see the flop and play after it", () => {
		const hand = one(sidePotRake, parseGGPoker);
		const warnings = gtowWarnings(hand, "pokerstars");
		expect(kinds(warnings)).toEqual(["multiway"]);
		expect(warnings[0].title).toBe("3 players see the flop");
		// GTO Wizard's help says it, quoted, with the page linked.
		expect(warnings[0].basis).toBe("gtowHelp");
		expect(warnings[0].detail).toContain(
			"“The Analyzer will ignore certain hands for which we don’t have solutions – such as multiway postflop spots.”",
		);
		expect(warnings[0].source?.href).toBe(
			"https://help.gtowizard.com/how-to-upload-your-hand-histories/",
		);
		expect(warnings[0].detail).toContain("hasn't been checked");
	});

	it("does not warn about a multiway pot whose betting ended before the flop", () => {
		const hand = one(multiwayAllIn, parseGGPoker);
		expect(kinds(gtowWarnings(hand, "ggpoker"))).not.toContain("multiway");
	});

	it("does not warn about a heads-up flop", () => {
		expect(kinds(gtowWarnings(ggCash, "ggpoker"))).not.toContain("multiway");
	});

	it("warns when the hero has no cards, and when there is no hero", () => {
		const noCards = {
			...psCash,
			seats: psCash.seats.map((s) =>
				s.seat === psCash.heroSeat ? { ...s, cards: undefined } : s,
			),
		};
		const a = gtowWarnings(noCards, "pokerstars");
		expect(kinds(a)).toEqual(["noHero"]);
		expect(a[0].title).toBe("The hero has no cards");
		// Where GTO Wizard read the hero is known; what it makes of this isn't.
		expect(a[0].basis).toBe("unconfirmed");

		const b = gtowWarnings({ ...psCash, heroSeat: undefined }, "ggpoker");
		expect(kinds(b)).toEqual(["noHero"]);
		expect(b[0].title).toBe("No hero");
	});

	it("warns about deep stacks, from the hero's effective stack", () => {
		// The hero has 100 BB; give everyone ten times as much.
		const deep = {
			...psCash,
			seats: psCash.seats.map((s) => ({ ...s, stack: s.stack * 10 })),
		};
		const warnings = gtowWarnings(deep, "pokerstars");
		expect(kinds(warnings)).toEqual(["deepStack"]);
		expect(warnings[0].title).toBe("Deep stacks: 1,045 BB effective");
		expect(warnings[0].basis).toBe("unconfirmed");
		// The numbers are this app's; GTO Wizard's help is quoted for the rest.
		expect(warnings[0].detail).toContain("its own rule of thumb");
		expect(warnings[0].detail).toContain(
			"“situations where the stack sizes are too deep or shallow”",
		);
		expect(warnings[0].source?.href).toBe(
			"https://help.gtowizard.com/how-to-use-the-hand-history-analyzer/",
		);
		// Only the hero is deep: the effective stack is the biggest other one.
		const heroDeep = {
			...psCash,
			seats: psCash.seats.map((s) =>
				s.seat === psCash.heroSeat ? { ...s, stack: s.stack * 10 } : s,
			),
		};
		expect(kinds(gtowWarnings(heroDeep, "pokerstars"))).toEqual([]);
	});

	it("warns about short stacks", () => {
		// Heads up for 8 big blinds: the small blind folds.
		const short: HandRecord = {
			version: 2,
			schemaVersion: 2,
			game: "NLHE",
			tableSize: 2,
			sb: 50,
			bb: 100,
			ante: 0,
			anteType: "none",
			currency: "chips",
			seats: [
				{ seat: 1, name: "Hero", stack: 800, cards: ["As", "Kd"] },
				{ seat: 2, name: "Villain", stack: 5000 },
			],
			buttonSeat: 1,
			heroSeat: 1,
			actions: [
				{ seat: 1, street: "preflop", type: "post", kind: "sb", amount: 50 },
				{ seat: 2, street: "preflop", type: "post", kind: "bb", amount: 100 },
				{ seat: 1, street: "preflop", type: "fold" },
			],
			board: {},
			rake: 0,
			tournament: {
				id: "1",
				name: "Test",
				buyIn: 0,
				level: 1,
				playersLeft: 2,
				payouts: [],
			},
		};
		const warnings = gtowWarnings(short, "ggpoker");
		expect(kinds(warnings)).toEqual(["shortStack"]);
		expect(warnings[0].title).toBe("Short stacks: 8 BB effective");
		expect(warnings[0].basis).toBe("unconfirmed");
		// 10 BB is not short.
		const ten = {
			...short,
			seats: short.seats.map((s) => (s.seat === 1 ? { ...s, stack: 1000 } : s)),
		};
		expect(gtowWarnings(ten, "ggpoker")).toEqual([]);
	});
});

describe("gtowTested", () => {
	it("names the one hand of the same site and game type that GTO Wizard imported", () => {
		expect(gtowTested(psCash, "pokerstars")).toContain(
			"Of PokerStars cash hands, GTO Wizard has imported one, on 28 November 2026: a 6-max PokerStars cash hand at $0.50/$1 USD",
		);
		expect(gtowTested(psMtt, "pokerstars")).toContain(
			"an 8-max PokerStars tournament hand at 600/1200 with a 1200 big blind ante",
		);
		expect(gtowTested(ggMtt, "ggpoker")).toContain(
			"an 8-max GGPoker tournament hand at 600/1,200 with a 150 ante from every player",
		);
		// The text is that of the format, not the hand's site.
		expect(gtowTested(ggMtt, "pokerstars")).toContain(
			"Of PokerStars tournament hands",
		);
	});

	it("says no GGPoker cash hand was uploaded", () => {
		const said = gtowTested(ggCash, "ggpoker");
		expect(said).toContain("No GGPoker cash hand has been uploaded");
		expect(said).toContain("isn't known");
		expect(gtowTested(psCash, "ggpoker")).toContain(
			"No GGPoker cash hand has been uploaded",
		);
	});
});

describe("each currency a cash game offers (#106)", () => {
	const { source: _source, ...built } = psCash;
	const inCurrency = (currency: string): HandRecord => ({ ...built, currency });
	const EXPORT = { pokerstars: exportPokerStars, ggpoker: exportGGPoker };
	// What each exporter does: PokerStars writes the three currencies it has a
	// sign for, GGPoker only US dollars; every other one is refused.
	const writes: Record<string, ExportFormat[]> = {
		USD: ["pokerstars", "ggpoker"],
		EUR: ["pokerstars"],
		GBP: ["pokerstars"],
		AUD: [],
		BRL: [],
		CAD: [],
		INR: [],
		MXN: [],
		CHF: [],
	};
	it("covers every currency offered", () => {
		expect(CASH_CURRENCIES.map((c) => c.code)).toEqual(Object.keys(writes));
	});
	const cases = Object.entries(writes).flatMap(([currency, formats]) =>
		(["pokerstars", "ggpoker"] as const).map(
			(format) => [currency, format, formats.includes(format)] as const,
		),
	);
	it.each(cases.filter(([, , written]) => written))(
		"writes %s as %s text, and says what GTO Wizard was given",
		(currency, format) => {
			const record = inCurrency(currency);
			const text = EXPORT[format](record);
			const said = gtowTested(record, format);
			if (currency === "USD") {
				// A hand in US dollars is told what it was told before.
				expect(said).toBe(gtowTested(psCash, format));
				expect(said).not.toContain("none in");
			} else {
				expect(text).toContain(` ${currency}) - `);
				expect(said).toContain(
					`The one cash hand uploaded was in USD: none in ${currency} has been, so how GTO Wizard reads these amounts isn't known.`,
				);
			}
			expect(exportCaveats(record, format).length).toBeGreaterThan(0);
		},
	);
	it.each(cases.filter(([, , written]) => !written))(
		"refuses %s as %s text with the exporter's message, and has no caveat for it",
		(currency, format) => {
			const record = inCurrency(currency);
			expect(() => EXPORT[format](record)).toThrow(
				`${SITES[format]} export does not support the currency ${currency}`,
			);
			// The page shows the message in place of the text, with no caveat.
			// It shows no GTO Wizard sentence either, because it shows those
			// only with text; `gtowTested` itself still answers for such a hand
			// and isn't asked here.
			expect(exportCaveats(record, format)).toEqual([]);
		},
	);
	it("says nothing of a currency in a play-money cash hand or a tournament", () => {
		const chips = gtowTested({ ...built, currency: "chips" }, "pokerstars");
		expect(chips).not.toContain("none in");
		expect(gtowTested(psMtt, "pokerstars")).not.toContain("none in");
	});
});

describe("exportCaveats", () => {
	it("says the files GTO Wizard imported come back line for line, written to their own site", () => {
		expect(kinds(exportCaveats(psCash, "pokerstars"))).toEqual(["original"]);
		expect(kinds(exportCaveats(psMtt, "pokerstars"))).toEqual(["original"]);
		expect(kinds(exportCaveats(ggMtt, "ggpoker"))).toEqual(["original"]);
		expect(exportPokerStars(psCash)).toBe(psGtowCash);
	});

	it("says when the text isn't the original history", () => {
		const dropOnly = one(deadBlindSittingOut, parsePokerStars);
		const dropped = exportCaveats(dropOnly, "pokerstars").find(
			(c) => c.kind === "notOriginal",
		);
		expect(dropped?.detail).toBe(
			"The text is written from the hand as the replayer holds it, so it can leave out lines the record doesn't keep, write other lines in its own form, or add lines.",
		);
		expect(exportPokerStars(dropOnly)).not.toContain("is sitting out");

		// Make a rewrite-only source from this repository hand's own export.
		const rewrittenText = exportPokerStars(psCash).replace(
			/^(Table ')([^']+)/m,
			"$1$2 edited",
		);
		if (!psCash.source) throw new Error("Expected imported PokerStars source");
		const rewriteOnly = {
			...psCash,
			source: { ...psCash.source, rawText: rewrittenText },
		};
		expect(exportPokerStars(rewriteOnly)).not.toContain(" edited'");
		expect(
			exportCaveats(rewriteOnly, "pokerstars").find(
				(c) => c.kind === "notOriginal",
			)?.detail,
		).toBe(dropped?.detail);

		// The hand in GGPoker's 2020 layout has lines the record doesn't keep.
		const hand = one(mttTotalPot, parseGGPoker);
		expect(exportGGPoker(hand)).not.toBe(hand.source?.rawText);
		const notOriginal = exportCaveats(hand, "ggpoker").find(
			(c) => c.kind === "notOriginal",
		);
		expect(notOriginal?.detail).toBe(dropped?.detail);
		// Nor is it said with names hidden.
		expect(
			kinds(exportCaveats(psCash, "pokerstars", { namesHidden: true })),
		).not.toContain("original");
	});

	it("says the hand number is made up, and why", () => {
		const [cross] = exportCaveats(ggCash, "pokerstars");
		expect(cross.kind).toBe("handNumber");
		expect(cross.detail).toContain(
			"A GGPoker hand has no PokerStars hand number",
		);
		const edited = exportCaveats(
			{ ...psCash, rake: psCash.rake + 1 },
			"pokerstars",
		);
		expect(edited[0].detail).toContain("changed since it was imported");
		const built = exportCaveats({ ...psCash, source: undefined }, "ggpoker");
		expect(built[0].detail).toContain("A hand built here");
		const hidden = exportCaveats(psCash, "pokerstars", { namesHidden: true });
		// The record isn't hidden here, so its number is kept, and nothing says
		// otherwise: the caveat is read from the text.
		expect(kinds(hidden)).toEqual([]);
	});

	it("names the made-up fields of an editor-built tournament hand", () => {
		const built = {
			...psMtt,
			source: undefined,
			tableName: undefined,
			tournament: psMtt.tournament && {
				...psMtt.tournament,
				id: "",
				name: "",
			},
		};
		const [number] = exportCaveats(built, "pokerstars");
		expect(number.detail).toBe(
			"A hand built here has no PokerStars hand number, so the text has a made-up one, a made-up time, a made-up tournament number and table name.",
		);
		const text = exportPokerStars(built, {
			playedAt: "2026-01-01T00:00:00.000Z",
		});
		expect(text).toMatch(/Tournament #\d+/);
		expect(text).toMatch(/Table '\d+ 1'/);
		expect(text).toContain("2026/01/01 00:00:00");
	});

	it("names the made-up fields of an editor-built cash hand", () => {
		const built = { ...psCash, source: undefined, tableName: undefined };
		const [number] = exportCaveats(built, "pokerstars");
		expect(number.detail).toBe(
			"A hand built here has no PokerStars hand number, so the text has a made-up one, a made-up time and table name.",
		);
		expect(
			exportPokerStars(built, { playedAt: "2026-01-01T00:00:00.000Z" }),
		).toContain("Table 'Replayer'");
	});

	it("says a PokerStars cash hand written as GGPoker text lists rake parts", () => {
		const hand = {
			...psCash,
			rake: 100,
			deductions: undefined,
		};
		const caveat = exportCaveats(hand, "ggpoker").find(
			(c) => c.kind === "crossSite",
		);
		expect(caveat?.detail).toContain(
			"the summary lists Jackpot, Bingo, Fortune and Tax at $0 beside the Rake; read back, these add four empty parts to the hand",
		);
		const text = exportGGPoker(hand);
		for (const part of ["Rake", "Jackpot", "Bingo", "Fortune", "Tax"])
			expect(text).toContain(part);
		const back = one(text, parseGGPoker);
		expect(back.deductions?.find((d) => d.kind === "rake")?.amount).toBe(100);
		expect(
			back.deductions
				?.filter((d) => d.kind !== "rake")
				.every((d) => d.amount === 0),
		).toBe(true);
	});

	it("says nothing of whole-dollar stakes, which PokerStars text writes as the site does (#36)", () => {
		// The cash file at twice its stakes: $1/$2.
		const whole = twice(psCash);
		expect([whole.sb, whole.bb]).toEqual([100, 200]);
		expect(exportPokerStars(whole)).toContain("($1/$2 USD)");
		expect(kinds(exportCaveats(whole, "pokerstars"))).toEqual([
			"handNumber",
			"notOriginal",
		]);
	});

	it("notes how the rake is split when a cash hand has side pots (#36, #43)", () => {
		const hand = one(sidePotRake, parseGGPoker);
		const ps = exportCaveats(hand, "pokerstars");
		expect(kinds(ps)).toEqual(["handNumber", "rakeSplit", "crossSite"]);
		expect(ps[1].issue).toBeUndefined();
		expect(ps[1].detail).toContain("7 of 10");
		// The exporter writes the pots as PokerStars would, so the caveat is real.
		expect(exportPokerStars(hand)).toContain("Main pot");
		const gg = exportCaveats(hand, "ggpoker");
		expect(kinds(gg)).toEqual(["rakeSplit", "original"]);
		expect(gg[0].issue).toBeUndefined();
		expect(gg[0].detail).toContain("45 of 50");
	});

	it("notes a hand written as the other site's text", () => {
		const caveat = exportCaveats(ggCash, "pokerstars").find(
			(c) => c.kind === "crossSite",
		);
		expect(caveat?.title).toBe("A GGPoker hand written as PokerStars text");
		// A cash table from another site gets a made-up name.
		expect(caveat?.detail).toContain("the table name is made up");
		expect(caveat?.detail).toContain("the rake is one figure");
		const tournament = exportCaveats(ggMtt, "pokerstars").find(
			(c) => c.kind === "crossSite",
		);
		expect(tournament?.detail).toContain(
			"the table is named as PokerStars names a tournament table",
		);
		expect(kinds(exportCaveats(psCash, "ggpoker"))).toEqual([
			"handNumber",
			"crossSite",
		]);
		// A hand from the editor has no site, so only its number is made up.
		expect(
			kinds(exportCaveats({ ...psCash, source: undefined }, "ggpoker")),
		).toEqual(["handNumber"]);
	});

	it("says nothing it can't work out for a record the rules refuse", () => {
		const broken = { ...psCash, actions: psCash.actions.slice(0, 3) };
		expect(() => gtowWarnings(broken, "pokerstars")).not.toThrow();
		expect(exportCaveats(broken, "pokerstars")).toEqual([]);
	});

	it("notes a buy-in that reads back differently from GGPoker text (#43)", () => {
		// A name with no dollar amount in it: GGPoker text reads the buy-in
		// from the name.
		const named = {
			...psMtt,
			tournament: psMtt.tournament && {
				...psMtt.tournament,
				name: "Sunday Special",
			},
		};
		const caveats = exportCaveats(named, "ggpoker");
		expect(kinds(caveats)).toEqual(["handNumber", "buyInFee", "crossSite"]);
		const caveat = caveats[1];
		expect(caveat.issue).toBeUndefined();
		expect(caveat.detail).toBe(
			"Read back, this text gives a buy-in of $0.00 where the hand has $11.00.",
		);
		// What the caveat says happens does happen.
		const back = one(exportGGPoker(named), parseGGPoker);
		expect(back.tournament?.buyIn).toBe(0);
		// A buy-in of several parts reads back whole (#43, R1), so nothing is said.
		expect(psMtt.tournament?.name).toBe("$10.00+$1.00 USD");
		expect(kinds(exportCaveats(psMtt, "ggpoker"))).not.toContain("buyInFee");
		expect(one(exportGGPoker(psMtt), parseGGPoker).tournament?.buyIn).toBe(
			1100,
		);
	});

	it("notes a tournament name PokerStars text can't carry, and what it reads back as", () => {
		// A play-money buy-in PokerStars writes is written as it is (#36).
		const hand = one(fppMtt, parsePokerStars);
		expect(hand.tournament?.name).toBe("1FPP");
		const text = exportPokerStars(hand);
		expect(text).toContain(", 1FPP Hold'em No Limit");
		expect(one(text, parsePokerStars).tournament?.name).toBe("1FPP");
		expect(kinds(exportCaveats(hand, "pokerstars"))).not.toContain(
			"tournamentName",
		);
		// The GGPoker tournament name, written as PokerStars text.
		const caveat = exportCaveats(ggMtt, "pokerstars").find(
			(c) => c.kind === "tournamentName",
		);
		expect(caveat?.detail).toContain(
			"so the text has the buy-in in its place, which reads back as “$5.50 USD”",
		);
		expect(caveat?.issue).toBeUndefined();
		const freeroll = {
			...ggMtt,
			tournament: ggMtt.tournament && {
				...ggMtt.tournament,
				name: "Daily Freeroll",
				buyIn: 0,
			},
		};
		const noBuyIn = exportCaveats(freeroll, "pokerstars").find(
			(c) => c.kind === "tournamentName",
		);
		expect(exportPokerStars(freeroll)).toContain(", Freeroll Hold'em No Limit");
		expect(noBuyIn?.detail).toContain("the text has “Freeroll” in its place");
		// GGPoker text has "Tournament" where a buy-in would be (review of
		// #81, N8): a name its header can't carry, with no buy-in.
		const spaced = {
			...ggMtt,
			tournament: ggMtt.tournament && {
				...ggMtt.tournament,
				name: " Spaced ",
				buyIn: 0,
			},
		};
		expect(exportGGPoker(spaced)).toContain(", Tournament Hold'em No Limit");
		expect(
			exportCaveats(spaced, "ggpoker").find((c) => c.kind === "tournamentName")
				?.detail,
		).toContain("the text has “Tournament” in its place");
		expect(kinds(exportCaveats(ggMtt, "ggpoker"))).not.toContain(
			"tournamentName",
		);
	});

	it("notes an EV Cashout the record can't keep (#43)", () => {
		const hand = one(evCashout, parseGGPoker);
		const caveat = exportCaveats(hand, "ggpoker").find(
			(c) => c.kind === "evCashout",
		);
		expect(caveat?.issue).toBe(74);
		expect(exportGGPoker(hand)).not.toContain("EV Cashout");
	});
});

describe("text from #89", () => {
	it("says a fold that shows its cards was never uploaded, for PokerStars text only", () => {
		// The GTO Wizard cash file with a fold that shows both cards.
		const text = psGtowCash.replace(
			"HRspike_Eli: folds \n",
			"HRspike_Eli: folds [7h 2c]\n",
		);
		expect(text).not.toBe(psGtowCash);
		const hand = one(text, parsePokerStars);
		expect(exportPokerStars(hand)).toContain("HRspike_Eli: folds [7h 2c]\n");
		const warnings = gtowWarnings(hand, "pokerstars");
		expect(kinds(warnings)).toEqual(["foldShows"]);
		expect(warnings[0].basis).toBe("unconfirmed");
		expect(warnings[0].detail).toContain("No hand with such a line");
		// GGPoker text writes the cards on a "shows" line, not on the fold.
		expect(exportGGPoker(hand)).not.toMatch(/folds \[/);
		expect(kinds(gtowWarnings(hand, "ggpoker"))).toEqual([]);
		// A fold that shows one card is a plain fold, and gets no warning.
		const plain = one(
			psGtowCash.replace("HRspike_Eli: folds \n", "HRspike_Eli: folds [7h]\n"),
			parsePokerStars,
		);
		expect(kinds(gtowWarnings(plain, "pokerstars"))).toEqual([]);
	});

	it("says the header adds a currency code the history's header doesn't have", () => {
		const hand = one(cash2008, parsePokerStars);
		const caveats = exportCaveats(hand, "pokerstars");
		expect(kinds(caveats)).toEqual(["currencyCode", "notOriginal"]);
		expect(caveats[0].title).toBe("The header adds the currency code USD");
		expect(caveats[0].detail).toContain("“USD”");
		// It is worked out from the text, so the page tags it "Known"; and the
		// header it writes, a code with the 2008 form of the time, is one
		// nobody uploaded (review of #94, R1 and R6).
		expect(caveats[0].basis).toBe("tested");
		expect(caveats[0].detail).toContain(
			"No header with a code and this hand's form of the time has been uploaded.",
		);
		// A play-money cash hand's stakes have no code and get none.
		// Every dollar amount as whole chips: "$0.10" is 10, "$25" is 2500.
		const play = one(
			cash2008.replace(/\$(\d+)(?:\.(\d{1,2}))?/g, (_, whole, cents = "") =>
				String(Number(whole) * 100 + Number(`${cents}00`.slice(0, 2))),
			),
			parsePokerStars,
		);
		expect(exportPokerStars(play).split("\n")[0]).toContain("(10/25)");
		expect(kinds(exportCaveats(play, "pokerstars"))).not.toContain(
			"currencyCode",
		);
		const euro = one(cash2008.replaceAll("$", "€"), parsePokerStars);
		expect(exportPokerStars(euro).split("\n")[0]).toContain(
			"(€0.10/€0.25 EUR)",
		);
		expect(exportCaveats(euro, "pokerstars")[0].title).toBe(
			"The header adds the currency code EUR",
		);
		// A header with the code, and the other site's text, get none.
		const coded = one(
			cash2008.replace("($0.10/$0.25)", "($0.10/$0.25 USD)"),
			parsePokerStars,
		);
		expect(kinds(exportCaveats(coded, "pokerstars"))).not.toContain(
			"currencyCode",
		);
		expect(kinds(exportCaveats(hand, "ggpoker"))).not.toContain("currencyCode");
	});

	it("reads a long header in linear time", () => {
		// Spaces after the hand number are read by the importer and then by
		// the caveat's look at the header; each size runs in the same run
		// (see `test/linear.ts`).
		const text = (n: number) =>
			cash2008.replace("#999000000801:", `#999000000801:${" ".repeat(n)}`);
		const texts = [text(25_000), text(100_000)] as const;
		expect(
			superlinear("a long 2008 header", texts, (t) =>
				exportCaveats(one(t, parsePokerStars), "pokerstars"),
			),
		).toBe(undefined);
		// Each size may run five times (see `test/linear.ts`), and CI's runner
		// is several times slower than a developer's Mac.
	}, 30_000);
});
