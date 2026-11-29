import { describe, expect, it } from "vitest";
import { awardPots, type Pot, type State } from "./rules";
import { awardRuns } from "./showdown";

/** The end of a hand: only what `awardPots` reads of a state. */
const ended = (seats: number[], pots: Pot[], buttonSeat = seats[0]): State => ({
	players: seats.map((seat) => ({
		seat,
		stack: 0,
		bet: 0,
		contributed: 0,
		folded: false,
		allIn: true,
	})),
	pots,
	street: "river",
	board: [],
	toAct: null,
	buttonSeat,
	bb: 2,
	currentBet: 0,
	minRaise: 0,
	actedAt: {},
	pending: [],
});

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

describe("awardRuns", () => {
	it("gives the first run the odd chip of a pot", () => {
		const state = ended([1, 2], [{ amount: 101, eligible: [1, 2] }]);
		const [first, second] = awardRuns(state, {
			rank: (seat) => (seat === 1 ? 9 : 0),
			secondRank: (seat) => (seat === 2 ? 9 : 0),
		});
		expect(first).toEqual({
			pots: [{ amount: 51, eligible: [1, 2] }],
			awards: { 1: 51, 2: 0 },
		});
		expect(second).toEqual({
			pots: [{ amount: 50, eligible: [1, 2] }],
			awards: { 1: 0, 2: 50 },
		});
	});

	it("takes the rake off the pots in order before it halves them", () => {
		// The rake eats the whole main pot and 2 of the side pot.
		const state = ended(
			[1, 2, 3],
			[
				{ amount: 5, eligible: [1, 2, 3] },
				{ amount: 21, eligible: [2, 3] },
			],
		);
		const showdown = {
			rank: (seat: number) => seat,
			secondRank: (seat: number) => -seat,
			rake: 7,
		};
		const [first, second] = awardRuns(state, showdown);
		expect(first.pots.map((p) => p.amount)).toEqual([0, 10]);
		expect(second.pots.map((p) => p.amount)).toEqual([0, 9]);
		// Seat 3 is best on the first run and seat 2 on the second, of the two
		// in the side pot.
		expect(first.awards).toEqual({ 1: 0, 2: 0, 3: 10 });
		expect(second.awards).toEqual({ 1: 0, 2: 9, 3: 0 });
		expect(awardPots(state, showdown)).toEqual({ 1: 0, 2: 9, 3: 10 });
	});

	it("shares a run between tied hands as awardPots shares a pot", () => {
		// Both tie on the second run: its 7 chips go 4 and 3, the odd one to
		// the first seat after the button.
		const state = ended([1, 2], [{ amount: 15, eligible: [1, 2] }], 1);
		const [first, second] = awardRuns(state, {
			rank: (seat) => (seat === 1 ? 9 : 0),
			secondRank: () => 5,
		});
		expect(first.awards).toEqual({ 1: 8, 2: 0 });
		expect(second.awards).toEqual({ 1: 3, 2: 4 });
	});

	it("refuses a rake that awardPots refuses", () => {
		const state = ended([1, 2], [{ amount: 10, eligible: [1, 2] }]);
		const ranks = { rank: () => 0, secondRank: () => 0 };
		expect(() => awardRuns(state, { ...ranks, rake: 11 })).toThrow(
			"Invalid rake",
		);
		expect(() => awardRuns(state, { ...ranks, rake: -1 })).toThrow(
			"Invalid rake",
		);
	});

	// About 1 s on a developer's Mac; CI's runner is several times slower, so
	// this has its own limit and not vitest's 5 s.
	it("adds up to awardPots for every seat, over 20,000 made-up endings", {
		timeout: 60_000,
	}, () => {
		// A small generator with a fixed seed, so the same endings every run.
		let seed = 39;
		const random = (below: number) => {
			seed = (seed * 1103515245 + 12345) % 2147483648;
			return Math.floor((seed / 2147483648) * below);
		};
		let odd = 0;
		let raked = 0;
		for (let n = 0; n < 20_000; n++) {
			const seats = Array.from({ length: 2 + random(5) }, (_, i) => i + 1);
			// Main and side pots: each pot's players are among the one before's.
			const pots: Pot[] = [];
			let eligible = seats;
			for (let k = 0; k < 1 + random(3); k++) {
				pots.push({ amount: random(200), eligible });
				eligible = eligible.filter((_, i) => i === 0 || random(3) > 0);
			}
			const total = sum(pots.map((p) => p.amount));
			const rake = random(4) === 0 ? random(total + 1) : 0;
			const ranks = [seats.map(() => random(3)), seats.map(() => random(3))];
			const state = ended(seats, pots, seats[random(seats.length)]);
			const showdown = {
				rank: (seat: number) => ranks[0][seat - 1],
				secondRank: (seat: number) => ranks[1][seat - 1],
				rake,
			};
			const whole = awardPots(state, showdown);
			const [first, second] = awardRuns(state, showdown);
			for (const seat of seats)
				expect(first.awards[seat] + second.awards[seat]).toBe(whole[seat]);
			// Each run pays out exactly its share of the pots, and the first
			// run's share of a pot is never the smaller.
			for (const run of [first, second])
				expect(sum(Object.values(run.awards))).toBe(
					sum(run.pots.map((p) => p.amount)),
				);
			for (const [i, pot] of first.pots.entries()) {
				const diff = pot.amount - second.pots[i].amount;
				expect([0, 1]).toContain(diff);
				odd += diff;
			}
			expect(
				sum([...first.pots, ...second.pots].map((p) => p.amount)) + rake,
			).toBe(total);
			if (rake) raked++;
		}
		// The endings do include odd pots and raked hands.
		expect(odd).toBeGreaterThan(1000);
		expect(raked).toBeGreaterThan(1000);
	});
});
