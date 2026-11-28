import { describe, expect, it } from "vitest";
import ggGtowMtt from "../../../docs/research/gtow/ggpoker_mtt_8max.txt?raw";
import psGtowCash from "../../../docs/research/gtow/pokerstars_cash_6max_3bet.txt?raw";
import psGtowMtt from "../../../docs/research/gtow/pokerstars_mtt_8max_bbante_allin.txt?raw";
import ggSampleCash from "../../../docs/research/samples/ggpoker_cash.txt?raw";
import { exportGGPoker, parseGGPoker } from "./ggpoker";
import evCashout from "./ggpoker/fixtures/ev_cashout.txt?raw";
import multiwayAllIn from "./ggpoker/fixtures/multiway_allin.txt?raw";
import sidePotRake from "./ggpoker/fixtures/side_pot_rake.txt?raw";
import { exportCaveats, gtowWarnings } from "./gtow";
import type { HandRecord } from "./hand";
import { exportPokerStars, parsePokerStars } from "./pokerstars";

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
		expect(gtowWarnings(psCash)).toEqual([]);
		expect(gtowWarnings(psMtt)).toEqual([]);
	});

	it("says an ante from every player imports, and that analysis is not confirmed", () => {
		const warnings = gtowWarnings(ggMtt);
		expect(kinds(warnings)).toEqual(["anteEach"]);
		expect(warnings[0].basis).toBe("tested");
		expect(warnings[0].detail).toContain("imports into GTO Wizard");
		expect(warnings[0].detail).toContain("not confirmed");
		expect(warnings[0].detail).not.toMatch(/doesn't parse/);
	});

	it("does not warn about a big blind ante", () => {
		expect(psMtt.anteType).toBe("bb");
		expect(kinds(gtowWarnings(psMtt))).not.toContain("anteEach");
	});

	it("warns when three or more players see the flop and play after it", () => {
		const hand = one(sidePotRake, parseGGPoker);
		const warnings = gtowWarnings(hand);
		expect(kinds(warnings)).toEqual(["multiway"]);
		expect(warnings[0].title).toBe("3 players see the flop");
		expect(warnings[0].basis).toBe("unconfirmed");
	});

	it("does not warn about a multiway pot whose betting ended before the flop", () => {
		const hand = one(multiwayAllIn, parseGGPoker);
		expect(kinds(gtowWarnings(hand))).not.toContain("multiway");
	});

	it("does not warn about a heads-up flop", () => {
		expect(kinds(gtowWarnings(ggCash))).not.toContain("multiway");
	});

	it("warns when the hero has no cards, and when there is no hero", () => {
		const noCards = {
			...psCash,
			seats: psCash.seats.map((s) =>
				s.seat === psCash.heroSeat ? { ...s, cards: undefined } : s,
			),
		};
		const a = gtowWarnings(noCards);
		expect(kinds(a)).toEqual(["noHero"]);
		expect(a[0].title).toBe("The hero has no cards");
		expect(a[0].basis).toBe("tested");

		const b = gtowWarnings({ ...psCash, heroSeat: undefined });
		expect(kinds(b)).toEqual(["noHero"]);
		expect(b[0].title).toBe("No hero");
	});

	it("warns about deep stacks, from the hero's effective stack", () => {
		// The hero has 100 BB; give everyone ten times as much.
		const deep = {
			...psCash,
			seats: psCash.seats.map((s) => ({ ...s, stack: s.stack * 10 })),
		};
		const warnings = gtowWarnings(deep);
		expect(kinds(warnings)).toEqual(["deepStack"]);
		expect(warnings[0].title).toBe("Deep stacks: 1,045 BB effective");
		expect(warnings[0].basis).toBe("unconfirmed");
		// Only the hero is deep: the effective stack is the biggest other one.
		const heroDeep = {
			...psCash,
			seats: psCash.seats.map((s) =>
				s.seat === psCash.heroSeat ? { ...s, stack: s.stack * 10 } : s,
			),
		};
		expect(kinds(gtowWarnings(heroDeep))).toEqual([]);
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
		const warnings = gtowWarnings(short);
		expect(kinds(warnings)).toEqual(["shortStack"]);
		expect(warnings[0].title).toBe("Short stacks: 8 BB effective");
		expect(warnings[0].basis).toBe("unconfirmed");
		// 10 BB is not short.
		const ten = {
			...short,
			seats: short.seats.map((s) => (s.seat === 1 ? { ...s, stack: 1000 } : s)),
		};
		expect(gtowWarnings(ten)).toEqual([]);
	});
});

describe("exportCaveats", () => {
	it("has none for the files GTO Wizard imported, written to their own site", () => {
		expect(exportCaveats(psCash, "pokerstars")).toEqual([]);
		expect(exportCaveats(psMtt, "pokerstars")).toEqual([]);
		expect(exportCaveats(ggMtt, "ggpoker")).toEqual([]);
	});

	it("notes whole-dollar stakes written with cents in PokerStars text (#36)", () => {
		// The cash file at twice its stakes: $1/$2.
		const whole = twice(psCash);
		expect([whole.sb, whole.bb]).toEqual([100, 200]);
		const [caveat] = exportCaveats(whole, "pokerstars");
		expect(caveat.kind).toBe("wholeStakes");
		expect(caveat.issue).toBe(36);
		expect(kinds(exportCaveats(whole, "ggpoker"))).not.toContain("wholeStakes");
	});

	it("notes the rake taken from the main pot when a cash hand has side pots (#36)", () => {
		const hand = one(sidePotRake, parseGGPoker);
		expect(kinds(exportCaveats(hand, "pokerstars"))).toEqual([
			"rakeMainPot",
			"crossSite",
		]);
		// The exporter writes it as PokerStars would, so the caveat is real.
		expect(exportPokerStars(hand)).toContain("Main pot");
		expect(exportCaveats(hand, "ggpoker")).toEqual([]);
	});

	it("notes a hand written as the other site's text", () => {
		const [caveat] = exportCaveats(ggCash, "pokerstars");
		expect(caveat.kind).toBe("crossSite");
		expect(caveat.title).toBe("A GGPoker hand written as PokerStars text");
		expect(caveat.detail).toContain("rake as one figure");
		expect(kinds(exportCaveats(psCash, "ggpoker"))).toEqual(["crossSite"]);
		// A hand from the editor has no site, so nothing to say.
		expect(exportCaveats({ ...psCash, source: undefined }, "ggpoker")).toEqual(
			[],
		);
	});

	it("says nothing it can't work out for a record the rules refuse", () => {
		const broken = { ...psCash, actions: psCash.actions.slice(0, 3) };
		expect(() => gtowWarnings(broken)).not.toThrow();
		expect(() => exportCaveats(broken, "pokerstars")).not.toThrow();
	});

	it("notes the buy-in's fee for a PokerStars tournament written as GGPoker (#43)", () => {
		const [caveat] = exportCaveats(psMtt, "ggpoker");
		expect(kinds(exportCaveats(psMtt, "ggpoker"))).toEqual([
			"buyInFee",
			"crossSite",
		]);
		expect(caveat.kind).toBe("buyInFee");
		expect(caveat.issue).toBe(43);
		// What the caveat says happens does happen.
		const back = one(exportGGPoker(psMtt), parseGGPoker);
		expect(back.tournament?.buyIn).toBeLessThan(psMtt.tournament?.buyIn ?? 0);
	});

	it("notes an EV Cashout the record can't keep (#43)", () => {
		const hand = one(evCashout, parseGGPoker);
		expect(kinds(exportCaveats(hand, "ggpoker"))).toContain("evCashout");
		expect(exportGGPoker(hand)).not.toContain("EV Cashout");
	});
});
