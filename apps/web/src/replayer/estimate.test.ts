import type { HandRecord } from "@hand-replayer/engine";
import { buildTimeline } from "@hand-replayer/table";
import { sidePotShowdown } from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import { estimateLine } from "./hand-text";

// The line under the players when what each pot pays is an estimate of the
// site's split of the rake (issue #97; docs/design/replayer.md, "When the
// amounts won are estimated"). `sidePotShowdown` has a main pot and a side
// pot that two players win; it is given a rake and a site here.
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
	});
});
