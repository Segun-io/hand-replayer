import { describe, expect, it } from "vitest";
import { compareRanks, referenceRank } from "../../test/reference";
import { parseCards } from "./cards";
import { equity } from "./equity";

const cards = (text: string) => text.split(" ");
const pct = (x: number) => x * 100;
const env = (globalThis as { process?: { env: Record<string, string> } })
	.process?.env;

/** Asserts a value in 0..1 is within 0.1 percentage points of `expected` percent. */
function near(actual: number, expected: number) {
	expect(Math.abs(pct(actual) - expected)).toBeLessThanOrEqual(0.1);
}

// These check values, not speed. Each enumerates every board, which takes up
// to 2.4 s on a loaded machine, so vitest's default 5 s is too close; the time
// limit only stops a test that hangs (review of #68, R2).
describe("equity against published exact figures", { timeout: 60_000 }, () => {
	// DeucesCracked "Preflop poker equity matchups, exact data" (win/tie) and
	// pailiku.com hand-equity (equity, ties split), both full enumeration.
	it("AA vs KK preflop, suits shared", () => {
		const result = equity({ hands: [cards("As Ah"), cards("Ks Kh")] });
		expect(result.boards).toBe(1712304);
		const [aa, kk] = result.hands;
		near(aa.win, 82.36);
		near(kk.win, 17.09);
		near(aa.tie, 0.54);
		near(aa.equity, 82.64);
		near(kk.equity, 17.36);
	});

	it("AA vs KK preflop, no suits shared", () => {
		const [aa, kk] = equity({ hands: [cards("Ah As"), cards("Kd Kc")] }).hands;
		near(aa.win, 81.06);
		near(kk.win, 18.55);
		near(aa.tie, 0.38);
	});

	it("AKs vs QQ preflop", () => {
		const [ak, qq] = equity({ hands: [cards("Ad Kd"), cards("Qh Qs")] }).hands;
		near(qq.win, 53.59);
		near(ak.win, 46.02);
		near(ak.tie, 0.39);
		// pailiku.com: QsQh vs AsKs, 54.12 / 45.88 with ties split.
		const [qq2, ak2] = equity({
			hands: [cards("Qs Qh"), cards("As Ks")],
		}).hands;
		near(qq2.equity, 54.12);
		near(ak2.equity, 45.88);
	});

	it("AA vs KK vs QQ preflop, three-way", () => {
		// trainingsharks.com/matchups/aa-vs-kk-vs-qq, pattern 10:
		// AcAd KhKs QcQd, AA 66.51, KK 18.88, QQ 14.62 equity.
		const result = equity({
			hands: [cards("Ac Ad"), cards("Kh Ks"), cards("Qc Qd")],
		});
		expect(result.boards).toBe(1370754);
		const [aa, kk, qq] = result.hands;
		near(aa.equity, 66.51);
		near(kk.equity, 18.88);
		near(qq.equity, 14.62);
		near(aa.win, 66.37);
		expect(aa.equity + kk.equity + qq.equity).toBeCloseTo(1, 10);
	});
});

describe("equity on later streets", () => {
	it("flop: nut flush draw against a set matches brute force", () => {
		const hands = [cards("Ah 5h"), cards("9c 9d")];
		const board = cards("9s 7h 2h");
		const result = equity({ hands, board });
		expect(result.boards).toBe(990);

		// Independent count with the slow reference evaluator.
		const known = parseCards([...hands.flat(), ...board]);
		const deck = Array.from({ length: 52 }, (_, i) => i).filter(
			(c) => !known.includes(c),
		);
		let drawWins = 0;
		let ties = 0;
		for (let i = 0; i < deck.length; i++) {
			for (let j = i + 1; j < deck.length; j++) {
				const full = [...known.slice(4), deck[i], deck[j]];
				const cmp = compareRanks(
					referenceRank([...known.slice(0, 2), ...full]),
					referenceRank([...known.slice(2, 4), ...full]),
				);
				if (cmp > 0) drawWins++;
				if (cmp === 0) ties++;
			}
		}
		const [draw, set] = result.hands;
		expect(draw.win).toBe(drawWins / 990);
		expect(draw.tie).toBe(ties / 990);
		near(draw.equity, 26.46);
		near(set.equity, 73.54);
	});

	it("turn: counts each river card", () => {
		// Kh Qh needs a heart, but 2h and 3h pair the board and fill up the aces: 7 outs of 44.
		const [draw, made] = equity({
			hands: [cards("Kh Qh"), cards("As Ad")],
			board: cards("Ah 7h 2c 3s"),
		}).hands;
		near(draw.equity, (7 / 44) * 100);
		near(made.equity, (37 / 44) * 100);
	});

	it("river: a board that plays is a tie", () => {
		const result = equity({
			hands: [cards("2c 3d"), cards("4h 5d"), cards("7c 7d")],
			board: cards("Ts Js Qs Ks As"),
		});
		expect(result.boards).toBe(1);
		for (const hand of result.hands) {
			expect(hand.win).toBe(0);
			expect(hand.tie).toBe(1);
			expect(hand.equity).toBeCloseTo(1 / 3, 12);
		}
	});

	it("removes dead cards from the deck", () => {
		const live = equity({
			hands: [cards("Kh Qh"), cards("As Ad")],
			board: cards("Ah 7h 2c 3s"),
		});
		const dead = equity({
			hands: [cards("Kh Qh"), cards("As Ad")],
			board: cards("Ah 7h 2c 3s"),
			dead: cards("4h 5h"),
		});
		expect(live.boards).toBe(44);
		expect(dead.boards).toBe(42);
		// 4h and 5h are dead, leaving 5 heart outs out of 42 rivers.
		near(dead.hands[0].equity, (5 / 42) * 100);
	});
});

describe("equity input and progress", () => {
	it("rejects bad input", () => {
		// Untyped callers can pass a flattened array despite the static API.
		expect(() => equity({ hands: ["As", "Ah", "Ks", "Kh"] as never })).toThrow(
			/Each hand must be an array of 2 cards/,
		);
		// A hand with a hole has length 2 but only one card.
		const holed = new Array(2);
		holed[1] = "As";
		expect(() => equity({ hands: [holed, cards("Ks Kh")] as never })).toThrow(
			/Each card in a hand must be text/,
		);
		expect(() =>
			equity({ hands: [structuredClone(holed), cards("Ks Kh")] as never }),
		).toThrow(/Each card in a hand must be text/);
		expect(() => equity({ hands: [cards("As Ah")] })).toThrow(/2 to 9/);
		expect(() => equity({ hands: [cards("As Ah"), cards("Ks")] })).toThrow(
			/2 cards/,
		);
		expect(() =>
			equity({
				hands: [cards("As Ah"), cards("Ks Kh")],
				board: cards("2c 3c"),
			}),
		).toThrow(/0, 3, 4 or 5/);
		expect(() => equity({ hands: [cards("As Ah"), cards("As Kh")] })).toThrow(
			/Duplicate/,
		);
	});

	it("reports progress synchronously and ends at the total", () => {
		const calls: [number, number][] = [];
		equity({
			hands: [cards("As Ah"), cards("Ks Kh")],
			board: cards("2c 7d 9h"),
			onProgress: (done, total) => calls.push([done, total]),
		});
		expect(calls).toEqual([[990, 990]]);

		const preflop: number[] = [];
		equity({
			hands: [cards("As Ah"), cards("Ks Kh")],
			onProgress: (done) => preflop.push(done),
		});
		expect(preflop.length).toBeGreaterThan(10);
		expect(preflop.at(-1)).toBe(1712304);
	});
});

describe("equity speed", () => {
	it.runIf(!!env?.HAND_REPLAYER_BENCHMARKS)(
		"enumerates heads-up preflop in under 1 second",
		() => {
			equity({ hands: [cards("7c 2d"), cards("8s 3h")] }); // warm up the JIT
			const start = performance.now();
			const result = equity({ hands: [cards("As Ah"), cards("Ks Kh")] });
			const elapsed = performance.now() - start;
			console.log(
				`heads-up preflop exact equity: ${result.boards} boards in ${elapsed.toFixed(0)} ms`,
			);
			expect(elapsed).toBeLessThan(1000);
		},
	);
});
