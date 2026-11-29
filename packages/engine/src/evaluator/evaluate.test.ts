import { describe, expect, it } from "vitest";
import { compareRanks, referenceRank } from "../../test/reference";
import { formatCard, parseCard } from "./cards";
import { evaluate, evaluateCodes } from "./evaluate";

const hand = (text: string) => text.split(" ");
const value = (text: string) => evaluate(hand(text)).value;

describe("cards", () => {
	it("round-trips every card", () => {
		for (let code = 0; code < 52; code++) {
			expect(parseCard(formatCard(code))).toBe(code);
		}
	});

	it("rejects bad and duplicate cards", () => {
		expect(() => evaluate(hand("As Ks Qs Js Xs"))).toThrow(/Invalid card/);
		expect(() => evaluate(hand("As As Qs Js Ts"))).toThrow(/Duplicate/);
		expect(() => evaluate(hand("As Ks Qs Js"))).toThrow(/5 to 7/);
		expect(() => evaluateCodes([0, 1, 2, 3, 52])).toThrow(/Invalid card code/);
	});
});

describe("evaluate", () => {
	it("counts every five-card hand in the known category frequencies", () => {
		const counts = Array<number>(9).fill(0);
		for (let a = 0; a < 48; a++) {
			for (let b = a + 1; b < 49; b++) {
				for (let c = b + 1; c < 50; c++) {
					for (let d = c + 1; d < 51; d++) {
						for (let e = d + 1; e < 52; e++) {
							counts[evaluateCodes([a, b, c, d, e]) >> 20]++;
						}
					}
				}
			}
		}
		expect(counts).toEqual([
			1_302_540, 1_098_240, 123_552, 54_912, 10_200, 5_108, 3_744, 624, 40,
		]);
	});

	it.each([
		["2c 3d 4h 5s 7c 9d Jh", "High Card", "High Card, Jack"],
		["Kc Kd 4h 5s 7c 9d Jh", "Pair", "Pair of Kings"],
		["Kc Kd 5h 5s 7c 9d Jh", "Two Pair", "Two Pair, Kings and Fives"],
		["7c 7d 7h 5s 2c 9d Jh", "Three of a Kind", "Three of a Kind, Sevens"],
		["6c 7d 8h 9s Tc 2d 2h", "Straight", "Straight, Ten High"],
		["Ah 9h 6h 4h 2h Kd Qc", "Flush", "Flush, Ace High"],
		["Kc Kd Kh 5s 5c 9d Jh", "Full House", "Full House, Kings full of Fives"],
		["Qc Qd Qh Qs 5c 9d Jh", "Four of a Kind", "Four of a Kind, Queens"],
		["5d 6d 7d 8d 9d Ac Ah", "Straight Flush", "Straight Flush, Nine High"],
		["Ts Js Qs Ks As 2c 2d", "Straight Flush", "Royal Flush"],
	])("ranks %s as %s", (cards, category, name) => {
		const result = evaluate(hand(cards));
		expect(result.category).toBe(category);
		expect(result.name).toBe(name);
	});

	it("orders the nine categories", () => {
		const ladder = [
			"2c 3d 4h 5s 7c 9d Jh",
			"Kc Kd 4h 5s 7c 9d Jh",
			"Kc Kd 5h 5s 7c 9d Jh",
			"7c 7d 7h 5s 2c 9d Jh",
			"6c 7d 8h 9s Tc 2d 2h",
			"Ah 9h 6h 4h 2h Kd Qc",
			"Kc Kd Kh 5s 5c 9d Jh",
			"Qc Qd Qh Qs 5c 9d Jh",
			"5d 6d 7d 8d 9d Ac Ah",
		].map(value);
		for (let i = 1; i < ladder.length; i++) {
			expect(ladder[i]).toBeGreaterThan(ladder[i - 1]);
		}
	});

	it("compares kickers", () => {
		expect(value("Ac Kd 8h 8s 5c 3d 2h")).toBeGreaterThan(
			value("Ac Qd 8h 8s 5c 3d 2h"),
		);
		expect(value("Kc Kd 5h 5s Ac 3d 2h")).toBeGreaterThan(
			value("Kc Kd 5h 5s Qc 3d 2h"),
		);
		expect(value("9c 9d 9h As 2c 3d 7h")).toBeGreaterThan(
			value("9c 9d 9h Ks Qc 3d 7h"),
		);
		expect(value("Ah Th 6h 4h 2h")).toBeGreaterThan(value("Ah 9h 8h 7h 5h"));
		// Two pair: the best kicker can be the rank of a third pair.
		expect(value("Kc Kd 5h 5s 9c 9d 2h")).toBe(value("Kc Kd 9h 9s 5c 2d 3h"));
		expect(value("Kc Kd 9h 9s 5c 5d Ah")).toBeGreaterThan(
			value("Kc Kd 9h 9s 5c 5d Qh"),
		);
		// Kickers beyond the fifth card do not count.
		expect(value("Ac Kd Qh 9s 7c 3d 2h")).toBe(value("Ac Kd Qh 9s 7c 4d 3h"));
		// Two trips make a full house with the lower trips as the pair.
		expect(evaluate(hand("Kc Kd Kh 5s 5c 5d Jh")).name).toBe(
			"Full House, Kings full of Fives",
		);
	});

	it("treats the wheel as the lowest straight", () => {
		const wheel = evaluate(hand("Ac 2d 3h 4s 5c Kd Kh"));
		expect(wheel.name).toBe("Straight, Five High");
		expect(wheel.value).toBeLessThan(value("2c 3d 4h 5s 6c Kd Kh"));
		expect(wheel.value).toBeGreaterThan(value("Ac Ad Ah 4s 5c Kd 9h"));
		expect(evaluate(hand("Ah 2h 3h 4h 5h Kd Kc")).name).toBe(
			"Straight Flush, Five High",
		);
	});

	it("lets the board play", () => {
		const board = hand("Ts Js Qs Ks As");
		expect(value([...board, "2c", "3d"].join(" "))).toBe(
			value([...board, "7h", "8h"].join(" ")),
		);
		const straight = hand("5c 6d 7h 8s 9c");
		expect(value([...straight, "2c", "2d"].join(" "))).toBe(
			value([...straight, "Kh", "Ad"].join(" ")),
		);
		expect(value([...straight, "2c", "2d"].join(" "))).toBeLessThan(
			value([...straight, "Th", "Ad"].join(" ")),
		);
	});

	it("agrees with a brute-force reference on random hands", () => {
		let seed = 12345;
		const random = () => {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed;
		};
		const deal = () => {
			const deck = Array.from({ length: 52 }, (_, i) => i);
			for (let i = 51; i > 0; i--) {
				const j = random() % (i + 1);
				[deck[i], deck[j]] = [deck[j], deck[i]];
			}
			return deck.slice(0, 7);
		};
		const categories = new Set<number>();
		let previous = deal();
		for (let n = 0; n < 20000; n++) {
			const cards = deal();
			const fast = evaluateCodes(cards);
			const slow = referenceRank(cards);
			categories.add(slow[0]);
			expect(fast >> 20).toBe(slow[0]);
			expect(Math.sign(fast - evaluateCodes(previous))).toBe(
				compareRanks(slow, referenceRank(previous)),
			);
			previous = cards;
		}
		expect(categories.size).toBeGreaterThanOrEqual(8);
		// This checks values, not speed. Its 20,000 hands took 1.3 s on a
		// developer's Mac and 2.3 to 3.1 s in CI, and 9.5 and 11.7 s on a loaded
		// machine, past vitest's default 5 s (review of #68, R2). The time
		// limit only stops a test that hangs.
	}, 120_000);
});
