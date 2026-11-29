import { describe, expect, it } from "vitest";
import {
	type Ctx,
	fitText,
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

describe("characters as a reader sees them", () => {
	const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
	const clusters = (text: string) =>
		Array.from(segmenter.segment(text), (s) => s.segment);
	/** A context whose every character, as a reader sees it, is 10px wide. */
	const seen = {
		font: "",
		letterSpacing: "0px",
		measureText: (text: string) => ({ width: clusters(text).length * 10 }),
	} as unknown as Ctx;
	const THAI = "ผู้เล่นที่ปุ่มเรียกด้วยไพ่ที่ไม่ดี";
	const FAMILY = "👨‍👩‍👧";
	const FLAG = "🇺🇸";
	/** Every character of `lines`, but the ellipses, is whole: one of `text`'s. */
	const whole = (lines: string[], text: string) => {
		const known = new Set(clusters(text));
		return lines
			.flatMap((line) => clusters(line))
			.filter((c) => c !== "…" && c !== " " && !known.has(c));
	};

	it("wraps and cuts Thai, a joined family and a flag between characters", () => {
		for (const text of [THAI.repeat(6), FAMILY.repeat(100), FLAG.repeat(100)]) {
			// Measured by character, and by code point as the review measured.
			for (const measure of [seen, ctx]) {
				const lines = wrapText(measure, text, style, 300, 3);
				expect(lines).toHaveLength(3);
				// The ellipsis is a character of its own, not joined to the last.
				expect(clusters(lines[2]).at(-1)).toBe("…");
				expect(whole(lines, text)).toEqual([]);
				for (const line of lines)
					expect(textWidth(measure, line, style)).toBeLessThanOrEqual(300);
			}
			// Each full line holds 30 characters, the last 29 and the ellipsis.
			const lines = wrapText(seen, text, style, 300, 3);
			expect(clusters(lines[0])).toHaveLength(30);
			expect(clusters(lines[2])).toHaveLength(30);
		}
		const mixed = `Thai ${THAI} family ${FAMILY.repeat(12)} flag ${FLAG.repeat(40)}`;
		for (const measure of [seen, ctx])
			expect(whole(wrapText(measure, mixed, style, 300, 3), mixed)).toEqual([]);
		// Cut to fit, a family stays a family or goes.
		const cut = fitText(
			seen,
			`${"a".repeat(28)}${FAMILY.repeat(3)}`,
			style,
			300,
		);
		expect(cut).toBe(`${"a".repeat(28)}${FAMILY}…`);
		expect(fitText(ctx, `${"a".repeat(27)}${FAMILY}`, style, 300)).toBe(
			`${"a".repeat(27)}…`,
		);
	});

	it("pages a note of them without splitting one, and counts each once", () => {
		const text = `${THAI.repeat(3)} ${FAMILY.repeat(45)} ${FLAG.repeat(45)} end`;
		for (const page of pageText(ctx, text, style, 300, 3))
			expect(whole(page.lines, text)).toEqual([]);
		const pages = pageText(seen, text, style, 300, 3);
		expect(pages.length).toBeGreaterThan(1);
		for (const page of pages) expect(whole(page.lines, text)).toEqual([]);
		const shown = pages
			.flatMap((p) => p.lines)
			.join("")
			.replace(/[\s…]+/g, "");
		expect(shown).toBe(text.replace(/\s+/g, ""));
		expect(pages.reduce((n, p) => n + p.ink, 0)).toBe(
			clusters(text.replace(/\s+/g, "")).length,
		);
	});
});

describe("a page's last line", () => {
	it("doesn't cut a word that fits a line but not beside the ellipsis", () => {
		// The review's note: a 30-character word fits a 300px line by itself.
		const long = "abcdefghijklmnopqrstuvwxyzabcd";
		const text = `aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj kkkk llll ${long} zz yy`;
		const pages = pageText(ctx, text, style, 300, 3);
		const shown = pages.flatMap((p) => p.lines);
		expect(shown).toContain(long);
		expect(pages).toEqual([
			{
				lines: [
					"aaaa bbbb cccc dddd eeee ffff",
					"gggg hhhh iiii jjjj kkkk llll…",
				],
				ink: 48,
			},
			{ lines: [long, "zz yy"], ink: 34 },
		]);
	});

	it("doesn't cut a run of such words either (review N2)", () => {
		// Three 30-character words in a row: none can end a line beside the
		// ellipsis, so the page that holds them ends without one.
		const [x, y, z] = ["x", "y", "z"].map((c) => c.repeat(30));
		const pages = pageText(ctx, `aaaa bbbb ${x} ${y} ${z} end`, style, 300, 3);
		expect(pages.map((p) => p.lines)).toEqual([
			["aaaa bbbb…"],
			[x, y],
			[z, "end"],
		]);
		expect(pages.reduce((n, p) => n + p.ink, 0)).toBe(8 + 90 + 3);
		// With one line a page, such a word stands alone on its page.
		expect(
			pageText(ctx, `${x} ${y} end`, style, 300, 1).map((p) => p.lines),
		).toEqual([[x], [y], ["end"]]);
	});

	it("never cuts a word that fits a line, loses or repeats no character, and ends (review N2)", () => {
		// A small seeded random source, so a failure is the same every run.
		let seed = 63;
		const random = () => {
			seed = (seed * 1103515245 + 12345) % 2 ** 31;
			return seed / 2 ** 31;
		};
		const letters = "abcdefghij";
		for (let n = 0; n < 3000; n++) {
			const words = Array.from(
				{ length: 1 + Math.floor(random() * 14) },
				(_, i) => {
					const r = random();
					// A quarter within a character or two of a line, some much wider.
					const length =
						r < 0.25
							? 29 + Math.floor(random() * 3)
							: r < 0.3
								? 31 + Math.floor(random() * 80)
								: 1 + Math.floor(random() * 8);
					return letters[i % letters.length].repeat(length);
				},
			);
			const text = words.join(" ");
			for (const lines of [1, 2, 3]) {
				const pages = pageText(ctx, text, style, 300, lines);
				const shown = pages.map((p) => p.lines.join(" ").replace(/…/g, ""));
				// Every character once, in order.
				expect(shown.join(" ").replace(/\s+/g, "")).toBe(
					text.replace(/\s+/g, ""),
				);
				expect(pages.reduce((m, p) => m + p.ink, 0)).toBe(
					text.replace(/\s+/g, "").length,
				);
				for (const page of pages) {
					expect(page.lines.length).toBeGreaterThan(0);
					expect(page.lines.length).toBeLessThanOrEqual(lines);
					expect(widest(page.lines)).toBeLessThanOrEqual(300);
				}
				// A word that fits a line is on one line, whole.
				const onLines = pages.flatMap((p) =>
					p.lines.flatMap((l) => l.replace(/…/g, "").split(" ")),
				);
				for (const word of words)
					if (word.length <= 30) expect(onLines, text).toContain(word);
			}
		}
		// 3,000 notes is a lot of work, not a speed check: it took 8 s on CI's
		// runner, past vitest's default 5 s, so it has its own limit.
	}, 120_000);

	it("still cuts a word wider than a line where the line ends", () => {
		const text = `aaaa bbbb ${"x".repeat(70)} done`;
		const pages = pageText(ctx, text, style, 300, 3);
		expect(pages[0].lines).toEqual([
			"aaaa bbbb",
			"x".repeat(30),
			`${"x".repeat(29)}…`,
		]);
	});
});

describe("pageAt with a least time a page", () => {
	it("gives a short last page its least share, taken from the others", () => {
		// The review's note: 225 and 4 characters over 15 s, 262 ms for the last.
		const pages = [{ ink: 225 }, { ink: 4 }];
		// By its share alone, the last page starts at 14.74 s.
		expect(pageAt(pages, 0.98)).toBe(0);
		expect(pageAt(pages, 0.99)).toBe(1);
		// With a least share of 1 s in 15 s, it starts at 14 s.
		const least = 1000 / 15000;
		expect(pageAt(pages, 0.95, least)).toBe(1);
		expect(pageAt(pages, 14 / 15 - 1e-9, least)).toBe(0);
		expect(pageAt(pages, 14 / 15 + 1e-9, least)).toBe(1);
	});

	it("leaves pages alone that all have more than their least share", () => {
		const pages = [{ ink: 30 }, { ink: 10 }];
		for (const read of [0, 0.5, 0.74, 0.75, 0.9, 1])
			expect(pageAt(pages, read, 0.2)).toBe(pageAt(pages, read));
	});

	it("shares the time evenly when the least shares don't all fit", () => {
		const pages = [{ ink: 100 }, { ink: 1 }, { ink: 1 }, { ink: 1 }];
		expect(pageAt(pages, 0.24, 0.5)).toBe(0);
		expect(pageAt(pages, 0.26, 0.5)).toBe(1);
		expect(pageAt(pages, 0.51, 0.5)).toBe(2);
		expect(pageAt(pages, 0.76, 0.5)).toBe(3);
	});

	it("takes the time from the longer pages in proportion", () => {
		// 0.1 each for the two short pages; 0.8 shared 3:1 by the others.
		const pages = [{ ink: 60 }, { ink: 1 }, { ink: 20 }, { ink: 1 }];
		expect(pageAt(pages, 0.6 - 1e-9, 0.1)).toBe(0);
		expect(pageAt(pages, 0.6 + 1e-9, 0.1)).toBe(1);
		expect(pageAt(pages, 0.7 + 1e-9, 0.1)).toBe(2);
		expect(pageAt(pages, 0.9 + 1e-9, 0.1)).toBe(3);
	});
});
