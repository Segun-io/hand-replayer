import { describe, expect, it } from "vitest";
import type { Action, HandRecord, Street } from "./hand";
import { replay } from "./rules";
import {
	antesPerOrbit,
	CASH_CURRENCIES,
	currencyMark,
	formatAmount,
	formatRatio,
	stats,
} from "./stats";

const post = (
	seat: number,
	kind: "sb" | "bb" | "ante",
	amount: number,
): Action => ({ seat, kind, amount, type: "post", street: "preflop" });
const act = (
	street: Street,
	seat: number,
	type: "fold" | "check" | "call" | "raise" | "bet",
	amount = 0,
): Action =>
	type === "fold" || type === "check"
		? { seat, type, street }
		: { seat, type, amount, street };
const base = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	ante: 0,
	anteType: "none",
	rake: 0,
} as const;
const seats = (stacks: number[]) =>
	stacks.map((stack, i) => ({ seat: i + 1, name: `P${i + 1}`, stack }));

/** $0.50/$1 cash, 3-handed. Seat 1 is the button, 2 the SB, 3 the BB. */
const cash: HandRecord = {
	...base,
	tableSize: 3,
	sb: 50,
	bb: 100,
	currency: "USD",
	seats: seats([10000, 8000, 12000]),
	buttonSeat: 1,
	actions: [
		post(2, "sb", 50), // state 1
		post(3, "bb", 100), // state 2: seat 1 to act
		act("preflop", 1, "raise", 250), // state 3: seat 2 to act
		act("preflop", 2, "fold"), // state 4: seat 3 to act
		act("preflop", 3, "call", 150), // state 5; state 6 deals the flop
		act("flop", 3, "check"), // state 7: seat 1 to act
		act("flop", 1, "bet", 300), // state 8: seat 3 faces the bet
		act("flop", 3, "call", 300), // state 9
	],
	board: { flop: ["As", "7d", "2c"] },
};

/** MTT 100/200 with a 200 BB ante, 4-handed. Seat 1 button, 2 SB, 3 BB, 4 UTG. */
const mtt: HandRecord = {
	...base,
	tableSize: 4,
	sb: 100,
	bb: 200,
	ante: 200,
	anteType: "bb",
	currency: "chips",
	seats: seats([5000, 4000, 6000, 3000]),
	buttonSeat: 1,
	actions: [
		post(3, "ante", 200), // state 1
		post(2, "sb", 100), // state 2
		post(3, "bb", 200), // state 3: seat 4 to act
		act("preflop", 4, "raise", 3000), // state 4: seat 1 to act (UTG all in)
		act("preflop", 1, "fold"), // state 5
		act("preflop", 2, "fold"), // state 6: seat 3 to act
		act("preflop", 3, "call", 2800), // state 7; states 8–10 run out the board
	],
	board: { flop: ["Kh", "Kd", "5s"], turn: "9c", river: "2h" },
	tournament: {
		id: "1",
		name: "Test",
		buyIn: 1000,
		level: 5,
		playersLeft: 40,
		payouts: [],
	},
};

/** 5/10 chips, 4-handed, a short SB all in on the flop. Seat 1 button, 2 SB, 3 BB, 4 UTG. */
const multiway: HandRecord = {
	...base,
	tableSize: 4,
	sb: 5,
	bb: 10,
	currency: "chips",
	seats: seats([1000, 300, 1000, 1000]),
	buttonSeat: 1,
	actions: [
		post(2, "sb", 5), // state 1
		post(3, "bb", 10), // state 2
		act("preflop", 4, "raise", 30), // state 3
		act("preflop", 1, "call", 30), // state 4
		act("preflop", 2, "call", 25), // state 5
		act("preflop", 3, "call", 20), // state 6; state 7 deals the flop, seat 2 to act
		act("flop", 2, "bet", 270), // state 8: seat 3 faces the all-in
		act("flop", 3, "raise", 970), // state 9: seat 4 faces the all-in raise
		act("flop", 4, "call", 970), // state 10: seat 1 to act
		act("flop", 1, "fold"), // state 11; states 12–13 run out turn and river
	],
	board: { flop: ["Qs", "Jh", "4d"], turn: "3c", river: "8s" },
};

const at = (record: HandRecord, step: number) =>
	stats(replay(record), step, record);

describe("stats: cash hand", () => {
	it("button opening, facing only the big blind", () => {
		const s = at(cash, 2);
		// Pot: SB 50 + BB 100 = 150. Button owes 100.
		expect(s.pot).toEqual({ total: 150, main: 150, side: [] });
		// Pot odds: 100 ÷ (150 + 100) = 40%.
		expect(s.facing).toEqual({ toCall: 100, potOdds: 40, betPct: null });
		// Button 10,000 vs deepest opponent BB 12,000 → effective 10,000.
		expect(s.effectiveStack).toBe(10000);
		// Preflop SPR: depths 10,000 / 8,000 / 12,000, second largest 10,000 ÷ 150.
		expect(s.spr).toBeCloseTo(10000 / 150, 10);
		// Stacks behind: SB 7,950 = 79.5 BB, no M in a cash game.
		expect(s.stacks[1]).toEqual({ seat: 2, chips: 7950, bb: 79.5, m: null });
	});

	it("small blind facing the open raise", () => {
		const s = at(cash, 3);
		// Pot 150 + raise 250 = 400. SB has 50 in, owes 200.
		// Pot odds 200 ÷ 600 = 33.33%. The button called 100 (pot 250) and
		// raised 150 more: 150 ÷ 250 = 60%.
		expect(s.pot.total).toBe(400);
		expect(s.facing?.toCall).toBe(200);
		expect(s.facing?.potOdds).toBeCloseTo(100 / 3, 10);
		expect(s.facing?.betPct).toBeCloseTo(60, 10);
		// SB depth 8,000 vs max(10,000, 12,000) → 8,000.
		expect(s.effectiveStack).toBe(8000);
	});

	it("big blind facing a flop bet", () => {
		const s = at(cash, 8);
		// Flop pot: 250 + 250 + 50 = 550. Bet 300 → 850.
		// Pot odds 300 ÷ 1,150 = 26.09%. Bet size 300 ÷ 550 = 54.55%.
		expect(s.pot).toEqual({ total: 850, main: 850, side: [] });
		expect(s.facing?.toCall).toBe(300);
		expect(s.facing?.potOdds).toBeCloseTo((300 / 1150) * 100, 10);
		expect(s.facing?.betPct).toBeCloseTo((300 / 550) * 100, 10);
		// Flop SPR: button 9,750 and BB 11,750 at the flop, 9,750 ÷ 550 = 17.73.
		expect(s.spr).toBeCloseTo(9750 / 550, 10);
		// BB depth 11,750; button 9,450 behind + 300 in front = 9,750.
		expect(s.effectiveStack).toBe(9750);
		expect(s.effectiveStacks).toEqual([{ seats: [1, 3], amount: 9750 }]);
		// Button 9,450 behind = 94.5 BB.
		expect(s.stacks[0].bb).toBe(94.5);
	});

	it("has no actor and no facing figure once the hand is over", () => {
		const s = at(cash, 9);
		expect(s.effectiveStack).toBeNull();
		expect(s.facing).toBeNull();
		expect(s.pot.total).toBe(1150);
	});
});

describe("stats: MTT hand with a BB ante", () => {
	it("counts one BB ante per orbit for M", () => {
		// Orbit: SB 100 + BB 200 + one ante 200 = 500.
		expect(antesPerOrbit(mtt)).toBe(200);
		expect(antesPerOrbit({ ...mtt, anteType: "each", ante: 25 })).toBe(100);
		const s = at(mtt, 0);
		// Before posts: 5,000 ÷ 500 = 10, 4,000 ÷ 500 = 8, 6,000 ÷ 500 = 12, 3,000 ÷ 500 = 6.
		expect(s.stacks.map((p) => p.m)).toEqual([10, 8, 12, 6]);
	});

	it("UTG facing the big blind", () => {
		const s = at(mtt, 3);
		// Pot: dead ante 200 + SB 100 + BB 200 = 500. Pot odds 200 ÷ 700 = 28.57%.
		expect(s.pot.total).toBe(500);
		expect(s.facing?.toCall).toBe(200);
		expect(s.facing?.potOdds).toBeCloseTo((200 / 700) * 100, 10);
		expect(s.facing?.betPct).toBeNull();
		// BB has 6,000 − 400 = 5,600 behind: 28 BB. M stays at the
		// start-of-hand 6,000 ÷ 500 = 12.
		expect(s.stacks[2]).toEqual({ seat: 3, chips: 5600, bb: 28, m: 12 });
		// Preflop SPR: depths 5,000 / 4,000 / 5,800 / 3,000 → 5,000 ÷ 500 = 10.
		expect(s.spr).toBe(10);
		// UTG 3,000 vs deepest opponent → 3,000.
		expect(s.effectiveStack).toBe(3000);
	});

	it("big blind facing the all-in", () => {
		const s = at(mtt, 6);
		// Pot 500 + 3,000 = 3,500. BB has 200 in, owes 2,800.
		// Pot odds 2,800 ÷ 6,300 = 44.44%. UTG called 200 (pot 700) and
		// raised 2,800 more: 2,800 ÷ 700 = 400%.
		expect(s.pot.total).toBe(3500);
		expect(s.facing?.toCall).toBe(2800);
		expect(s.facing?.potOdds).toBeCloseTo((2800 / 6300) * 100, 10);
		expect(s.facing?.betPct).toBeCloseTo(400, 10);
		// BB depth 5,800 vs UTG 3,000 (SB and button folded) → 3,000.
		expect(s.effectiveStack).toBe(3000);
		expect(s.effectiveStacks).toEqual([{ seats: [3, 4], amount: 3000 }]);
	});

	it("river after the all-in", () => {
		const s = at(mtt, 10);
		// 200 dead + 100 SB + 3,000 + 3,000 = 6,300 in one pot.
		expect(s.pot).toEqual({ total: 6300, main: 6300, side: [] });
		// River SPR: UTG has 0 behind, so 0 ÷ 6,300 = 0.
		expect(s.spr).toBe(0);
		// BB has 2,800 behind: 14 BB. M is still the start-of-hand 12, and
		// UTG, now all in, still shows 3,000 ÷ 500 = 6.
		expect(s.stacks[2]).toEqual({ seat: 3, chips: 2800, bb: 14, m: 12 });
		expect(s.stacks[3].m).toBe(6);
	});
});

describe("stats: multiway hand with a side pot", () => {
	it("flop start", () => {
		const s = at(multiway, 7);
		// Four players put in 30 each: pot 120.
		expect(s.pot).toEqual({ total: 120, main: 120, side: [] });
		// Depths 970 / 270 / 970 / 970 → second largest 970 ÷ 120 = 8.08.
		expect(s.spr).toBeCloseTo(970 / 120, 10);
		// SB (270) to act vs deepest opponent 970 → 270.
		expect(s.effectiveStack).toBe(270);
		expect(s.effectiveStacks).toEqual([
			{ seats: [1, 2], amount: 270 },
			{ seats: [1, 3], amount: 970 },
			{ seats: [1, 4], amount: 970 },
			{ seats: [2, 3], amount: 270 },
			{ seats: [2, 4], amount: 270 },
			{ seats: [3, 4], amount: 970 },
		]);
		expect(s.facing).toBeNull();
	});

	it("big blind facing the short all-in", () => {
		const s = at(multiway, 8);
		// Pot 120 + 270 = 390. Pot odds 270 ÷ 660 = 40.91%. Bet 270 ÷ 120 = 225%.
		expect(s.pot.total).toBe(390);
		expect(s.facing?.toCall).toBe(270);
		expect(s.facing?.potOdds).toBeCloseTo((270 / 660) * 100, 10);
		expect(s.facing?.betPct).toBeCloseTo(225, 10);
		expect(s.effectiveStack).toBe(970);
	});

	it("UTG facing the all-in raise sees the side pot form", () => {
		const s = at(multiway, 9);
		// Main: 30 × 4 + 270 × 2 (SB, BB) = 660, everyone still eligible.
		// Side: BB's extra 700 above the SB's 300, which the SB can't win.
		expect(s.pot).toEqual({ total: 1360, main: 660, side: [700] });
		// Pot odds 970 ÷ (1,360 + 970) = 41.63%; UTG covers nobody's extra.
		// The BB called 270 (pot 660) and raised 700 more: 700 ÷ 660 = 106.06%.
		expect(s.facing?.toCall).toBe(970);
		expect(s.facing?.potOdds).toBeCloseTo((970 / 2330) * 100, 10);
		expect(s.facing?.betPct).toBeCloseTo((700 / 660) * 100, 10);
		// UTG depth 970 vs BB 0 behind + 970 in front → 970.
		expect(s.effectiveStack).toBe(970);
		// Flop SPR is unchanged within the street.
		expect(s.spr).toBeCloseTo(970 / 120, 10);
	});

	it("final pots after the call and fold", () => {
		const s = at(multiway, 13);
		// Main: 30 from the button + 300 × 3 = 930, for SB, BB and UTG.
		// Side: 700 × 2 = 1,400, for BB and UTG.
		expect(s.pot).toEqual({ total: 2330, main: 930, side: [1400] });
		// Only the button has chips left behind: 970 = 97 BB.
		expect(s.stacks.map((p) => p.bb)).toEqual([97, 0, 0, 0]);
		expect(s.effectiveStack).toBeNull();
	});

	it("rejects a step outside the hand", () => {
		expect(() => at(multiway, 14)).toThrow("No step 14 in this hand");
	});
});

/** Chips game builder for the short scenarios below. Seat 1 is the button. */
const hand = (
	blinds: [number, number],
	stacks: number[],
	actions: Action[],
	board: HandRecord["board"] = {},
): HandRecord => ({
	...base,
	tableSize: stacks.length,
	sb: blinds[0],
	bb: blinds[1],
	currency: "chips",
	seats: seats(stacks),
	buttonSeat: 1,
	actions,
	board,
});
const flopCards: HandRecord["board"] = { flop: ["2c", "7d", "9h"] };
/** Stats at the last step before the final action (a fold that ends the hand). */
const beforeLast = (r: HandRecord) => {
	const states = replay(r);
	return stats(states, states.length - 2, r);
};

describe("stats: pot odds when the caller is covered", () => {
	it("heads-up, a big stack shoves on a short big blind", () => {
		// Button (SB) 10,000 shoves over a 2,000 big blind. The big blind can
		// win 2,000 from the button plus their own 200: 1,800 ÷ 4,000 = 45%.
		const r = hand(
			[100, 200],
			[10000, 2000],
			[
				post(1, "sb", 100),
				post(2, "bb", 200),
				act("preflop", 1, "raise", 10000),
				act("preflop", 2, "fold"),
			],
		);
		const s = beforeLast(r);
		expect(s.facing?.toCall).toBe(1800);
		expect(s.facing?.potOdds).toBeCloseTo(45, 10);
	});

	it("flop bet larger than the caller's stack", () => {
		// Heads-up, limped to a 400 pot, the button bets 2,000 into a big
		// blind with 500 behind. Winnable: 400 + 500 from the bettor = 900.
		// Call 500: 500 ÷ 1,400 = 35.7% (the bet counted in full gives 17.9%).
		const r = hand(
			[100, 200],
			[10000, 700],
			[
				post(1, "sb", 100),
				post(2, "bb", 200),
				act("preflop", 1, "call", 100),
				act("preflop", 2, "check"),
				act("flop", 2, "check"),
				act("flop", 1, "bet", 2000),
				act("flop", 2, "fold"),
			],
			flopCards,
		);
		const s = beforeLast(r);
		expect(s.facing?.toCall).toBe(500);
		expect(s.facing?.potOdds).toBeCloseTo((500 / 1400) * 100, 10);
	});

	it("multiway: each opponent counts only up to what the caller can match", () => {
		// 100/200, button 10,000 shoves, SB calls all in for 1,000, BB has
		// 2,000. BB can win 2,000 from the button, 1,000 from the SB and
		// their own 200: 3,200. Call 1,800: 1,800 ÷ 5,000 = 36%.
		const r = hand(
			[100, 200],
			[10000, 1000, 2000],
			[
				post(2, "sb", 100),
				post(3, "bb", 200),
				act("preflop", 1, "raise", 10000),
				act("preflop", 2, "call", 900),
				act("preflop", 3, "fold"),
			],
			{ ...flopCards, turn: "Js", river: "Kc" },
		);
		const s = at(r, 4);
		expect(s.pot.total).toBe(11200);
		expect(s.facing?.toCall).toBe(1800);
		expect(s.facing?.potOdds).toBeCloseTo(36, 10);
	});

	it("multiway: an opponent who put in less than the caller can match counts in full", () => {
		// 100/200, button opens to 600, SB re-raises all in to 5,000. The BB
		// (1,000) can win 1,000 from the SB, the button's 600 and their own
		// 200: 1,800. Call 800: 800 ÷ 2,600 = 30.8%.
		const r = hand(
			[100, 200],
			[10000, 5000, 1000],
			[
				post(2, "sb", 100),
				post(3, "bb", 200),
				act("preflop", 1, "raise", 600),
				act("preflop", 2, "raise", 5000),
				act("preflop", 3, "fold"),
				act("preflop", 1, "fold"),
			],
		);
		const s = at(r, 4);
		expect(s.facing?.toCall).toBe(800);
		expect(s.facing?.potOdds).toBeCloseTo((800 / 2600) * 100, 10);
	});
});

describe("stats: bet size of a raise", () => {
	// Heads-up 100/200, limped to a 400 pot on the flop. The big blind acts first.
	const flop = (...actions: Action[]) =>
		hand(
			[100, 200],
			[20000, 20000],
			[
				post(1, "sb", 100),
				post(2, "bb", 200),
				act("preflop", 1, "call", 100),
				act("preflop", 2, "check"),
				...actions,
				act("flop", actions.length % 2 ? 1 : 2, "fold"),
			],
			flopCards,
		);
	const last = beforeLast;

	it("a pot-sized bet is 100%", () => {
		expect(last(flop(act("flop", 2, "bet", 400))).facing?.betPct).toBeCloseTo(
			100,
			10,
		);
	});

	it("a pot-sized raise is 100%", () => {
		// Bet 400 into 400, raise to 1,600: call 400 makes 1,200, raise 1,200 more.
		const r = flop(act("flop", 2, "bet", 400), act("flop", 1, "raise", 1600));
		expect(last(r).facing?.betPct).toBeCloseTo(100, 10);
	});

	it("a min-raise is a third of the pot after the call", () => {
		// Bet 400 into 400, raise to 800: 400 ÷ (800 + 400) = 33.3%.
		const r = flop(act("flop", 2, "bet", 400), act("flop", 1, "raise", 800));
		expect(last(r).facing?.betPct).toBeCloseTo(100 / 3, 10);
	});

	it("a re-raise counts the re-raiser's call", () => {
		// Bet 200 into 400, raise to 600, re-raise to 1,800. Before the
		// re-raise the pot is 1,200 and the re-raiser owes 400: 1,200 ÷ 1,600.
		const r = flop(
			act("flop", 2, "bet", 200),
			act("flop", 1, "raise", 600),
			act("flop", 2, "raise", 1800),
		);
		expect(last(r).facing?.betPct).toBeCloseTo(75, 10);
	});
});

describe("stats: bet size against a short all-in big blind", () => {
	it("is null after a fold lowers the bet to the all-in amount", () => {
		// 50/100, the big blind posts 60 all in, the button folds. The small
		// blind owes 10 and faces only the forced post.
		const r = hand(
			[50, 100],
			[1000, 1000, 60],
			[
				post(2, "sb", 50),
				post(3, "bb", 60),
				act("preflop", 1, "fold"),
				act("preflop", 2, "fold"),
			],
		);
		const s = at(r, 3);
		expect(s.facing?.toCall).toBe(10);
		expect(s.facing?.betPct).toBeNull();
	});
});

describe("formatAmount", () => {
	const usd = { currency: "USD", bb: 100 };
	const chips = { currency: "chips", bb: 200 };
	it("shows currency in major units", () => {
		expect(formatAmount(340, usd)).toBe("$3.40");
		expect(formatAmount(125000, usd)).toBe("$1,250.00");
		expect(formatAmount(-5, usd)).toBe("-$0.05");
		expect(formatAmount(1999, { currency: "EUR", bb: 2 })).toBe("€19.99");
		expect(formatAmount(340, { currency: "INR", bb: 2 })).toBe("3.40 INR");
	});
	it("shows chips with grouping", () => {
		expect(formatAmount(1250, chips)).toBe("1,250");
		expect(formatAmount(0, chips)).toBe("0");
	});
	it("shows big blinds for currency and chips", () => {
		expect(formatAmount(1250, usd, "bb")).toBe("12.5 BB");
		expect(formatAmount(2500, chips, "bb")).toBe("12.5 BB");
		expect(formatAmount(200, chips, "bb")).toBe("1 BB");
		expect(formatAmount(100, { currency: "chips", bb: 300 }, "bb")).toBe(
			"0.33 BB",
		);
	});
	it("never shows a negative zero", () => {
		expect(formatAmount(-1, { currency: "chips", bb: 1000 }, "bb")).toBe(
			"0 BB",
		);
		expect(formatAmount(-50, chips, "bb")).toBe("-0.25 BB");
	});
});

describe("formatRatio", () => {
	it("shows percentages and ratios to one decimal", () => {
		expect(formatRatio(100 / 3, "percent")).toBe("33.3%");
		expect(formatRatio(60, "percent")).toBe("60%");
		expect(formatRatio(970 / 120)).toBe("8.1");
		expect(formatRatio(12)).toBe("12");
		expect(formatRatio(1234.56)).toBe("1,234.6");
		expect(formatRatio(-0.01)).toBe("0");
		expect(formatRatio(null)).toBe("–");
	});
});

describe("formatAmount in each currency a cash game offers (#106)", () => {
	// How each is written: the sign before the amount, or the code after it.
	const written: Record<string, [string, string]> = {
		USD: ["$", ""],
		EUR: ["€", ""],
		GBP: ["£", ""],
		AUD: ["A$", ""],
		BRL: ["R$", ""],
		CAD: ["C$", ""],
		INR: ["", " INR"],
		MXN: ["MX$", ""],
		CHF: ["", " CHF"],
	};
	it("offers these currencies, in this order", () => {
		expect(CASH_CURRENCIES.map((c) => c.code)).toEqual(Object.keys(written));
	});
	it.each(Object.entries(written))("writes %s", (currency, [before, after]) => {
		const record = { currency, bb: 250 };
		const money = (text: string) => `${before}${text}${after}`;
		// Whole and fractional amounts, with grouping.
		expect(formatAmount(100000, record)).toBe(money("1,000.00"));
		expect(formatAmount(1234550, record)).toBe(money("12,345.50"));
		expect(formatAmount(5, record)).toBe(money("0.05"));
		// Zero, and a negative amount, whose sign comes first.
		expect(formatAmount(0, record)).toBe(money("0.00"));
		expect(formatAmount(-0, record)).toBe(money("0.00"));
		expect(formatAmount(-125, record)).toBe(`-${money("1.25")}`);
		// In big blinds the currency is not written at all.
		expect(formatAmount(1250, record, "bb")).toBe("5 BB");
		expect(formatAmount(375, record, "bb")).toBe("1.5 BB");
		expect(formatAmount(0, record, "bb")).toBe("0 BB");
		expect(formatAmount(-250, record, "bb")).toBe("-1 BB");
		// The mark the editor names it with is the one its amounts carry.
		expect(currencyMark(currency)).toEqual(
			before
				? { text: before, before: true }
				: { text: currency, before: false },
		);
	});
	it("writes a code it has no sign for after the amount, as before", () => {
		expect(formatAmount(340, { currency: "SEK", bb: 2 })).toBe("3.40 SEK");
		expect(formatAmount(-340, { currency: "SEK", bb: 2 })).toBe("-3.40 SEK");
	});
});
