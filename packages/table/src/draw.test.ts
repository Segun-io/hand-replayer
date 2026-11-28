import { describe, expect, it } from "vitest";
import {
	type Ctx,
	pageAt,
	pageText,
	type TextStyle,
	textWidth,
	wrapText,
} from "./draw";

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

describe("pageText", () => {
	const ink = (text: string) => text.replace(/[\s…]+/g, "");
	const words = Array.from({ length: 60 }, (_, i) => `w${i}`).join(" ");

	it("gives a note that fits one page, the lines wrapText draws", () => {
		expect(pageText(ctx, "A short note.", style, 300, 3)).toEqual([
			{ lines: ["A short note."], ink: 11 },
		]);
	});

	it("starts with what wrapText draws and carries on where each page is cut", () => {
		const pages = pageText(ctx, words, style, 300, 3);
		expect(pages.length).toBeGreaterThan(1);
		expect(pages[0].lines).toEqual(wrap(words));
		for (const [i, page] of pages.entries()) {
			expect(page.lines.length).toBeLessThanOrEqual(3);
			expect(widest(page.lines)).toBeLessThanOrEqual(300);
			if (i > 0) expect(page.lines[0].startsWith("…")).toBe(true);
			if (i < pages.length - 1)
				expect(page.lines.at(-1)?.endsWith("…")).toBe(true);
		}
		// Every character of the note is on exactly one page, in order.
		expect(pages.map((p) => ink(p.lines.join(""))).join("")).toBe(ink(words));
		expect(pages.reduce((n, p) => n + p.ink, 0)).toBe(ink(words).length);
	});

	it("pages a word too wide for a line", () => {
		const link = `https://example.com/${"a".repeat(200)}`;
		const pages = pageText(ctx, `${link} then words`, style, 300, 3);
		expect(pages.map((p) => ink(p.lines.join(""))).join("")).toBe(
			ink(`${link}thenwords`),
		);
	});

	it("shows each page for its share of the text", () => {
		const pages = [{ ink: 30 }, { ink: 10 }];
		expect(pageAt(pages, 0)).toBe(0);
		expect(pageAt(pages, 0.74)).toBe(0);
		expect(pageAt(pages, 0.75)).toBe(1);
		expect(pageAt(pages, 1)).toBe(1);
		expect(pageAt([{ ink: 5 }], 1)).toBe(0);
	});
});
