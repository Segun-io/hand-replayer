import { describe, expect, it } from "vitest";
import pins from "./fingerprint.pins.json";
import { parseGGPoker } from "./ggpoker";
import multiwayAllIn from "./ggpoker/fixtures/multiway_allin.txt?raw";
import ggRunItTwice from "./ggpoker/fixtures/run_it_twice.txt?raw";
import sidePotRake from "./ggpoker/fixtures/side_pot_rake.txt?raw";
import {
	type Action,
	awardPots,
	type HandRecord,
	legalActions,
	migrate,
	replay,
	validate,
} from "./index";
import { parsePokerStars } from "./pokerstars";
import allInSittingOut from "./pokerstars/fixtures/ante_allin_sitting_out_folds.txt?raw";
import sidePots3Way from "./pokerstars/fixtures/side_pots_3way_allin.txt?raw";
import uncalledBet from "./pokerstars/fixtures/uncalled_bet.txt?raw";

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
	version: 2,
	schemaVersion: 2,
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
	it("refuses an amount on an all-in sitting-out player's fold", () => {
		const record = parsePokerStars(allInSittingOut).hands[0];
		expect(validate(record)).toEqual([]);
		const strayAmount = {
			...record,
			actions: record.actions.map((action, i) =>
				i === 16 ? { ...action, amount: 5 } : action,
			),
		};
		expect(validate(strayAmount)).toEqual([
			{ path: "actions.16", reason: "A fold cannot have an amount" },
		]);
		// `main` accepted it for saving, so a stored hand may hold one: it still
		// replays as the same hand without it (review of #68, R3).
		expect(replay(strayAmount)).toEqual(replay(record));
	});

	it("still replays the pinned record with a stray amount on an all-in sitting-out fold", () => {
		const pin = (pins as { label: string; record: HandRecord }[]).find(
			(p) => p.label === "stray amount on an all-in sitting-out fold",
		);
		const record = pin?.record as HandRecord;
		const fold = record.actions.findIndex(
			(a) => a.type === "fold" && "amount" in a,
		);
		expect(fold).toBeGreaterThan(0);
		expect(validate(record)).toEqual([
			{ path: `actions.${fold}`, reason: "A fold cannot have an amount" },
		]);
		const without = {
			...record,
			actions: record.actions.map((a, i) =>
				i === fold ? { type: a.type, street: a.street, seat: a.seat } : a,
			),
		} as HandRecord;
		expect(validate(without)).toEqual([]);
		expect(replay(record)).toEqual(replay(without));
	});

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
		// Button seat 2 and the small blind seat 3 are both empty.
		const h = hand([100, 100, 100, 100, 100], [post(4, "bb", 2)]);
		expect(
			last({
				...h,
				buttonSeat: 2,
				seats: h.seats.filter((p) => p.seat !== 2 && p.seat !== 3),
			}).toAct,
		).toBe(5);
	});
	it.each([
		[
			"reversed blinds",
			hand([100, 100, 100], [post(3, "sb", 1), post(2, "bb", 2)]),
			"actions.0",
			"Incorrect small blind position",
		],
		[
			"same seat blinds",
			hand([100, 100, 100], [post(2, "sb", 1), post(2, "bb", 2)]),
			"actions.1",
			"Incorrect big blind position",
		],
		[
			"skipped big blind",
			hand([100, 100, 100, 100], [post(2, "sb", 1), post(4, "bb", 2)]),
			"actions.1",
			"Incorrect big blind position",
		],
		[
			"button small blind multiway",
			hand([100, 100, 100], [post(1, "sb", 1), post(2, "bb", 2)]),
			"actions.0",
			"Incorrect small blind position",
		],
		[
			"reversed heads-up blinds",
			hand([100, 100], [post(2, "sb", 1), post(1, "bb", 2)]),
			"actions.0",
			"Incorrect small blind position",
		],
		[
			"extra big blind on big blind",
			hand([100, 100, 100], [...hand().actions, post(3, "extraBb", 2)]),
			"actions.2",
			"Extra post on forced blind or straddle seat",
		],
		// A small blind straddle is allowed (#42), but the post is what it adds
		// to the blind: 4 on top of the 1 makes 5, not the straddle of 4.
		[
			"small blind straddle that adds the whole straddle to the blind",
			{
				...hand(),
				straddle: 4,
				actions: [...hand().actions, post(2, "straddle", 4)],
			},
			"actions.2",
			"Incorrect forced post amount",
		],
		[
			"heads-up straddle",
			{
				...hand([100, 100], [post(1, "sb", 1), post(2, "bb", 2)]),
				straddle: 4,
				actions: [post(1, "sb", 1), post(2, "bb", 2), post(1, "straddle", 3)],
			},
			"actions.2",
			"Incorrect straddle position",
		],
		[
			"straddle with no big blind",
			{
				...hand([100, 100, 100], [post(2, "sb", 1), post(3, "straddle", 4)]),
				straddle: 4,
			},
			"actions.1",
			"Incorrect straddle position",
		],
		[
			"straddle when the record has no straddle",
			hand([100, 100, 100], [...hand().actions, post(1, "straddle", 4)]),
			"actions.2",
			"Incorrect forced post amount",
		],
		[
			"re-straddle that is not twice the bet",
			{
				...hand([100, 100, 100, 100]),
				straddle: 4,
				actions: [
					...hand().actions,
					post(4, "straddle", 4),
					post(1, "straddle", 6),
				],
			},
			"actions.3",
			"Incorrect forced post amount",
		],
		[
			"short first straddle that is not all in",
			{
				...hand([100, 100, 100, 100]),
				straddle: 4,
				actions: [...hand().actions, post(4, "straddle", 3)],
			},
			"actions.2",
			"Incorrect forced post amount",
		],
		[
			"first straddle above the record's straddle, even all in",
			{
				...hand([100, 100, 100, 6]),
				straddle: 4,
				actions: [...hand().actions, post(4, "straddle", 6)],
			},
			"actions.2",
			"Incorrect forced post amount",
		],
		// A later straddle all in for no more than the bet to call is a call,
		// not a straddle: it can't raise the bet to call or move the action.
		[
			"later straddle all in for less than the bet to call",
			{
				...hand([100, 100, 100, 1, 100]),
				straddle: 4,
				actions: [
					...hand().actions,
					post(5, "straddle", 4),
					post(4, "straddle", 1),
				],
			},
			"actions.3",
			"Incorrect forced post amount",
		],
		[
			"later straddle all in for exactly the bet to call",
			{
				...hand([100, 100, 100, 4, 100]),
				straddle: 4,
				actions: [
					...hand().actions,
					post(5, "straddle", 4),
					post(4, "straddle", 4),
				],
			},
			"actions.3",
			"Incorrect forced post amount",
		],
		[
			"big blind re-straddle all in for no more than the bet to call",
			{
				...hand([100, 100, 4, 100]),
				straddle: 4,
				actions: [
					...hand().actions,
					post(4, "straddle", 4),
					post(3, "straddle", 2),
				],
			},
			"actions.3",
			"Incorrect forced post amount",
		],
		[
			"later straddle of the full level from a seat that doesn't have it",
			{
				...hand([100, 100, 100, 100, 5]),
				straddle: 4,
				actions: [
					...hand().actions,
					post(4, "straddle", 4),
					post(5, "straddle", 8),
				],
			},
			"actions.3",
			"Incorrect forced post amount",
		],
		// A first straddle from a seat other than the one after the big blind
		// that leaves the seat's bet no higher than the big blind doesn't
		// raise: it is a short call made out of turn, and read as a straddle
		// it leaves chips in a pot nobody can win.
		[
			"button first straddle all in below the small blind",
			{
				...hand([1, 100, 100, 100]),
				sb: 2,
				bb: 4,
				straddle: 8,
				actions: [
					post(2, "sb", 2),
					post(3, "bb", 4),
					post(1, "straddle", 1),
					act(2, "fold"),
					act(3, "fold"),
					act(4, "fold"),
				],
			},
			"actions.2",
			"Incorrect forced post amount",
		],
		[
			"button first straddle all in for exactly the big blind",
			{
				...hand([2, 100, 100, 100]),
				straddle: 4,
				actions: [...hand().actions, post(1, "straddle", 2)],
			},
			"actions.2",
			"Incorrect forced post amount",
		],
		[
			"small blind first straddle all in below an extra big blind",
			{
				...hand([100, 3, 100, 100]),
				sb: 2,
				bb: 4,
				straddle: 8,
				actions: [
					post(2, "sb", 2),
					post(3, "bb", 4),
					post(4, "extraBb", 4),
					post(2, "straddle", 1),
					act(3, "fold"),
					act(4, "fold"),
					act(1, "fold"),
				],
			},
			"actions.3",
			"Incorrect forced post amount",
		],
		[
			"small blind first straddle all in for exactly the big blind",
			{
				...hand([100, 2, 100, 100]),
				straddle: 4,
				actions: [...hand().actions, post(2, "straddle", 1)],
			},
			"actions.2",
			"Incorrect forced post amount",
		],
		[
			"second straddler who also posted an extra blind",
			{
				...hand([100, 100, 100, 100, 100]),
				straddle: 4,
				actions: [
					...hand().actions,
					post(4, "straddle", 4),
					post(5, "extraBb", 2),
					post(5, "straddle", 6),
				],
			},
			"actions.3",
			"Extra post on forced blind or straddle seat",
		],
		[
			"two small blinds",
			hand([100, 100, 100], [...hand().actions, post(1, "sb", 1)]),
			"actions.0",
			"Incorrect forced post",
		],
		[
			"dead small blind with a deep first seat and BB on the second",
			hand([100, 100, 100], [post(3, "bb", 2)]),
			"actions.0",
			"Incorrect big blind position",
		],
		[
			"BB on the second seat when a bb ante cannot exhaust the first",
			{
				...hand([100, 1, 100], [post(3, "ante", 1), post(3, "bb", 2)]),
				ante: 1,
				anteType: "bb" as const,
			},
			"actions.1",
			"Incorrect big blind position",
		],
		[
			"BB on the second seat when the first seat's each ante is partial",
			{
				...hand(
					[100, 5, 100],
					[
						post(1, "ante", 1),
						post(2, "ante", 1),
						post(3, "ante", 1),
						post(3, "bb", 2),
					],
				),
				ante: 1,
				anteType: "each" as const,
			},
			"actions.3",
			"Incorrect big blind position",
		],
		[
			"dead small blind skips two seats",
			hand([100, 100, 100, 100], [post(4, "bb", 2)]),
			"actions.0",
			"Incorrect big blind position",
		],
		[
			"oversized dead money",
			hand([100, 100, 100, 100], [...hand().actions, post(4, "dead", 50)]),
			"actions.2",
			"Incorrect forced post amount",
		],
		[
			"arbitrary short BB ante split",
			{
				...hand(
					[1000, 1000, 150],
					[post(3, "ante", 75), post(2, "sb", 50), post(3, "bb", 75)],
				),
				sb: 50,
				bb: 100,
				ante: 100,
				anteType: "bb" as const,
			},
			"actions.2",
			"Incorrect forced post amount",
		],
	])("R7/R8: rejects %s", (_, bad, path, reason) => {
		expect(validate(bad)).toEqual([{ path, reason }]);
	});
	it("R7: dead button with both blinds", () => {
		const h = hand([100, 100, 100, 100], [post(3, "sb", 1), post(4, "bb", 2)]);
		const s = last({
			...h,
			buttonSeat: 2,
			seats: h.seats.filter((p) => p.seat !== 2),
		});
		expect(s.toAct).toBe(1);
		expect(s.pots).toEqual([{ amount: 3, eligible: [1, 3, 4] }]);
	});
	it("R7: dead small blind with BB on the first dealt-in seat", () => {
		const s = last(hand([100, 100, 100], [post(2, "bb", 2)]));
		expect(s.toAct).toBe(3);
		expect(s.pots).toEqual([{ amount: 2, eligible: [1, 2, 3] }]);
	});
	it("R9: BB on the second seat when an each ante put the first seat all in", () => {
		const s = last({
			...hand(
				[100, 1, 100],
				[
					post(1, "ante", 1),
					post(2, "ante", 1),
					post(3, "ante", 1),
					post(3, "bb", 2),
				],
			),
			ante: 1,
			anteType: "each",
		});
		expect(s.players[1]).toMatchObject({ stack: 0, allIn: true });
		expect(s.toAct).toBe(1);
		expect(s.pots.reduce((n, p) => n + p.amount, 0)).toBe(5);
	});
	it("R8: a short dead post is capped by remaining stack", () => {
		const s = last({
			...hand(
				[100, 100, 100, 3],
				[post(2, "sb", 2), post(3, "bb", 4), post(4, "dead", 3)],
			),
			sb: 2,
			bb: 4,
		});
		expect(s.players[3]).toMatchObject({ stack: 0, bet: 0, allIn: true });
		expect(s.pots.reduce((n, p) => n + p.amount, 0)).toBe(9);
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
	// GGPoker deals straddles from any seat and lets players re-straddle (#42).
	describe("straddles from any seat", () => {
		const six = hand([100, 100, 100, 100, 100, 100]);
		const straddled = (...posts: Action[]): HandRecord => ({
			...six,
			straddle: 4,
			actions: [...six.actions, ...posts],
		});
		it.each([
			["the button", 1, 2],
			["the small blind", 2, 3],
			["the big blind", 3, 4],
			["the cutoff", 6, 1],
		])(
			"from %s, the next seat acts first and the straddler last",
			(_, seat, first) => {
				const owed = seat === 2 ? 3 : seat === 3 ? 2 : 4;
				const s = last(straddled(post(seat, "straddle", owed)));
				expect(s.toAct).toBe(first);
				expect(s.currentBet).toBe(4);
				expect(legalActions(s)).toContainEqual({
					type: "raise",
					min: 8,
					max: 100,
				});
				const order = [first];
				let h = straddled(post(seat, "straddle", owed));
				for (let i = 0; i < 5; i++) {
					h = { ...h, actions: [...h.actions, act(order[i], "fold")] };
					const next = last(h).toAct;
					if (next !== null) order.push(next);
				}
				// Every other seat acts once, clockwise, before the straddler, and
				// when they all fold the straddler takes the pot.
				const clockwiseFromFirst = [1, 2, 3, 4, 5, 6]
					.map((n) => ((first - 1 + n - 1) % 6) + 1)
					.filter((n) => n !== seat);
				expect(order).toEqual(clockwiseFromFirst);
				expect(last(h).toAct).toBeNull();
				expect(last(h).pots).toMatchObject([{ eligible: [seat] }]);
			},
		);
		it("re-straddles double the bet, and a seat may straddle again", () => {
			// Button 4, big blind to 8 on top of its 2, button to 16.
			const s = last(
				straddled(
					post(1, "straddle", 4),
					post(3, "straddle", 6),
					post(1, "straddle", 12),
				),
			);
			expect(s.toAct).toBe(2);
			expect(s.currentBet).toBe(16);
			expect(legalActions(s)).toContainEqual({
				type: "raise",
				min: 32,
				max: 100,
			});
			expect(s.players.find((p) => p.seat === 3)?.bet).toBe(8);
			expect(s.pots).toEqual([{ amount: 25, eligible: [1, 2, 3, 4, 5, 6] }]);
		});
		it("with two straddlers, action starts after the last and ends on it", () => {
			// The seat after the big blind straddles to 4, the button to 8.
			const h = straddled(post(4, "straddle", 4), post(1, "straddle", 8));
			let s = last(h);
			expect(s.currentBet).toBe(8);
			expect(s.toAct).toBe(2);
			expect(legalActions(s)).toContainEqual({ type: "call", min: 7, max: 7 });
			// Everyone calls in turn; the first straddler acts in turn, owing 4.
			const calls: Action[] = [];
			for (const [seat, owed] of [
				[2, 7],
				[3, 6],
				[4, 4],
				[5, 8],
				[6, 8],
			]) {
				s = last({ ...h, actions: [...h.actions, ...calls] });
				expect(s.toAct).toBe(seat);
				expect(legalActions(s)).toContainEqual({
					type: "call",
					min: owed,
					max: owed,
				});
				calls.push(act(seat, "call", owed));
			}
			// The last straddler acts last, with the option to check or raise.
			s = last({ ...h, actions: [...h.actions, ...calls] });
			expect(s.toAct).toBe(1);
			expect(legalActions(s)).toEqual([
				{ type: "check" },
				{ type: "fold" },
				{ type: "raise", min: 16, max: 100 },
			]);
			const done = last({
				...h,
				actions: [...h.actions, ...calls, act(1, "check")],
			});
			expect(done.toAct).toBeNull();
			expect(done.pots).toEqual([{ amount: 48, eligible: [1, 2, 3, 4, 5, 6] }]);
		});
		it("with two straddlers, a raise in turn sends the action back round", () => {
			// The small blind and the cutoff straddle; the button raises in turn.
			const h = straddled(post(2, "straddle", 3), post(6, "straddle", 8));
			expect(last(h).toAct).toBe(1);
			const raised = last({
				...h,
				actions: [...h.actions, act(1, "raise", 16)],
			});
			expect(raised.toAct).toBe(2);
			expect(legalActions(raised)).toContainEqual({
				type: "call",
				min: 12,
				max: 12,
			});
		});
		it("a re-straddle all in for less than its level keeps the level as the bet", () => {
			// Seat 5 goes all in for 6 where the re-straddle is to 8: the bet to
			// call is still 8, as for a short big blind, and the next seat acts.
			const s = last({
				...straddled(post(4, "straddle", 4), post(5, "straddle", 6)),
				seats: six.seats.map((p) => (p.seat === 5 ? { ...p, stack: 6 } : p)),
			});
			expect(s.players.find((p) => p.seat === 5)).toMatchObject({
				bet: 6,
				allIn: true,
			});
			expect(s.currentBet).toBe(8);
			expect(s.toAct).toBe(6);
			expect(legalActions(s)).toContainEqual({ type: "call", min: 8, max: 8 });
		});
		it("a straddle may put the seat all in for more than the next level", () => {
			const h = {
				...straddled(post(4, "straddle", 4), post(5, "straddle", 30)),
				seats: six.seats.map((p) => (p.seat === 5 ? { ...p, stack: 30 } : p)),
			};
			const s = last(h);
			expect(s.toAct).toBe(6);
			expect(s.currentBet).toBe(30);
			// The big blind calls, the rest fold: the straddler's 30 is matched.
			const done = last({
				...h,
				actions: [
					...h.actions,
					act(6, "fold"),
					act(1, "fold"),
					act(2, "fold"),
					act(3, "call", 28),
					act(4, "fold"),
				],
				board: { flop: ["Ac", "Kd", "2h"], turn: "3s", river: "9d" },
			});
			expect(done.pots).toEqual([{ amount: 65, eligible: [3, 5] }]);
			expect(
				awardPots(done, { rank: (seat) => (seat === 5 ? 1 : 0) }),
			).toMatchObject({ 3: 0, 5: 65 });
		});
		it("a first straddle all in for more than the big blind is a straddle from any seat", () => {
			// The button has 3 where the straddle is 4: it raises the big blind
			// of 2, so it is a short straddle, and the bet to call is the
			// straddle, as for a short big blind.
			const s = last({
				...straddled(post(1, "straddle", 3)),
				seats: six.seats.map((p) => (p.seat === 1 ? { ...p, stack: 3 } : p)),
			});
			expect(s.currentBet).toBe(4);
			expect(s.toAct).toBe(2);
		});
		it.each([
			["small blind", 2, 2],
			["big blind", 3, 1],
		])(
			"a %s straddle all in counts the blind in the seat's bet",
			(_, seat, adds) => {
				// The post adds no more than the big blind of 2, but the seat's bet
				// of 3 is above it, so it is a short straddle.
				const s = last({
					...straddled(post(seat, "straddle", adds)),
					seats: six.seats.map((p) =>
						p.seat === seat ? { ...p, stack: 3 } : p,
					),
				});
				expect(s.players.find((p) => p.seat === seat)).toMatchObject({
					bet: 3,
					allIn: true,
				});
				expect(s.currentBet).toBe(4);
				expect(s.toAct).toBe(seat + 1);
			},
		);
		it("the seat after the big blind may still straddle all in below it, as on main", () => {
			// main accepts a short straddle from this seat however short, and #47
			// keeps it, making its pots winnable instead.
			const s = last({
				...straddled(post(4, "straddle", 1)),
				seats: six.seats.map((p) => (p.seat === 4 ? { ...p, stack: 1 } : p)),
			});
			expect(s.players.find((p) => p.seat === 4)).toMatchObject({
				bet: 1,
				allIn: true,
			});
			expect(s.toAct).toBe(5);
		});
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

describe("a fold by a player all in on a forced post (#37)", () => {
	// Seat 4 sits out and its 2 ante takes its whole stack; seat 3 posts the
	// BB, so the turn runs 4, 5, 1, 2, 3.
	const base = (actions: Action[]): HandRecord => ({
		...hand(
			[100, 100, 100, 2, 100],
			[
				post(1, "ante", 2),
				post(2, "ante", 2),
				post(3, "ante", 2),
				post(4, "ante", 2),
				post(5, "ante", 2),
				post(2, "sb", 1),
				post(3, "bb", 2),
				...actions,
			],
		),
		ante: 2,
		anteType: "each",
	});
	const posts = base([]).actions.length;

	it("is accepted when the turn passes the seat, and moves no turn or chips", () => {
		const h = base([
			act(4, "fold"),
			act(5, "call", 2),
			act(1, "fold"),
			act(2, "call", 1),
			act(3, "check"),
		]);
		expect(validate(h)).toEqual([]);
		const states = replay(h);
		const [before, after] = [states[posts], states[posts + 1]];
		expect(after.toAct).toBe(before.toAct);
		expect(after.pending).toEqual(before.pending);
		expect(after.pots.map((p) => p.amount)).toEqual(
			before.pots.map((p) => p.amount),
		);
		expect(after.players[3].folded).toBe(true);
		// Seat 4's 2 is still in the pot, and its stake still closes a pot.
		expect(states.at(-1)?.pots).toEqual([
			{ amount: 10, eligible: [2, 3, 5] },
			{ amount: 6, eligible: [2, 3, 5] },
		]);
	});

	it.each([
		[
			"after the turn has passed the seat",
			base([act(5, "call", 2), act(4, "fold")]),
			1,
		],
		["twice", base([act(4, "fold"), act(4, "fold")]), 1],
		[
			"on the flop",
			{
				...base([
					act(5, "call", 2),
					act(1, "fold"),
					act(2, "call", 1),
					act(3, "check"),
					{ seat: 4, street: "flop", type: "fold" },
				]),
				board: { flop: ["2c", "3d", "4h"] },
			} as HandRecord,
			4,
		],
	])("is refused %s", (_, h, at) => {
		expect(validate(h)).toEqual([
			{ path: `actions.${posts + at}`, reason: "Acting out of turn" },
		]);
	});

	it("is refused among the forced posts", () => {
		const h = base([]);
		const actions = [...h.actions];
		actions.splice(4, 0, act(4, "fold"));
		expect(validate({ ...h, actions })).toEqual([
			{ path: "actions.4", reason: "Missing forced posts" },
		]);
	});

	it("is refused from a player who went all in by a call", () => {
		const h = hand(
			[100, 100, 100],
			[
				post(2, "sb", 1),
				post(3, "bb", 2),
				act(1, "raise", 100),
				act(2, "call", 99),
				act(3, "fold"),
				act(2, "fold"),
			],
		);
		expect(validate(h)).toEqual([
			{ path: "actions.5", reason: "Acting out of turn" },
		]);
	});

	it("is refused once the hand is over", () => {
		// Seat 3's 3 is all it had for the 4 BB; the others fold to it.
		const h: HandRecord = {
			...hand(
				[100, 100, 3],
				[
					post(2, "sb", 1),
					post(3, "bb", 3),
					act(1, "fold"),
					act(2, "fold"),
					act(3, "fold"),
				],
			),
			bb: 4,
		};
		expect(validate(h)).toEqual([
			{ path: "actions.4", reason: "Acting out of turn" },
		]);
	});

	// Review of #40, R2: a fold that would leave a pot nobody can win.
	const seated = (
		stacks: Record<number, number>,
		buttonSeat: number,
		actions: Action[],
	): HandRecord => ({
		...hand([], actions),
		tableSize: 9,
		seats: Object.entries(stacks).map(([seat, stack]) => ({
			seat: Number(seat),
			name: `P${seat}`,
			stack,
		})),
		buttonSeat,
	});

	it("is refused when every other player has folded", () => {
		// Both blinds are all in for 1 and the button folds. Seat 2 may fold,
		// since seat 5 can still win its 1, but seat 5 may not fold after it.
		const h = seated({ 1: 1, 2: 1, 5: 1 }, 1, [
			post(2, "sb", 1),
			post(5, "bb", 1),
			act(1, "fold"),
			act(2, "fold"),
			act(5, "fold"),
		]);
		expect(validate(h)).toEqual([
			{ path: "actions.4", reason: "Acting out of turn" },
		]);
		const accepted = { ...h, actions: h.actions.slice(0, 4) };
		expect(validate(accepted)).toEqual([]);
		expect(replay(accepted).at(-1)?.pots).toEqual([
			{ amount: 2, eligible: [5] },
		]);
	});

	it("is refused when no player still in has put in as much as the folder", () => {
		// Heads-up, each ante takes a whole stack: seat 7's second chip could
		// only go to seat 7.
		const h: HandRecord = {
			...seated({ 3: 1, 7: 2 }, 7, [
				post(3, "ante", 1),
				post(7, "ante", 2),
				act(7, "fold"),
			]),
			sb: 5,
			bb: 10,
			ante: 2,
			anteType: "each",
		};
		expect(validate(h)).toEqual([
			{ path: "actions.2", reason: "Acting out of turn" },
		]);
	});

	it("keeps the pot boundary when the folder's stake went in as dead money", () => {
		// Review of #40, R3: seat 6's BB ante takes its whole stack, so its
		// stake is dead money below every live pot.
		const h: HandRecord = {
			...seated({ 3: 1, 4: 9, 6: 2 }, 3, [
				post(4, "sb", 1),
				post(6, "ante", 2),
				act(3, "call", 1),
				act(6, "fold"),
			]),
			ante: 2,
			anteType: "bb",
		};
		expect(validate(h)).toEqual([]);
		const states = replay(h);
		expect(states.at(-2)?.pots).toEqual([
			{ amount: 2, eligible: [3, 4, 6] },
			{ amount: 2, eligible: [3, 4] },
		]);
		expect(states.at(-1)?.pots).toEqual([
			{ amount: 2, eligible: [3, 4] },
			{ amount: 2, eligible: [3, 4] },
		]);
	});
});

// #47: a folded player's chips are dead money. They stay in the pots they went
// into, and each pot goes to the players still in who can win it. The betting
// is over once no more than one player still in can bet and that player has
// matched the most any player still in has put in, whatever a folded player
// put in, so an action after that is refused. A player can win from each
// other player, folded ones included, at most what they could have put in:
// what they put in plus what they have behind, just what they matched once
// they are all in. What a folded player put in above that, for every player
// still in, goes back to the folded player, since nobody can win it.
describe("a folded player's chips stay in the pot for the players still in (#47)", () => {
	const seated = (
		stacks: Record<number, number>,
		buttonSeat: number,
		actions: Action[],
		blinds: Partial<HandRecord> = {},
	): HandRecord => ({
		...hand([], actions),
		tableSize: 9,
		seats: Object.entries(stacks).map(([seat, stack]) => ({
			seat: Number(seat),
			name: `P${seat}`,
			stack,
		})),
		buttonSeat,
		...blinds,
	});
	const stacks = (s: { players: { seat: number; stack: number }[] }) =>
		Object.fromEntries(s.players.map((p) => [p.seat, p.stack]));
	const chips = (h: HandRecord) =>
		replay(h).map(
			(s) =>
				s.players.reduce((n, p) => n + p.stack, 0) +
				s.pots.reduce((n, p) => n + p.amount, 0),
		);
	const total = (h: HandRecord) => h.seats.reduce((n, p) => n + p.stack, 0);

	// The issue's record without its last action: seat 8's big blind is 1, all
	// it has, seat 1 posts an extra big blind, and seats 1 and 2 fold.
	const issue = seated(
		{ 1: 88, 2: 87, 7: 858, 8: 1 },
		2,
		[
			post(7, "sb", 5),
			post(8, "bb", 1),
			post(1, "extraBb", 10),
			act(1, "fold"),
			act(2, "fold"),
		],
		{ sb: 5, bb: 10 },
	);

	it("ends the betting when the one player who can bet covers everyone still in", () => {
		// Seat 7 is the only player who can still bet, and its 5 is more than
		// seat 8's 1, so it has nothing to call: seat 1's 10 is not a bet any
		// more, since seat 1 folded.
		const s = last(issue);
		expect(s.toAct).toBeNull();
		for (const a of [act(7, "fold"), act(7, "call", 5), act(7, "check")])
			expect(validate({ ...issue, actions: [...issue.actions, a] })).toEqual([
				{ path: "actions.5", reason: "Acting out of turn" },
			]);
	});

	it("gives seat 1's folded extra big blind to the player still in who covers it", () => {
		// Seat 8 can win 1 from each player. Seat 7 wins the rest, seat 1's
		// whole 10 included: seat 7 has 853 behind, so it could have matched it.
		const s = last(issue);
		expect(s.toAct).toBeNull();
		expect(s.pots).toEqual([
			{ amount: 3, eligible: [7, 8] },
			{ amount: 13, eligible: [7] },
		]);
		expect(stacks(s)).toEqual({ 1: 78, 2: 87, 7: 853, 8: 0 });
		expect(awardPots(s, { rank: (seat) => seat })).toEqual({
			1: 0,
			2: 0,
			7: 13,
			8: 3,
		});
		expect(chips(issue)).toEqual(chips(issue).map(() => total(issue)));
	});

	it("lets seat 7 win from seat 1 only what its whole stack could have matched", () => {
		// The issue's record with seat 7 starting on 5 to 12 chips. Seat 7 can
		// win from seat 1 at most what it could have put in, its 5 in plus what
		// it has behind. With 5 it is all in and wins 5 of seat 1's 10; each
		// chip behind wins one more, up to all 10 from 10 chips on. The rest
		// goes back to seat 1.
		for (let stack = 5; stack <= 12; stack++) {
			const h = {
				...issue,
				seats: issue.seats.map((p) => (p.seat === 7 ? { ...p, stack } : p)),
			};
			const back = Math.max(0, 10 - stack);
			const s = last(h);
			expect(s.toAct, `seat 7 on ${stack}`).toBeNull();
			expect(stacks(s), `seat 7 on ${stack}`).toEqual({
				1: 78 + back,
				2: 87,
				7: stack - 5,
				8: 0,
			});
			// Seat 8 can win 1 from each player; seat 7, with the best hand,
			// wins everything left in.
			expect(
				awardPots(s, { rank: (seat) => seat }),
				`seat 7 on ${stack}`,
			).toEqual({ 1: 0, 2: 0, 7: 13 - back, 8: 3 });
			expect(
				awardPots(s, { rank: (seat) => (seat === 7 ? 1 : 0) }),
				`seat 7 on ${stack}`,
			).toEqual({ 1: 0, 2: 0, 7: 16 - back, 8: 0 });
			expect(chips(h)).toEqual(chips(h).map(() => total(h)));
			// Seat 8, all in on its blind, may still fold as the turn passes it
			// (#40). Seat 7 is then the only player left, and the limit stays.
			const folded = last({ ...h, actions: [...h.actions, act(8, "fold")] });
			expect(stacks(folded), `seat 7 on ${stack}`).toEqual(stacks(s));
			expect(folded.pots, `seat 7 on ${stack}`).toEqual([
				{ amount: 16 - back, eligible: [7] },
			]);
		}
	});

	it("limits a player who called the most a player still in bet to their whole stack", () => {
		// Seat 7 starts on 9 and seat 8's big blind is all in for 8. With seat
		// 1's extra 10 folded, seat 7 calls 3 to match seat 8 and has 1 behind,
		// so it can win 9 of seat 1's 10, and 1 goes back.
		const h = seated(
			{ 1: 88, 2: 87, 7: 9, 8: 8 },
			2,
			[
				post(7, "sb", 5),
				post(8, "bb", 8),
				post(1, "extraBb", 10),
				act(1, "fold"),
				act(2, "fold"),
				act(7, "call", 3),
			],
			{ sb: 5, bb: 10 },
		);
		const s = last(h);
		expect(s.toAct).toBeNull();
		expect(stacks(s)).toEqual({ 1: 79, 2: 87, 7: 1, 8: 0 });
		expect(s.pots).toEqual([
			{ amount: 24, eligible: [7, 8] },
			{ amount: 1, eligible: [7] },
		]);
		expect(chips(h)).toEqual(chips(h).map(() => total(h)));
	});

	it("gives back what folded players put in above every player still in, all of them all in", () => {
		// Seats 7 and 8 are all in on their blinds for 5 and 1. Seats 9 and 1
		// post extra big blinds and fold. Seat 7 can win from each of them only
		// the 5 it matched, so nobody can win their other 5, and it goes back.
		const h = seated(
			{ 1: 88, 2: 87, 7: 5, 8: 1, 9: 50 },
			2,
			[
				post(7, "sb", 5),
				post(8, "bb", 1),
				post(9, "extraBb", 10),
				post(1, "extraBb", 10),
				act(9, "fold"),
				act(1, "fold"),
				act(2, "fold"),
			],
			{ sb: 5, bb: 10 },
		);
		const s = last(h);
		expect(s.toAct).toBeNull();
		expect(s.pots).toEqual([
			{ amount: 4, eligible: [7, 8] },
			{ amount: 12, eligible: [7] },
		]);
		expect(stacks(s)).toEqual({ 1: 83, 2: 87, 7: 0, 8: 0, 9: 45 });
		expect(awardPots(s, { rank: (seat) => seat })).toEqual({
			1: 0,
			2: 0,
			7: 12,
			8: 4,
			9: 0,
		});
		expect(chips(h)).toEqual(chips(h).map(() => total(h)));
		// Seat 8, all in on its blind, may still fold as the turn passes it
		// (#40); seat 7 then wins all 16.
		const folded = last({ ...h, actions: [...h.actions, act(8, "fold")] });
		expect(folded.pots).toEqual([{ amount: 16, eligible: [7] }]);
		expect(stacks(folded)).toEqual(stacks(s));
	});

	describe("a short straddle from the seat after the big blind", () => {
		// Blinds 5/10, straddle 20. Seat 3's big blind is all in for 4 and seat
		// 4, the seat after it, straddles all in for 3, below both blinds, as it
		// may since before #42. Seat 5 posts an extra big blind.
		const straddled = (
			more: Record<number, number>,
			extra: Action[],
			actions: Action[],
			sb = 100,
		) =>
			seated(
				{ 1: 100, 2: sb, 3: 4, 4: 3, 5: 100, ...more },
				1,
				[
					post(2, "sb", 5),
					post(3, "bb", 4),
					post(5, "extraBb", 10),
					...extra,
					post(4, "straddle", 3),
					...actions,
				],
				{ sb: 5, bb: 10, straddle: 20 },
			);

		it("ends the betting once the small blind is the one player who can bet", () => {
			const h = straddled({}, [], [act(5, "fold"), act(1, "fold")]);
			const s = last(h);
			expect(s.toAct).toBeNull();
			expect(
				validate({ ...h, actions: [...h.actions, act(2, "fold")] }),
			).toEqual([{ path: "actions.6", reason: "Acting out of turn" }]);
			// Seat 5's folded 10 goes to the small blind, who covers it.
			expect(s.pots).toEqual([
				{ amount: 12, eligible: [2, 3, 4] },
				{ amount: 3, eligible: [2, 3] },
				{ amount: 7, eligible: [2] },
			]);
			expect(stacks(s)).toEqual({ 1: 100, 2: 95, 3: 0, 4: 0, 5: 90 });
			expect(awardPots(s, { rank: (seat) => seat })).toEqual({
				1: 0,
				2: 7,
				3: 3,
				4: 12,
				5: 0,
			});
			expect(chips(h)).toEqual(chips(h).map(() => total(h)));
		});

		it("gives back what nobody still in can win when every player still in is all in", () => {
			// The small blind is all in for 5 too, seats 5 and 6 post extra big
			// blinds, and everyone else folds. The most a player still in put in
			// is 5, so seats 5 and 6 get back the other 5 each.
			const h = straddled(
				{ 6: 100 },
				[post(6, "extraBb", 10)],
				[act(5, "fold"), act(6, "fold"), act(1, "fold")],
				5,
			);
			const s = last(h);
			expect(s.toAct).toBeNull();
			expect(s.pots).toEqual([
				{ amount: 15, eligible: [2, 3, 4] },
				{ amount: 4, eligible: [2, 3] },
				{ amount: 3, eligible: [2] },
			]);
			expect(stacks(s)).toEqual({ 1: 100, 2: 0, 3: 0, 4: 0, 5: 95, 6: 95 });
			expect(chips(h)).toEqual(chips(h).map(() => total(h)));
		});
	});

	it("leaves the chips in while a player still in can match them", () => {
		// Seat 4 is all in for less than both blinds, but seats 2 and 3 can
		// still bet, so what they put in above seat 4 stays in.
		const h = seated(
			{ 1: 100, 2: 100, 3: 100, 4: 1 },
			1,
			[
				post(2, "sb", 2),
				post(3, "bb", 4),
				post(4, "straddle", 1),
				act(1, "fold"),
			],
			{ sb: 2, bb: 4, straddle: 8 },
		);
		const s = last(h);
		expect(s.toAct).toBe(2);
		expect(s.pots).toEqual([
			{ amount: 3, eligible: [2, 3, 4] },
			{ amount: 4, eligible: [2, 3] },
		]);
	});
});

describe("the states a replay returns (#139)", () => {
	const records = [
		...[allInSittingOut, sidePots3Way, uncalledBet].map(
			(text) => parsePokerStars(text).hands[0],
		),
		...[multiwayAllIn, ggRunItTwice, sidePotRake].map(
			(text) => parseGGPoker(text).hands[0],
		),
	];

	it("share no object or array, so a later action changes no earlier state", () => {
		// The engine copies its state field by field after every step instead
		// of with structuredClone; a field it forgot to copy would be shared.
		for (const record of records) {
			const states = replay(record);
			expect(states.length).toBeGreaterThan(5);
			const owner = new Map<object, number>();
			const walk = (value: unknown, state: number) => {
				if (typeof value !== "object" || value === null) return;
				expect(owner.get(value) ?? state).toBe(state);
				owner.set(value, state);
				for (const inner of Object.values(value)) walk(inner, state);
			};
			for (const [i, state] of states.entries()) walk(state, i);
		}
	});

	it("are each the state a shorter replay of the same hand ends on", () => {
		// Cut the hand after each action, with the board up to that action's
		// street: that replay's last state is the full replay's state there,
		// which nothing after it has changed.
		const order = ["preflop", "flop", "turn", "river"];
		for (const [r, record] of records.entries()) {
			const states = replay(record);
			for (let n = 1; n <= record.actions.length; n++) {
				const reached = order.indexOf(record.actions[n - 1].street);
				const { flop, turn, river } = record.board;
				const cut = replay({
					...record,
					actions: record.actions.slice(0, n),
					board: {
						...(reached >= 1 ? { flop } : {}),
						...(reached >= 2 ? { turn } : {}),
						...(reached >= 3 ? { river } : {}),
					},
				});
				expect(states[cut.length - 1], `hand ${r}, ${n} actions`).toEqual(
					cut.at(-1),
				);
			}
		}
	});
});
