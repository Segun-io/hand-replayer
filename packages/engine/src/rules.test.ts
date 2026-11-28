import { describe, expect, it } from "vitest";
import {
	type Action,
	awardPots,
	type HandRecord,
	legalActions,
	migrate,
	replay,
	validate,
} from "./index";

const post = (
	seat: number,
	kind: "sb" | "bb" | "ante" | "straddle" | "dead" | "extraBb",
	amount: number,
): Action => ({ seat, kind, amount, type: "post", street: "preflop" });
const act = (
	seat: number,
	type: "fold" | "check" | "call" | "raise" | "bet",
	amount = 0,
): Action =>
	type === "fold" || type === "check"
		? { seat, type, street: "preflop" }
		: { seat, type, amount, street: "preflop" };
const hand = (
	stacks = [100, 100, 100],
	actions: Action[] = [post(2, "sb", 1), post(3, "bb", 2)],
): HandRecord => ({
	version: 1,
	schemaVersion: 1,
	game: "NLHE",
	tableSize: stacks.length,
	sb: 1,
	bb: 2,
	ante: 0,
	anteType: "none",
	currency: "chips",
	seats: stacks.map((stack, i) => ({ seat: i + 1, name: `P${i + 1}`, stack })),
	buttonSeat: 1,
	actions,
	board: {},
	rake: 0,
});
const last = (h: HandRecord) => {
	expect(validate(h)).toEqual([]);
	const states = replay(h);
	return states[states.length - 1];
};
describe("rules", () => {
	it.each(["none", "each", "bb"] as const)(
		"posts blinds and %s antes",
		(anteType) => {
			const ante = anteType === "none" ? 0 : 1;
			const antes =
				anteType === "each"
					? [post(1, "ante", 1), post(2, "ante", 1), post(3, "ante", 1)]
					: anteType === "bb"
						? [post(3, "ante", 1)]
						: [];
			const s = last({
				...hand(),
				ante,
				anteType,
				actions: [...antes, ...hand().actions],
			});
			expect(s.pots.reduce((n, p) => n + p.amount, 0)).toBe(
				3 + (anteType === "each" ? 3 : ante),
			);
			expect(s.toAct).toBe(1);
		},
	);
	it("R1: live bets form one pot while players can still act", () => {
		const h = hand();
		expect(
			last({ ...h, actions: [...h.actions, act(1, "raise", 6)] }).pots,
		).toEqual([{ amount: 9, eligible: [1, 2, 3] }]);
	});
	it("R2: a big blind may fold instead of checking", () => {
		const h = hand();
		expect(
			last({
				...h,
				actions: [
					...h.actions,
					act(1, "call", 2),
					act(2, "call", 1),
					act(3, "fold"),
				],
			}).players[2].folded,
		).toBe(true);
	});
	it("R3: dead button and recorded big blind without small blind", () => {
		const h = hand([100, 100, 100, 100], [post(4, "bb", 2)]);
		expect(
			last({ ...h, buttonSeat: 2, seats: h.seats.filter((p) => p.seat !== 2) })
				.toAct,
		).toBe(1);
	});
	it("R4: short big blind can post reduced ante before full blind", () => {
		const h = hand(
			[100, 100, 3],
			[post(3, "ante", 1), post(2, "sb", 1), post(3, "bb", 2)],
		);
		expect(last({ ...h, ante: 2, anteType: "bb" }).players[2]).toMatchObject({
			bet: 2,
			stack: 0,
			allIn: true,
		});
	});
	it("R3: additional live and dead cash posts do not move action order", () => {
		const h = hand(
			[100, 100, 100, 100],
			[
				post(4, "extraBb", 2),
				post(4, "dead", 1),
				post(2, "sb", 1),
				post(3, "bb", 2),
			],
		);
		const s = last(h);
		expect(s.toAct).toBe(4);
		expect(s.players[3]).toMatchObject({ bet: 2, stack: 97 });
		expect(s.pots).toEqual([{ amount: 6, eligible: [1, 2, 3, 4] }]);
	});
	it.each([
		[1, 2],
		[2, 1],
	])("R4: recorded ante %i and blind %i", (ante, bb) => {
		const h = hand(
			[100, 100, 3],
			[post(3, "ante", ante), post(2, "sb", 1), post(3, "bb", bb)],
		);
		expect(last({ ...h, ante: 2, anteType: "bb" }).players[2]).toMatchObject({
			bet: bb,
			allIn: true,
		});
	});
	it("R1: players yet to act remain eligible above a short all-in", () => {
		const h = hand([3, 100, 100, 100]);
		const s = last({
			...h,
			actions: [...h.actions, act(4, "raise", 6), act(1, "call", 3)],
		});
		expect(s.toAct).toBe(2);
		expect(s.pots).toEqual([
			{ amount: 9, eligible: [1, 2, 3, 4] },
			{ amount: 3, eligible: [2, 3, 4] },
		]);
	});
	it("straddle sets action order and min raise", () => {
		const s = last({
			...hand(),
			straddle: 4,
			actions: [...hand().actions, post(1, "straddle", 4)],
		});
		expect(s.toAct).toBe(2);
		expect(legalActions(s)).toContainEqual({ type: "raise", min: 8, max: 100 });
	});
	it("heads up button posts small blind and acts first preflop, last postflop", () => {
		const h = hand([100, 100], [post(1, "sb", 1), post(2, "bb", 2)]);
		expect(last(h).toAct).toBe(1);
		expect(
			last({
				...h,
				actions: [...h.actions, act(1, "call", 1), act(2, "check")],
				board: { flop: ["Ac", "Kd", "2h"] },
			}).toAct,
		).toBe(2);
	});
	it("min raise increases with full raise", () => {
		const h = hand();
		const s = last({ ...h, actions: [...h.actions, act(1, "raise", 6)] });
		expect(legalActions(s)).toContainEqual({
			type: "raise",
			min: 10,
			max: 100,
		});
	});
	it("short all-in does not reopen betting", () => {
		const h = hand([100, 7, 100]);
		const s = last({
			...h,
			actions: [
				...h.actions,
				act(1, "raise", 6),
				act(2, "raise", 7),
				act(3, "call", 5),
			],
		});
		expect(s.toAct).toBe(1);
		expect(legalActions(s)).toEqual([
			{ type: "fold" },
			{ type: "call", min: 1, max: 1 },
		]);
	});
	it("two all-ins and a covering caller create main and side pots", () => {
		const h = hand([10, 20, 30]);
		const s = last({
			...h,
			actions: [
				...h.actions,
				act(1, "raise", 10),
				act(2, "raise", 20),
				act(3, "call", 18),
			],
		});
		expect(s.pots).toEqual([
			{ amount: 30, eligible: [1, 2, 3] },
			{ amount: 20, eligible: [2, 3] },
		]);
		expect(awardPots(s, { rank: (seat) => 4 - seat })).toEqual({
			1: 30,
			2: 20,
			3: 0,
		});
	});
	it("three all-ins with two side pots and a fourth covering player", () => {
		const h = hand([30, 10, 20, 40]);
		const s = last({
			...h,
			actions: [
				...h.actions,
				act(4, "raise", 30),
				act(1, "call", 30),
				act(2, "call", 9),
				act(3, "call", 18),
			],
		});
		expect(s.pots).toEqual([
			{ amount: 40, eligible: [1, 2, 3, 4] },
			{ amount: 30, eligible: [1, 3, 4] },
			{ amount: 20, eligible: [1, 4] },
		]);
		expect(awardPots(s, { rank: (seat) => 5 - seat })).toEqual({
			1: 90,
			2: 0,
			3: 0,
			4: 0,
		});
	});
	it("odd chip goes left of button", () => {
		const h = hand();
		const s = last({
			...h,
			ante: 1,
			anteType: "each",
			actions: [
				post(1, "ante", 1),
				post(2, "ante", 1),
				post(3, "ante", 1),
				...h.actions,
				act(1, "call", 2),
				act(2, "fold"),
				act(3, "check"),
			],
		});
		expect(awardPots(s, { rank: () => 1, rake: 1 })).toEqual({
			1: 3,
			2: 0,
			3: 4,
		});
	});
	it("fold to big blind", () => {
		const h = hand();
		const s = last({
			...h,
			actions: [...h.actions, act(1, "fold"), act(2, "fold")],
		});
		expect(s.toAct).toBeNull();
		expect(awardPots(s, { rank: () => 0 })).toEqual({ 1: 0, 2: 0, 3: 2 });
		expect(s.players[2].stack).toBe(99);
	});
	it("BB ante is dead money shared by all eligible players", () => {
		const h = hand([10, 20, 30]);
		const s = last({
			...h,
			ante: 4,
			anteType: "bb",
			actions: [
				post(3, "ante", 4),
				...h.actions,
				act(1, "raise", 10),
				act(2, "raise", 20),
				act(3, "call", 18),
			],
		});
		expect(s.pots).toEqual([
			{ amount: 34, eligible: [1, 2, 3] },
			{ amount: 20, eligible: [2, 3] },
		]);
	});
	it("accepts a common flop on two runs but rejects repeated runout cards", () => {
		const h = hand();
		const board = {
			flop: ["Ac", "Kd", "2h"] as const,
			turn: "3c" as const,
			river: "4c" as const,
		};
		const actions = [
			...h.actions,
			act(1, "raise", 100),
			act(2, "call", 99),
			act(3, "call", 98),
		];
		const record = {
			...h,
			actions,
			board,
			secondBoard: { ...board, turn: "5c" as const, river: "6c" as const },
		};
		expect(validate(record)).toEqual([]);
		expect(
			validate({
				...record,
				secondBoard: { ...record.secondBoard, river: "4c" },
			}),
		).not.toEqual([]);
		const s = last(record);
		expect(
			awardPots(s, { rank: (seat) => seat, secondRank: (seat) => -seat }),
		).toEqual({ 1: 150, 2: 0, 3: 150 });
	});
	it("round trips JSON and migrates v1", () => {
		const h = hand();
		expect(migrate(JSON.parse(JSON.stringify(h)))).toEqual(h);
	});
	const h = hand();
	it.each([
		[
			"out of turn",
			{ ...h, actions: [...h.actions, act(2, "fold")] },
			"actions.2",
			"Acting out of turn",
		],
		[
			"over stack",
			{ ...h, actions: [...h.actions, act(1, "raise", 101)] },
			"actions.2",
			"Illegal amount",
		],
		[
			"illegal check",
			{ ...h, actions: [...h.actions, act(1, "check")] },
			"actions.2",
			"Illegal action",
		],
		[
			"underraise",
			{ ...h, actions: [...h.actions, act(1, "raise", 3)] },
			"actions.2",
			"Illegal amount",
		],
		[
			"fractional amount",
			{ ...h, actions: [...h.actions, act(1, "raise", 4.5)] },
			"actions.2.amount",
			"Expected positive integer amount",
		],
		[
			"duplicate card",
			{ ...h, board: { flop: ["Ac", "Ac", "Kh"] } },
			"board.flop",
			"Duplicate card",
		],
		[
			"missing posts",
			{ ...h, actions: [act(1, "fold")] },
			"actions.0",
			"Missing forced posts",
		],
	])("rejects %s", (_, bad, path, reason) => {
		expect(validate(bad)).toEqual([{ path, reason }]);
	});
});
