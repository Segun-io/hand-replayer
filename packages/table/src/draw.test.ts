import { describe, expect, it } from "vitest";
import { type Ctx, type TextStyle, textWidth, wrapText } from "./draw";

/** A context whose every character is 10px wide. */
const ctx = {
	font: "",
	letterSpacing: "0px",
	measureText: (text: string) => ({ width: Array.from(text).length * 10 }),
} as unknown as Ctx;
const style: TextStyle = { size: 20, weight: 500, color: "#000" };
const wrap = (text: string, maxWidth = 300, maxLines = 3) =>
	wrapText(ctx, text, style, maxWidth, maxLines);
const widest = (lines: string[]) =>
	Math.max(...lines.map((line) => textWidth(ctx, line, style)));

describe("wrapText", () => {
	it("breaks between words and leaves short text alone", () => {
		expect(wrap("A short note.")).toEqual(["A short note."]);
		expect(wrap("one two three four five six seven eight nine ten")).toEqual([
			"one two three four five six",
			"seven eight nine ten",
		]);
	});

	it("ends the last line with an ellipsis when the text is longer", () => {
		const lines = wrap(Array(40).fill("word").join(" "));
		expect(lines).toHaveLength(3);
		expect(lines[2].endsWith("…")).toBe(true);
		expect(widest(lines)).toBeLessThanOrEqual(300);
	});

	it("breaks a word that is wider than a line, so no line is wider than the bubble", () => {
		// The review's input: a 120-character word, then other words.
		const link = `https://example.com/${"a".repeat(100)}`;
		expect(link).toHaveLength(120);
		const lines = wrap(`${link} and then some more words`);
		expect(lines).toHaveLength(3);
		expect(widest(lines)).toBeLessThanOrEqual(300);
		expect(lines[0]).toBe(link.slice(0, 30));
		expect(lines[1]).toBe(link.slice(30, 60));
		expect(lines[2]).toBe(`${link.slice(60, 89)}…`);
	});

	it("starts a long word on a line of its own and goes on after it", () => {
		const lines = wrap(`See ${"x".repeat(40)} for more`, 300, 4);
		expect(lines).toEqual([
			"See",
			"x".repeat(30),
			`${"x".repeat(10)} for more`,
		]);
	});

	it("keeps a long word to the one line there is", () => {
		const lines = wrap("y".repeat(80), 300, 1);
		expect(lines).toEqual([`${"y".repeat(29)}…`]);
	});

	it("never cuts an emoji in half", () => {
		const lines = wrap("🂡".repeat(80), 300, 2);
		expect(lines).toEqual(["🂡".repeat(30), `${"🂡".repeat(29)}…`]);
	});
});
