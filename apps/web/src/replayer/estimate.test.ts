import type { HandRecord } from "@hand-replayer/engine";
import { buildTimeline } from "@hand-replayer/table";
import { runTwice, sidePotShowdown } from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import { estimateLine } from "./hand-text";

// The line under the players when what the pots pay is an estimate of what
// the site paid (issue #97; docs/design/replayer.md, "When the amounts won
// are estimated"). `sidePotShowdown` has a main pot and a side pot that two
// players win; it is given a rake and a site here.
const source = (site: string) => ({
	site,
	originalHandId: "999000000901",
	playedAt: "2026-11-28T12:00:00.000Z",
});
const from = (site: string): HandRecord => ({
	...sidePotShowdown,
	rake: 300,
	source: {
		site,
		originalHandId: "999000000901",
		playedAt: "2026-11-28T12:00:00.000Z",
	},
});

describe("estimateLine", () => {
	it("is on every step from the first that pays a pot, naming the site", () => {
		for (const site of ["PokerStars", "GGPoker"]) {
			const timeline = buildTimeline(from(site));
			const award = timeline.frames.findIndex((f) => f.kind === "award");
			expect(award).toBeGreaterThan(0);
			expect(estimateLine(timeline, award - 1)).toBeNull();
			for (const step of [award, timeline.frames.length - 1])
				expect(estimateLine(timeline, step)).toBe(
					`The hand keeps only its total rake, not how ${site} took it from each pot, so what each pot pays here is an estimate and may differ from the history's.`,
				);
		}
	});

	it("is on no hand whose split can't change what anyone gets, or that has no site", () => {
		const award = (record: HandRecord) => {
			const timeline = buildTimeline(record);
			return estimateLine(timeline, timeline.frames.length - 1);
		};
		expect(award({ ...from("PokerStars"), rake: 0 })).toBeNull();
		expect(award({ ...sidePotShowdown, rake: 300 })).toBeNull();
		expect(award(sidePotShowdown)).toBeNull();
		// A raked pot run twice whose runs two players win, from PokerStars.
		expect(award({ ...runTwice, source: source("PokerStars") })).toBeNull();
	});

	it("says a GGPoker pot paid to two players is an estimate (review of #127, R2)", () => {
		// `runTwice` is raked, and its runs are won by two players.
		const last = (record: HandRecord) => {
			const timeline = buildTimeline(record);
			return estimateLine(timeline, timeline.frames.length - 1);
		};
		const shared =
			"GGPoker doesn't always split a pot between players as the table does, so what each of them is paid here is an estimate and may differ from the history's.";
		expect(last({ ...runTwice, source: source("GGPoker") })).toBe(shared);
		// Side pots shared too, so the rake's split is estimated as well: both
		// sentences, the rake's first. Every hand shown plays the board.
		expect(
			last({
				...from("GGPoker"),
				board: { flop: ["Ah", "Kh", "Qh"], turn: "Jh", river: "Th" },
			}),
		).toBe(
			`The hand keeps only its total rake, not how GGPoker took it from each pot, so what each pot pays here is an estimate and may differ from the history's. ${shared}`,
		);
	});
});
