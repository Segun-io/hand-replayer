import { describe, expect, it } from "vitest";
import { headsUpCash, nineHanded, sidePotShowdown } from "./fixtures";
import { positionNames } from "./positions";

describe("positionNames", () => {
	it("names a six-handed table", () => {
		expect(positionNames(sidePotShowdown)).toEqual({
			1: "UTG",
			2: "HJ",
			3: "CO",
			4: "BTN",
			5: "SB",
			6: "BB",
		});
	});

	it("names a nine-handed table", () => {
		expect(positionNames(nineHanded)).toEqual({
			1: "SB",
			2: "BB",
			3: "UTG",
			4: "UTG+1",
			5: "UTG+2",
			6: "LJ",
			7: "HJ",
			8: "CO",
			9: "BTN",
		});
	});

	it("names the button the small blind heads-up", () => {
		expect(positionNames(headsUpCash)).toEqual({ 1: "SB", 2: "BB" });
	});
});
