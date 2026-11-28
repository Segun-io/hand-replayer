import type { Action, HandRecord } from "@hand-replayer/engine";
import { describe, expect, it } from "vitest";
import { headsUpCash, nineHanded, sidePotShowdown } from "./fixtures";
import { positionNames } from "./positions";

/** A table of `count` seats with the button on the last one. */
const table = (count: number, actions?: Action[]): HandRecord => ({
	...sidePotShowdown,
	tableSize: count,
	seats: Array.from({ length: count }, (_, i) => ({
		seat: i + 1,
		name: `P${i + 1}`,
		stack: 10000,
	})),
	buttonSeat: count,
	heroSeat: undefined,
	actions: actions ?? [
		{ seat: 1, street: "preflop", type: "post", kind: "sb", amount: 500 },
		{ seat: 2, street: "preflop", type: "post", kind: "bb", amount: 1000 },
	],
	showdown: undefined,
	notes: undefined,
});

describe("positionNames", () => {
	it("names a six-handed table", () => {
		expect(positionNames(sidePotShowdown)).toEqual({
			1: "UTG",
			2: "HJ",
			3: "CO",
			4: "BTN",
			5: "SB",
			6: "BB",
		});
	});

	it("names a nine-handed table", () => {
		expect(positionNames(nineHanded)).toEqual({
			1: "SB",
			2: "BB",
			3: "UTG",
			4: "UTG+1",
			5: "UTG+2",
			6: "LJ",
			7: "HJ",
			8: "CO",
			9: "BTN",
		});
	});

	it("names the button the small blind heads-up", () => {
		expect(positionNames(headsUpCash)).toEqual({ 1: "SB", 2: "BB" });
	});

	it.each([
		[3, ["SB", "BB", "BTN"]],
		[4, ["SB", "BB", "CO", "BTN"]],
		[5, ["SB", "BB", "UTG", "CO", "BTN"]],
		[7, ["SB", "BB", "UTG", "LJ", "HJ", "CO", "BTN"]],
		[8, ["SB", "BB", "UTG", "UTG+1", "LJ", "HJ", "CO", "BTN"]],
	])("names a table of %i", (count, names) => {
		expect(Object.values(positionNames(table(count)))).toEqual(names);
	});

	it("names the small blind's seat when it is all in for the ante", () => {
		// Seat 1 has only the ante, so it posts no small blind.
		const names = positionNames(
			table(6, [
				...[1, 2, 3, 4, 5, 6].map(
					(seat): Action => ({
						seat,
						street: "preflop",
						type: "post",
						kind: "ante",
						amount: 100,
					}),
				),
				{ seat: 2, street: "preflop", type: "post", kind: "bb", amount: 1000 },
			]),
		);
		expect(names).toEqual({
			1: "SB",
			2: "BB",
			3: "UTG",
			4: "HJ",
			5: "CO",
			6: "BTN",
		});
	});

	it("names nobody the small blind when it is dead", () => {
		// The seat after the button posts the big blind: no small blind this hand.
		const names = positionNames(
			table(4, [
				{ seat: 1, street: "preflop", type: "post", kind: "bb", amount: 1000 },
			]),
		);
		expect(names).toEqual({ 1: "BB", 2: "UTG", 3: "CO", 4: "BTN" });
	});

	it("names the blinds before anything is posted", () => {
		expect(positionNames(table(6, []))).toMatchObject({ 1: "SB", 2: "BB" });
		expect(positionNames({ ...headsUpCash, actions: [] })).toEqual({
			1: "SB",
			2: "BB",
		});
	});
});
