import { describe, expect, it } from "vitest";
import type { Action, HandRecord, Street } from "./hand";
import { replay } from "./rules";
import { antesPerOrbit, formatAmount, stats } from "./stats";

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
	version: 1,
	schemaVersion: 1,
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

const at = (record: HandRecord, step: number) => {
	const states = replay(record);
	return stats(states[step], record, states);
};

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
		// Pot odds 200 ÷ 600 = 33.33%. Raise added 250 to a 150 pot = 166.67%.
		expect(s.pot.total).toBe(400);
		expect(s.facing?.toCall).toBe(200);
		expect(s.facing?.potOdds).toBeCloseTo(100 / 3, 10);
		expect(s.facing?.betPct).toBeCloseTo((250 / 150) * 100, 10);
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
		// BB has 6,000 − 400 = 5,600 behind: 28 BB, M 5,600 ÷ 500 = 11.2.
		expect(s.stacks[2]).toEqual({ seat: 3, chips: 5600, bb: 28, m: 11.2 });
		// Preflop SPR: depths 5,000 / 4,000 / 5,800 / 3,000 → 5,000 ÷ 500 = 10.
		expect(s.spr).toBe(10);
		// UTG 3,000 vs deepest opponent → 3,000.
		expect(s.effectiveStack).toBe(3000);
	});

	it("big blind facing the all-in", () => {
		const s = at(mtt, 6);
		// Pot 500 + 3,000 = 3,500. BB has 200 in, owes 2,800.
		// Pot odds 2,800 ÷ 6,300 = 44.44%. The shove added 3,000 to 500 = 600%.
		expect(s.pot.total).toBe(3500);
		expect(s.facing?.toCall).toBe(2800);
		expect(s.facing?.potOdds).toBeCloseTo((2800 / 6300) * 100, 10);
		expect(s.facing?.betPct).toBeCloseTo(600, 10);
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
		// BB has 2,800 behind: 14 BB, M 5.6.
		expect(s.stacks[2]).toEqual({ seat: 3, chips: 2800, bb: 14, m: 5.6 });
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
		// Pot odds 970 ÷ (1,360 + 970) = 41.63%. Raise added 970 to 390 = 248.72%.
		expect(s.facing?.toCall).toBe(970);
		expect(s.facing?.potOdds).toBeCloseTo((970 / 2330) * 100, 10);
		expect(s.facing?.betPct).toBeCloseTo((970 / 390) * 100, 10);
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

	it("accepts a state from a separate replay", () => {
		const state = replay(multiway)[9];
		expect(stats(state, multiway).pot.side).toEqual([700]);
		expect(() => stats({ ...state, street: "river" }, multiway)).toThrow(
			"State is not a step of this hand",
		);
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
});
