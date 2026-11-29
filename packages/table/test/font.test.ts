import { describe, expect, it } from "vitest";
import { textWidthEm } from "./font";

describe("the font's widths, read from its file", () => {
	// What Chromium's `measureText` gives for the bundled font at 100px (so in
	// hundredths of the size), kerning included. Measured once for issue #107.
	it.each([
		["100.4 BB", 700, 0, 3.421],
		["79.1%", 700, 0, 2.294],
		["99.9%", 700, 0, 2.488],
		["$1,234.56", 700, 0, 3.811],
		["49,600", 700, 0, 2.774],
		["6,295,000", 700, 0, 3.932],
		["WINS $1,023.62", 700, 0.04, 6.654],
		["RAISE 6,295,000", 700, 0.04, 7.138],
		["1+2", 700, 0.04, 1.393],
		["MAIN 00,000  ·  SIDE 00,000", 600, 0.06, 12.348],
		["UTG+1", 600, 0.06, 2.659],
		["WINS 17,275,000", 700, 0.04, 7.066],
		["TheMightyQuinnOfKent", 500, 0, 8.942],
	])(
		"measures %s at weight %i as a canvas does",
		(text, weight, tracking, em) => {
			// Kerning only ever tightens these texts, so the sum of the advances
			// is the canvas's width or a little more: never less.
			const width = textWidthEm(text, weight, tracking);
			expect(width / em).toBeGreaterThan(0.999);
			expect(width / em).toBeLessThan(1.015);
		},
	);

	it("refuses a character the font's Latin file doesn't have", () => {
		expect(() => textWidthEm("ผู้เล่น", 500)).toThrow(/has no/);
	});
});
