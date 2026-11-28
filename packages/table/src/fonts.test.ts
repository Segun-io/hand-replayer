import { describe, expect, it } from "vitest";
import { loadTableFonts } from "./fonts";

/** A font set that has a face for each of the given weights. */
const fontSet = (weights: number[]) => {
	const asked: [font: string, text: string | undefined][] = [];
	const set = {
		load: async (font: string, text?: string) => {
			asked.push([font, text]);
			return weights.some((w) => font.startsWith(`${w} `)) ? [{}] : [];
		},
	} as unknown as FontFaceSet;
	return { set, asked };
};

describe("loadTableFonts", () => {
	it("loads every weight the table draws with, for the text it is given", async () => {
		const { set, asked } = fontSet([500, 600, 700]);
		await loadTableFonts("Lucía", set);
		expect(asked).toEqual([
			['500 16px "Barlow Semi Condensed"', "Aa0 Lucía"],
			['600 16px "Barlow Semi Condensed"', "Aa0 Lucía"],
			['700 16px "Barlow Semi Condensed"', "Aa0 Lucía"],
		]);
	});

	it("rejects when the font is not there, instead of drawing with a fallback", async () => {
		await expect(loadTableFonts("", fontSet([]).set)).rejects.toThrow(
			/no face for weight 500, 600, 700\. Import "@hand-replayer\/table\/fonts\.css"/,
		);
		await expect(loadTableFonts("", fontSet([500, 700]).set)).rejects.toThrow(
			/no face for weight 600\./,
		);
	});

	it("passes on a font file that fails to load", async () => {
		const set = {
			load: () => Promise.reject(new Error("NetworkError")),
		} as unknown as FontFaceSet;
		await expect(loadTableFonts("", set)).rejects.toThrow("NetworkError");
	});

	it("asks for a font set where there is no document", async () => {
		// Vitest runs these in Node, which is like a worker in this respect.
		await expect(loadTableFonts()).rejects.toThrow(/pass one/);
	});
});
