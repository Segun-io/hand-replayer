import { describe, expect, it } from "vitest";
import { headsUpCash, nineHanded, sidePotShowdown } from "./fixtures";
import { formatAmount } from "./format";
import { positionNames } from "./positions";

describe("formatAmount", () => {
	const chips = { bb: 1000, currency: "chips" };
	const usd = { bb: 200, currency: "USD" };

	it("groups chips in threes", () => {
		expect(formatAmount(950, chips)).toBe("950");
		expect(formatAmount(12500, chips)).toBe("12,500");
		expect(formatAmount(1250000, chips)).toBe("1,250,000");
		expect(formatAmount(0, chips)).toBe("0");
	});

	it("writes cash from minor units with two decimals", () => {
		expect(formatAmount(24350, usd)).toBe("$243.50");
		expect(formatAmount(100, usd)).toBe("$1.00");
		expect(formatAmount(123456789, { bb: 200, currency: "EUR" })).toBe(
			"€1,234,567.89",
		);
		expect(formatAmount(340, { bb: 200, currency: "INR" })).toBe("3.40 INR");
	});

	it("writes big blinds with at most two decimals", () => {
		expect(formatAmount(2200, chips, "bb")).toBe("2.2 BB");
		expect(formatAmount(55400, chips, "bb")).toBe("55.4 BB");
		expect(formatAmount(100000, chips, "bb")).toBe("100 BB");
		expect(formatAmount(24350, usd, "bb")).toBe("121.75 BB");
		expect(formatAmount(1333, chips, "bb")).toBe("1.33 BB");
		expect(formatAmount(1500000, chips, "bb")).toBe("1,500 BB");
	});
});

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
