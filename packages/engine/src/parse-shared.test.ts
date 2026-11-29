import { describe, expect, it } from "vitest";
import type { Action, HandRecord } from "./hand";
import { awardsByCards } from "./parse-shared";
import { replay, validate } from "./rules";

// The bounds the winner check holds a shared pot to (#89, from the review of
// #87, R4 and R5). Records built here, with invented names and no rake.

const post = (seat: number, kind: "sb" | "bb", amount: number): Action => ({
	seat,
	street: "preflop",
	type: "post",
	kind,
	amount,
});

/**
 * Four seats at $0.01/$0.02: seats 4, 1 and 2 are all in for `stack` before
 * the flop and the big blind folds, so the pot is 3 × `stack` + 2.
 */
const allIn = (
	stack: number,
	cards: Record<number, [string, string]>,
	boards: Pick<HandRecord, "board" | "secondBoard">,
): HandRecord => ({
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 4,
	sb: 1,
	bb: 2,
	ante: 0,
	anteType: "none",
	currency: "USD",
	seats: [
		{ seat: 1, name: "Ana", stack, cards: cards[1] },
		{ seat: 2, name: "Bo", stack, cards: cards[2] },
		{ seat: 3, name: "Cy", stack: 100 },
		{ seat: 4, name: "Di", stack, cards: cards[4] },
	] as HandRecord["seats"],
	buttonSeat: 1,
	actions: [
		post(2, "sb", 1),
		post(3, "bb", 2),
		{ seat: 4, street: "preflop", type: "raise", amount: stack },
		{ seat: 1, street: "preflop", type: "call", amount: stack },
		{ seat: 2, street: "preflop", type: "call", amount: stack - 1 },
		{ seat: 3, street: "preflop", type: "fold" },
	],
	...boards,
	showdown: [
		{ seat: 4, type: "show" },
		{ seat: 1, type: "show" },
		{ seat: 2, type: "show" },
	],
	rake: 0,
});

const rangeOf = (hand: HandRecord) => {
	expect(validate(hand)).toEqual([]);
	const final = replay(hand).at(-1);
	if (!final) throw new Error("no states");
	return awardsByCards(hand, final)?.range;
};

describe("awardsByCards", () => {
	it("lets one sharer of a run twice take all the odd chips of the smaller half", () => {
		// A pot of 17 run twice, halves of 9 and 8, all three tie on both runs:
		// a royal flush on the first board, the ace-high flush on the second.
		// The run of 8 pays one of them 4 (2 and both odd chips), the run of 9
		// pays 3 each, so a sharer gets 5 to 7 in all, and that is the bound:
		// a seat is held to what one of the two ways round can pay it (#97,
		// item 9). Each run bounded on its own gave 4 to 8, one odd chip a run
		// wider than any payment (review of #94, R3).
		const hand = allIn(
			5,
			{ 1: ["2c", "3d"], 2: ["4c", "5d"], 4: ["6s", "7s"] },
			{
				board: { flop: ["Ah", "Kh", "Qh"], turn: "Jh", river: "Th" },
				secondBoard: { flop: ["Ah", "Kh", "Qh"], turn: "Jh", river: "9h" },
			},
		);
		expect(replay(hand).at(-1)?.pots).toEqual([
			{ amount: 17, eligible: [1, 2, 4] },
		]);
		expect(rangeOf(hand)).toEqual({ 1: [5, 7], 2: [5, 7], 4: [5, 7] });
	});

	it("lets either half of an odd pot run twice take the odd chip", () => {
		// A pot of 17, one winner on each run: seat 4's pair of Aces on the
		// first board, seat 1's three Queens on the second. Either may get 8 or 9.
		const hand = allIn(
			5,
			{ 1: ["Qc", "Qd"], 2: ["2c", "2d"], 4: ["Ac", "Kd"] },
			{
				board: { flop: ["Ah", "7s", "4d"], turn: "9c", river: "3h" },
				secondBoard: { flop: ["Ah", "7s", "4d"], turn: "Qs", river: "5c" },
			},
		);
		expect(rangeOf(hand)).toEqual({ 1: [8, 9], 4: [8, 9] });
	});

	it("gives an even pot shared by two no odd chip", () => {
		// A pot of 20 in one run, seats 4 and 1 tie: each gets exactly 10, so
		// 11 and 9 is refused.
		const hand = allIn(
			6,
			{ 1: ["Ac", "Td"], 2: ["2c", "3d"], 4: ["As", "Ts"] },
			{ board: { flop: ["Kd", "Qs", "Jh"], turn: "4c", river: "2h" } },
		);
		expect(replay(hand).at(-1)?.pots).toEqual([
			{ amount: 20, eligible: [1, 2, 4] },
		]);
		expect(rangeOf(hand)).toEqual({ 1: [10, 10], 4: [10, 10] });
	});
});
