import { describe, expect, it } from "vitest";
import type { HandRecord } from "./hand";
import { potRakes, splitRake } from "./rake";
import { awardPots, type Pot, type State } from "./rules";
import { payout, tableChip } from "./showdown";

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

/** What `payout` and `tableChip` read of a record, with no site by default. */
const hand = (over: Partial<HandRecord> = {}): HandRecord => ({
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 6,
	sb: 10,
	bb: 25,
	ante: 0,
	anteType: "none",
	currency: "USD",
	seats: [],
	buttonSeat: 1,
	actions: [],
	board: {},
	rake: 0,
	...over,
});
const from = (site: string, playedAt: string) => ({
	source: { site, originalHandId: "1", playedAt },
});
const stars2008 = from("PokerStars", "2008-06-01T20:00:00.000Z");

describe("payout", () => {
	it("gives the odd chip of a GGPoker pot run twice to the run whose winner sits first after the button", () => {
		// Seat 2 sits first after the button (seat 1). It wins the second run,
		// so the second run pays the odd chip.
		const gg = hand(from("GGPoker", "2024-01-01T00:00:00Z"));
		const state = ended([1, 2], [{ amount: 101, eligible: [1, 2] }], 1);
		const paid = payout(gg, state, {
			rank: (seat) => (seat === 1 ? 9 : 0),
			secondRank: (seat) => (seat === 2 ? 9 : 0),
		});
		expect(paid.pots).toEqual([
			{ rake: 0, shares: [50, 51], paid: [{ 1: 50 }, { 2: 51 }] },
		]);
		expect(paid.runs).toEqual([
			{ 1: 50, 2: 0 },
			{ 1: 0, 2: 51 },
		]);
		expect(paid.awards).toEqual({ 1: 50, 2: 51 });
		// awardPots, and a hand from any other site, give the first run the odd
		// chip whoever wins it.
		const twice = {
			rank: (seat: number) => (seat === 1 ? 9 : 0),
			secondRank: (seat: number) => (seat === 2 ? 9 : 0),
		};
		expect(awardPots(state, twice)).toEqual({ 1: 51, 2: 50 });
		for (const record of [
			hand(),
			hand(from("PokerStars", "2024-01-01T00:00:00Z")),
		])
			expect(payout(record, state, twice).awards).toEqual({ 1: 51, 2: 50 });
		// The exporter for GGPoker writes GGPoker's rule whatever the hand's site.
		expect(payout(hand(), state, twice, "GGPoker").awards).toEqual({
			1: 50,
			2: 51,
		});
		// With the first run's winner first after the button, or one winner on
		// both runs, the first run has it.
		const other = ended([1, 2], [{ amount: 101, eligible: [1, 2] }], 2);
		expect(payout(gg, other, twice).pots[0].shares).toEqual([51, 50]);
		expect(
			payout(gg, state, { rank: (s) => s, secondRank: (s) => s }).pots[0]
				.shares,
		).toEqual([51, 50]);
	});

	it("takes the rake off the pots in order for a hand from no site, as awardPots does", () => {
		const state = ended(
			[1, 2, 3],
			[
				{ amount: 5, eligible: [1, 2, 3] },
				{ amount: 21, eligible: [2, 3] },
			],
		);
		const ranks = { rank: (seat: number) => seat };
		const paid = payout(hand({ rake: 7 }), state, ranks);
		expect(paid.pots.map((p) => p.rake)).toEqual([5, 2]);
		expect(paid.awards).toEqual(awardPots(state, { ...ranks, rake: 7 }));
		expect(paid.estimates).toEqual([]);
	});

	it("takes each site's split of the rake, and says the amounts are estimated when the pots pay different players", () => {
		const state = ended(
			[1, 2, 3],
			[
				{ amount: 838, eligible: [1, 2, 3] },
				{ amount: 444, eligible: [2, 3] },
			],
		);
		// Seat 1 wins the main pot, seat 3 the side pot.
		const ranks = { rank: (seat: number) => (seat === 1 ? 9 : seat) };
		for (const [site, split] of [
			["PokerStars", potRakes([838, 444], 70)],
			["GGPoker", splitRake(state.pots, 70, undefined)],
		] as const) {
			const record = hand({ rake: 70, ...from(site, "2026-01-01T00:00:00Z") });
			const paid = payout(record, state, ranks);
			expect(
				paid.pots.map((p) => p.rake),
				site,
			).toEqual(split);
			expect(paid.awards, site).toEqual({
				1: 838 - split[0],
				2: 0,
				3: 444 - split[1],
			});
			expect(paid.estimates, site).toEqual(["rakeSplit"]);
			// Exporting for another site takes that site's split.
			const other = site === "PokerStars" ? "GGPoker" : "PokerStars";
			expect(
				payout(record, state, ranks, other).pots.map((p) => p.rake),
			).toEqual(
				other === "PokerStars"
					? potRakes([838, 444], 70)
					: splitRake(state.pots, 70, undefined),
			);
		}
		// The two estimates differ here, and both differ from the engine's.
		expect(potRakes([838, 444], 70)).not.toEqual(
			splitRake(state.pots, 70, undefined),
		);
		// One winner of every pot: the split doesn't change what anyone gets.
		const one = payout(
			hand({ rake: 70, ...from("PokerStars", "2026-01-01T00:00:00Z") }),
			state,
			{ rank: (seat) => seat },
		);
		expect(one.awards).toEqual({ 1: 0, 2: 0, 3: 1282 - 70 });
		expect(one.estimates).toEqual([]);
		// A hand from no site takes the rake in order and estimates nothing.
		const own = payout(hand({ rake: 70 }), state, ranks);
		expect(own.pots.map((p) => p.rake)).toEqual([70, 0]);
		expect(own.estimates).toEqual([]);
		// No rake, nothing to estimate.
		expect(
			payout(hand(from("PokerStars", "2026-01-01T00:00:00Z")), state, ranks)
				.estimates,
		).toEqual([]);
		// One pot: its rake is the hand's, whoever shares it.
		const single = ended([1, 2], [{ amount: 101, eligible: [1, 2] }]);
		const shared = payout(
			hand({ rake: 5, ...from("PokerStars", "2026-01-01T00:00:00Z") }),
			single,
			{ rank: () => 0 },
		);
		expect(shared.awards).toEqual({ 1: 48, 2: 48 });
		expect(shared.estimates).toEqual([]);
	});

	it("pays a 2008 PokerStars cash pot in 5-cent chips, the odd chips first after the button", () => {
		const two = ended([1, 2, 3], [{ amount: 85, eligible: [1, 2, 3] }], 1);
		const tie = { rank: (seat: number) => (seat === 1 ? 0 : 5) };
		expect(payout(hand(stars2008), two, tie).awards).toEqual({
			1: 0,
			2: 45,
			3: 40,
		});
		const three = ended([1, 2, 3], [{ amount: 85, eligible: [1, 2, 3] }], 3);
		expect(payout(hand(stars2008), three, { rank: () => 5 }).awards).toEqual({
			1: 30,
			2: 30,
			3: 25,
		});
		// The rake comes off in whole chips too: 245 of 1,645 and 3,420.
		const side = ended(
			[1, 2, 3],
			[
				{ amount: 1645, eligible: [1, 2, 3] },
				{ amount: 3420, eligible: [2, 3] },
			],
		);
		const raked = payout(hand({ ...stars2008, rake: 245 }), side, {
			rank: (seat) => (seat === 1 ? 9 : seat),
		});
		expect(raked.pots.map((p) => p.rake)).toEqual(
			potRakes([329, 684], 49).map((n) => n * 5),
		);
		for (const p of raked.pots) expect(p.rake % 5).toBe(0);
		// Any other hand pays to the cent.
		expect(payout(hand(), two, tie).awards).toEqual({ 1: 0, 2: 43, 3: 42 });
	});

	it("pays a 2008 PokerStars pot to the cent when it is written for GGPoker (review of #127, R1)", () => {
		const two = ended([1, 2, 3], [{ amount: 85, eligible: [1, 2, 3] }], 1);
		const tie = { rank: (seat: number) => (seat === 1 ? 0 : 5) };
		expect(payout(hand(stars2008), two, tie, "PokerStars").awards).toEqual({
			1: 0,
			2: 45,
			3: 40,
		});
		expect(payout(hand(stars2008), two, tie, "GGPoker").awards).toEqual({
			1: 0,
			2: 43,
			3: 42,
		});
		// GGPoker's split of the rake is taken in cents too: 1,645 and 3,420
		// less 247 split as for any GGPoker hand, not in 5-cent steps.
		const side = ended(
			[1, 2, 3],
			[
				{ amount: 1645, eligible: [1, 2, 3] },
				{ amount: 3420, eligible: [2, 3] },
			],
		);
		const raked = payout(
			hand({ ...stars2008, rake: 245 }),
			side,
			{ rank: (seat) => (seat === 1 ? 9 : seat) },
			"GGPoker",
		);
		expect(raked.pots.map((p) => p.rake)).toEqual(
			splitRake(side.pots, 245, undefined),
		);
	});

	it("says the split of the rake is estimated when a pot the rake takes whole has another winner (review of #127, R3)", () => {
		// Seat 1 has the best hand and wins the main pot; seat 2 the side pot.
		const state = ended(
			[1, 2, 3],
			[
				{ amount: 30, eligible: [1, 2, 3] },
				{ amount: 2, eligible: [2, 3] },
			],
		);
		const ranks = { rank: (seat: number) => 4 - seat };
		const record = hand({
			rake: 25,
			...from("PokerStars", "2026-01-01T00:00:00Z"),
		});
		const paid = payout(record, state, ranks);
		// PokerStars' estimate takes the side pot whole, so only seat 1 is
		// paid, but another split would pay seat 2.
		expect(paid.pots.map((p) => p.rake)).toEqual(potRakes([30, 2], 25));
		expect(paid.awards).toEqual({ 1: 7, 2: 0, 3: 0 });
		expect(paid.estimates).toEqual(["rakeSplit"]);
		// One seat with the best hand in both pots: nothing to estimate.
		expect(
			payout(
				record,
				{
					...state,
					pots: [
						{ amount: 30, eligible: [1, 2, 3] },
						{ amount: 2, eligible: [1, 2] },
					],
				},
				ranks,
			).estimates,
		).toEqual([]);
	});

	it("says a GGPoker pot paid to more than one player is estimated when it is raked or has odd cents (review of #127, R2)", () => {
		const gg = (rake: number) =>
			hand({ rake, ...from("GGPoker", "2023-06-01T00:00:00Z") });
		const tied = { rank: () => 5 };
		const pot = (amount: number) =>
			ended([1, 2], [{ amount, eligible: [1, 2] }], 1);
		// Shared and raked, even when the rest shares evenly.
		expect(payout(gg(16), pot(236), tied).estimates).toEqual(["sharedPot"]);
		// Shared with an odd cent and no rake.
		expect(payout(gg(0), pot(101), tied).estimates).toEqual(["sharedPot"]);
		// Shared evenly with no rake: every such real hand paid as the rule does.
		expect(payout(gg(0), pot(100), tied).estimates).toEqual([]);
		// One winner: nothing shared.
		expect(
			payout(gg(16), pot(236), { rank: (seat) => seat }).estimates,
		).toEqual([]);
		// Run twice, a run to each player: raked, the runs' halves are an
		// estimate; with no rake, the odd chip's run is the known rule.
		const runs = {
			rank: (seat: number) => seat,
			secondRank: (s: number) => -s,
		};
		expect(payout(gg(19), pot(271), runs).estimates).toEqual(["sharedPot"]);
		expect(payout(gg(0), pot(271), runs).estimates).toEqual([]);
		// Both runs to one player: nothing shared.
		expect(
			payout(gg(19), pot(271), { rank: (s) => s, secondRank: (s) => s })
				.estimates,
		).toEqual([]);
		// PokerStars' shared pots paid as the rule does, raked or not, and a
		// hand from no site has no history to differ from.
		for (const source of [from("PokerStars", "2023-06-01T00:00:00Z"), {}])
			for (const rake of [0, 16])
				expect(
					payout(hand({ rake, ...source }), pot(237), tied).estimates,
				).toEqual([]);
		// GGPoker text of a hand from another site follows GGPoker's rule.
		expect(
			payout(hand({ rake: 16 }), pot(236), tied, "GGPoker").estimates,
		).toEqual(["sharedPot"]);
		// Both at once: a raked side pot another player wins, and a shared pot.
		const both = ended(
			[1, 2, 3],
			[
				{ amount: 300, eligible: [1, 2, 3] },
				{ amount: 200, eligible: [2, 3] },
			],
			1,
		);
		expect(
			payout(gg(20), both, { rank: (seat) => (seat === 1 ? 2 : 1) }).estimates,
		).toEqual(["rakeSplit", "sharedPot"]);
	});
});

describe("tableChip", () => {
	const cash = hand({
		...stars2008,
		seats: [
			{ seat: 1, name: "Ana", stack: 1840 },
			{ seat: 2, name: "Bo", stack: 2500 },
		],
		actions: [
			{ seat: 1, street: "preflop", type: "post", kind: "sb", amount: 10 },
			{ seat: 2, street: "preflop", type: "post", kind: "bb", amount: 25 },
			{ seat: 1, street: "preflop", type: "raise", amount: 75 },
		],
		rake: 5,
	});
	it("is 5 cents in a PokerStars cash hand of 2008 whose amounts are all in 5-cent steps", () => {
		expect(tableChip(cash)).toBe(5);
	});
	it("is 1 for any other hand", () => {
		expect(tableChip({ ...cash, rake: 4 })).toBe(1);
		expect(
			tableChip({
				...cash,
				seats: [{ ...cash.seats[0], stack: 1841 }, cash.seats[1]],
			}),
		).toBe(1);
		expect(
			tableChip({
				...cash,
				actions: [
					...cash.actions.slice(0, 2),
					{ seat: 1, street: "preflop", type: "raise", amount: 76 },
				],
			}),
		).toBe(1);
		expect(tableChip({ ...cash, straddle: 51 })).toBe(1);
		expect(
			tableChip({ ...cash, ...from("PokerStars", "2009-01-01T00:00:00.000Z") }),
		).toBe(1);
		expect(
			tableChip({ ...cash, ...from("GGPoker", "2008-06-01T20:00:00.000Z") }),
		).toBe(1);
		expect(tableChip({ ...cash, source: undefined })).toBe(1);
		expect(tableChip({ ...cash, currency: "chips" })).toBe(1);
		expect(
			tableChip({
				...cash,
				tournament: {
					id: "1",
					name: "",
					buyIn: 0,
					level: 1,
					playersLeft: 9,
					payouts: [],
				},
			}),
		).toBe(1);
	});
});

describe("payout, over made-up endings", () => {
	// The 20,000 endings are checked in plain code and the wrong ones listed,
	// with one expect at the end: an expect for each check, about 13 for each
	// ending, was most of the test's time (issue #139). That makes it about
	// 0.3 s on a developer's Mac, against 1.5 s before; CI's runner, running
	// other packages' tests beside it, is several times slower, so it keeps its
	// own limit and not vitest's 5 s.
	it("pays a hand from no site as awardPots does, and every pot exactly once, over 20,000 made-up endings", {
		timeout: 60_000,
	}, () => {
		// A small generator with a fixed seed, so the same endings every run.
		let seed = 39;
		const random = (below: number) => {
			seed = (seed * 1103515245 + 12345) % 2147483648;
			return Math.floor((seed / 2147483648) * below);
		};
		/** Equal as toEqual reads two awards: the same seats, the same amounts. */
		const same = (a: Record<number, number>, b: Record<number, number>) =>
			Object.keys(a).length === Object.keys(b).length &&
			Object.entries(a).every(([seat, n]) => b[Number(seat)] === n);
		const wrong: string[] = [];
		let odd = 0;
		let toSecond = 0;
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
			const rank = (seat: number) => ranks[0][seat - 1];
			const secondRank = (seat: number) => ranks[1][seat - 1];
			const site = ["PokerStars", "GGPoker", undefined][random(3)];
			const record = hand({
				rake,
				...(site && from(site, "2026-01-01T00:00:00Z")),
			});
			const fail = (what: string) =>
				wrong.push(`ending ${n} (${site ?? "no site"}): ${what}`);
			// No site: exactly awardPots, on one board or two.
			if (!site) {
				if (
					!same(
						payout(record, state, { rank }).awards,
						awardPots(state, { rank, rake }),
					)
				)
					fail("one board: not awardPots's awards");
				if (
					!same(
						payout(record, state, { rank, secondRank }).awards,
						awardPots(state, { rank, secondRank, rake }),
					)
				)
					fail("two boards: not awardPots's awards");
			}
			const paid = payout(record, state, { rank, secondRank });
			// The runs add up to the awards, each run pays out exactly its share
			// of the pots, and every pot is paid out once, less its rake.
			for (const seat of seats)
				if (paid.runs[0][seat] + paid.runs[1][seat] !== paid.awards[seat])
					fail(`seat ${seat}'s runs don't add up to its award`);
			for (const [run, pays] of paid.runs.entries())
				if (
					sum(Object.values(pays)) !== sum(paid.pots.map((p) => p.shares[run]))
				)
					fail(`run ${run} doesn't pay out its shares of the pots`);
			for (const [k, pot] of paid.pots.entries()) {
				if (sum(pot.shares) + pot.rake !== pots[k].amount)
					fail(`pot ${k} isn't paid out once, less its rake`);
				const diff = pot.shares[0] - pot.shares[1];
				if (![-1, 0, 1].includes(diff))
					fail(`pot ${k}'s runs differ by ${diff}`);
				odd += Math.abs(diff);
				if (diff < 0) toSecond++;
			}
			if (sum(Object.values(paid.awards)) + rake !== total)
				fail("the awards and the rake aren't the pots");
			if (rake) raked++;
		}
		expect(wrong.slice(0, 10)).toEqual([]);
		// The endings do include odd pots, odd chips on the second run, and
		// raked hands.
		expect(odd).toBeGreaterThan(1000);
		expect(toSecond).toBeGreaterThan(300);
		expect(raked).toBeGreaterThan(1000);
	});

	it("refuses a rake that awardPots refuses", () => {
		const state = ended([1, 2], [{ amount: 10, eligible: [1, 2] }]);
		const ranks = { rank: () => 0, secondRank: () => 0 };
		for (const rake of [11, -1, 0.5])
			expect(() => payout(hand({ rake }), state, ranks)).toThrow(
				"Invalid rake",
			);
	});
});
