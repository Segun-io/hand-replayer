import { describe, expect, it } from "vitest";
import { textWidthEm } from "../test/font";
import { boldWidth, listed, UNLISTED } from "./metrics";

describe("the widths the table keeps of its font", () => {
	it("are the font file's own advances, for every character listed", () => {
		// Every digit and sign of an amount or a percentage, and the capitals a
		// currency code is written in.
		expect(listed).toEqual(
			expect.arrayContaining([
				..."0123456789,.-% $€£ABCDEFGHIJKLMNOPQRSTUVWXYZ",
			]),
		);
		for (const char of listed)
			expect(boldWidth(char), char).toBe(textWidthEm(char, 700));
	});

	it("adds the advances up, as the tests' own measure does", () => {
		for (const text of [
			"100.4 BB",
			"$1,234.56",
			"21,925,000",
			"99.9%",
			"-€3.40",
		])
			expect(boldWidth(text), text).toBeCloseTo(textWidthEm(text, 700), 10);
	});

	it("counts a character it doesn't list as wider than the font draws any ASCII one", () => {
		for (let code = 0x20; code < 0x7f; code++)
			expect(
				textWidthEm(String.fromCharCode(code), 700),
				String.fromCharCode(code),
			).toBeLessThan(UNLISTED);
		expect(boldWidth("1.50 inr")).toBeCloseTo(
			boldWidth("1.50 ") + 3 * UNLISTED,
			10,
		);
		// A character the font's Latin file doesn't have counts the same.
		expect(boldWidth("฿")).toBe(UNLISTED);
	});
});
