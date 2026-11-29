import { afterEach, describe, expect, it, vi } from "vitest";
import type { Ctx, TextStyle } from "./draw";

/** A context whose every code point is 10px wide. */
const ctx = {
	font: "",
	letterSpacing: "0px",
	measureText: (text: string) => ({ width: Array.from(text).length * 10 }),
} as unknown as Ctx;
const style: TextStyle = { size: 20, weight: 500, color: "#000" };

describe("without Intl.Segmenter (review N6)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.resetModules();
	});

	it("counts and wraps by code points", async () => {
		vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined });
		vi.resetModules();
		const { graphemes } = await import("./text");
		const { pageText, wrapText } = await import("./draw");
		// A single emoji stays whole; a joined one is its code points.
		expect(graphemes("a🂡")).toEqual(["a", "🂡"]);
		expect(graphemes("👨‍👩‍👧")).toHaveLength(5);
		// A word wider than a line is broken between code points, never inside
		// one (no lone surrogate), and nothing is lost.
		const cards = "🂡".repeat(45);
		const lines = wrapText(ctx, cards, style, 300, 3);
		expect(lines).toEqual(["🂡".repeat(30), "🂡".repeat(15)]);
		const pages = pageText(ctx, `${cards} ${cards}`, style, 300, 1);
		expect(pages.map((p) => p.lines.join("").replace(/…/g, "")).join("")).toBe(
			cards + cards,
		);
		expect(pages.reduce((n, p) => n + p.ink, 0)).toBe(90);
	});

	it("uses the segmenter where there is one", async () => {
		const { graphemes } = await import("./text");
		expect(graphemes("👨‍👩‍👧🇺🇸")).toEqual(["👨‍👩‍👧", "🇺🇸"]);
	});
});
