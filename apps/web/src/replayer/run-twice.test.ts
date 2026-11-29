import { equity as exactEquity, formatAmount } from "@hand-replayer/engine";
import { buildTimeline } from "@hand-replayer/table";
import { headsUpCash, runTwice } from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import { equityRun, equityRunText, spotAt } from "./equity";
import { logRows, namesOf } from "./hand-text";

// What the page says about a hand run twice: the log's rows and the equity
// of the run on the table.
const timeline = buildTimeline(runTwice, { showCards: "known" });
const names = namesOf(timeline, false);
const rows = logRows(timeline, names, (n) => formatAmount(n, runTwice));
const stepOf = (kind: string, street: string, run?: 1 | 2) => {
	const frame = timeline.frames.find(
		(f) => f.kind === kind && f.street === street && f.run === run,
	);
	if (!frame) throw new Error(`No ${kind} step on the ${street}`);
	return frame.step;
};

describe("the log of a hand run twice", () => {
	it("names the run on each street after the shared cards, with that run's cards", () => {
		const streets = rows
			.filter((row) => row.kind === "street")
			.map((row) => [row.text, row.cards, row.run]);
		expect(streets).toEqual([
			["Flop", ["Kc", "Qd", "5d"], undefined],
			["Turn · run 1", ["8d"], 1],
			["River · run 1", ["2s"], 1],
			["Turn · run 2", ["5s"], 2],
			["River · run 2", ["Jd"], 2],
		]);
	});

	it("gives each run's award its own row, with what that run paid", () => {
		const awards = rows.filter((row) => row.kind === "award");
		expect(awards.map((row) => [row.text, row.run])).toEqual([
			["Run 1: Ferreira wins $198.88", 1],
			["Run 2: Tindall wins $198.87", 2],
		]);
		// The second run's steps come after the first run's award.
		expect(rows.map((row) => row.step)).toEqual(
			timeline.frames.map((f) => f.step),
		);
		expect(stepOf("street", "turn", 2)).toBe(stepOf("award", "river", 1) + 1);
	});

	it("leaves a hand with one board as it was", () => {
		const plain = buildTimeline(headsUpCash, { showCards: "known" });
		const once = logRows(plain, namesOf(plain, false), String);
		expect(once.every((row) => !("run" in row))).toBe(true);
		expect(
			once.filter((row) => row.kind === "street").map((r) => r.text),
		).toEqual(["Flop", "Turn"]);
		expect(once.at(-1)?.text).toBe("Vesper wins 10100");
	});
});

describe("equity in a hand run twice", () => {
	const spot = (kind: string, street: string, run?: 1 | 2) => {
		const found = spotAt(timeline, stepOf(kind, street, run));
		if (!found) throw new Error("No equity at this step");
		return found;
	};

	it("is on the first board until the first run is paid", () => {
		expect(spot("showdown", "flop")).toMatchObject({
			board: ["Kc", "Qd", "5d"],
			dead: [],
		});
		expect(spot("street", "turn", 1)).toMatchObject({
			board: ["Kc", "Qd", "5d", "8d"],
			dead: [],
		});
		expect(spot("award", "river", 1)).toMatchObject({
			board: ["Kc", "Qd", "5d", "8d", "2s"],
			dead: [],
		});
	});

	it("is on the second board during the second run, without the first run's cards in the deck", () => {
		const turn = spot("street", "turn", 2);
		expect(turn).toMatchObject({
			seats: [4, 6],
			hands: [
				["Qs", "Qc"],
				["Ad", "Kd"],
			],
			board: ["Kc", "Qd", "5d", "5s"],
			dead: ["8d", "2s"],
		});
		// The hero has a full house; a king is the villain's only way out: two
		// kings among the 42 cards left, where a deck with the first run's
		// cards back in it would have 44.
		const { hands } = exactEquity(turn);
		expect(hands[1].equity).toBeCloseTo(2 / 42, 10);
		expect(spot("award", "river", 2)).toMatchObject({
			board: ["Kc", "Qd", "5d", "5s", "Jd"],
			dead: ["8d", "2s"],
		});
		// Each board is its own spot, so each is worked out: before the flop,
		// the flop, and the turn and the river of each run.
		const keys = timeline.frames.flatMap(
			(f) => spotAt(timeline, f.step)?.key ?? [],
		);
		expect(new Set(keys).size).toBe(6);
	});

	it("says which run it is for on the steps of one run, and only there", () => {
		expect(timeline.frames.map((f) => equityRun(timeline, f.step))).toEqual(
			timeline.frames.map((f) => f.run ?? null),
		);
		expect(timeline.frames.filter((f) => f.run).length).toBe(6);
		expect(equityRunText(2)).toBe("Equity is for run 2.");
		// A hand with one board never says it.
		const plain = buildTimeline(headsUpCash, { showCards: "known" });
		expect(plain.frames.some((f) => equityRun(plain, f.step))).toBe(false);
	});
});
