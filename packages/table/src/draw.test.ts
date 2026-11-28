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
	/** The words each page shows, without the ellipses it adds. */
	const wordsOf = (pages: { lines: string[] }[]) =>
		pages.map((p) =>
			p.lines.join(" ").replace(/^…|…$/g, "").split(" ").filter(Boolean),
		);

	it("gives a note that fits one page, the lines wrapText draws", () => {
		expect(pageText(ctx, "A short note.", style, 300, 3)).toEqual([
			{ lines: ["A short note."], ink: 11 },
		]);
		const link = `see https://example.com/${"a".repeat(40)} ok`;
		for (const text of [
			"one two three four five six seven eight nine ten",
			words.slice(0, 80),
			link,
		])
			expect(pageText(ctx, text, style, 300, 3)[0].lines).toEqual(wrap(text));
	});

	it("has no page for a note of only white space", () => {
		expect(pageText(ctx, "  \n ", style, 300, 3)).toEqual([]);
	});

	it("turns each page between two words, and carries on where it was cut", () => {
		const pages = pageText(ctx, words, style, 300, 3);
		expect(pages.length).toBeGreaterThan(1);
		expect(pages[0].lines).toEqual([
			"w0 w1 w2 w3 w4 w5 w6 w7 w8 w9",
			"w10 w11 w12 w13 w14 w15 w16",
			"w17 w18 w19 w20 w21 w22 w23…",
		]);
		expect(pages[1].lines[0].startsWith("…w24 ")).toBe(true);
		for (const [i, page] of pages.entries()) {
			expect(page.lines.length).toBeLessThanOrEqual(3);
			expect(widest(page.lines)).toBeLessThanOrEqual(300);
			if (i > 0) expect(page.lines[0].startsWith("…")).toBe(true);
			if (i < pages.length - 1)
				expect(page.lines.at(-1)?.endsWith("…")).toBe(true);
		}
		// Every word of the note is on exactly one page, whole and in order.
		expect(wordsOf(pages).flat()).toEqual(words.split(" "));
		expect(pages.reduce((n, p) => n + p.ink, 0)).toBe(ink(words).length);
		expect(pages.at(-1)?.lines.at(-1)?.endsWith("w59")).toBe(true);
	});

	it("cuts only a word too wide for a line", () => {
		const link = `https://example.com/${"a".repeat(200)}`;
		const text = `Look at ${link} then words`;
		const pages = pageText(ctx, text, style, 300, 3);
		expect(pages.map((p) => ink(p.lines.join(""))).join("")).toBe(ink(text));
		expect(pages.reduce((n, p) => n + p.ink, 0)).toBe(ink(text).length);
		// The words around the link are whole.
		expect(pages[0].lines[0]).toBe("Look at");
		expect(pages.at(-1)?.lines.at(-1)?.endsWith(" then words")).toBe(true);
	});

	it("never cuts the end of a note to make room for an ellipsis", () => {
		// "…" is 6px and the card 20px, so the last line without its card and
		// with an ellipsis is narrower than the line itself.
		const narrow = {
			font: "",
			letterSpacing: "0px",
			measureText: (text: string) => ({
				width: Array.from(text).reduce(
					(w, c) => w + (c === "…" ? 6 : c === "🂡" ? 20 : 10),
					0,
				),
			}),
		} as unknown as Ctx;
		const text = `${"a".repeat(29)} ${"b".repeat(29)} ${"c".repeat(29)}🂡`;
		const pages = pageText(narrow, text, style, 300, 3);
		expect(pages.map((p) => ink(p.lines.join(""))).join("")).toBe(ink(text));
		// By whole characters: the card is one.
		expect(pages.reduce((n, p) => n + p.ink, 0)).toBe(88);
		expect(pages.at(-1)?.lines).toEqual(["…🂡"]);
		// And a note that just fits is shown whole, with no ellipsis.
		const fits = `${"a".repeat(29)} ${"b".repeat(29)} ${"c".repeat(28)}🂡`;
		expect(pageText(narrow, fits, style, 300, 3)).toEqual([
			{ lines: fits.split(" "), ink: 87 },
		]);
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
