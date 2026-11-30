import type { HandRecord } from "@hand-replayer/engine";
import { buildTimeline } from "@hand-replayer/table";
import { foldShows, runTwice } from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import { scrubMarks } from "./scrubber";

// Each mark as the street it marks, or the record's action at its step.
const marksOf = (record: HandRecord) => {
	const timeline = buildTimeline(record);
	return scrubMarks(timeline).map((mark) => {
		const frame = timeline.frames[mark.step];
		if (mark.kind === "street") {
			expect(frame.kind).toBe(
				mark.street === "showdown" ? "showdown" : "street",
			);
			return mark.street;
		}
		const action = record.actions[frame.actions[0]];
		return `${action.street} ${action.type} by ${action.seat}`;
	});
};

describe("the scrubber's marks", () => {
	it("mark where each street and the showdown begin, and every bet, raise and all-in", () => {
		// Checks, calls, folds and posts have no mark; the river call puts
		// Lindqvist all in, so it has one.
		expect(marksOf(foldShows)).toEqual([
			"preflop raise by 1",
			"preflop raise by 2",
			"flop",
			"flop bet by 2",
			"turn",
			"turn bet by 1",
			"river",
			"river bet by 1",
			"river call by 3",
			"showdown",
		]);
	});

	it("mark no street in a hand that ends before the flop", () => {
		const record: HandRecord = {
			...foldShows,
			actions: [
				...foldShows.actions.slice(0, 5),
				{ seat: 3, street: "preflop", type: "fold" },
				{ seat: 1, street: "preflop", type: "fold" },
			],
			board: {},
			showdown: [],
		};
		expect(marksOf(record)).toEqual([
			"preflop raise by 1",
			"preflop raise by 2",
		]);
	});

	it("mark a street once in a hand run twice", () => {
		expect(marksOf(runTwice)).toEqual([
			"preflop raise by 4",
			"preflop raise by 6",
			"flop",
			"flop bet by 6",
			"flop raise by 4",
			"flop raise by 6",
			"showdown",
			"turn",
			"river",
		]);
	});
});
