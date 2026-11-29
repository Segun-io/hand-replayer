// The real widths of the table's font, for tests that need to know how wide
// a text is drawn without a browser. They are read from the font files the
// table bundles (`@fontsource/barlow-semi-condensed`), so they are the widths
// a canvas draws with and can't go stale.
//
// A width is the sum of the characters' advances. A canvas also applies the
// font's kerning, which this leaves out. Kerning tightens the texts the
// table draws by up to 1.3% and widens none of them (`font.test.ts`, against
// Chromium's `measureText`), so a width from here is the drawn width or a
// little more: a text that fits by these widths fits on a canvas.
//
// Only the tests read files: the table itself has no use for Node.
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { inflateSync } from "node:zlib";

const require = createRequire(import.meta.url);

/** Reads the tables of a WOFF file, inflating the ones it stores deflated. */
function tables(file: Buffer): Map<string, Buffer> {
	if (file.toString("latin1", 0, 4) !== "wOFF")
		throw new Error("Not a WOFF file");
	const found = new Map<string, Buffer>();
	for (let i = 0; i < file.readUInt16BE(12); i++) {
		const entry = 44 + i * 20;
		const [offset, stored, length] = [4, 8, 12].map((at) =>
			file.readUInt32BE(entry + at),
		);
		const data = file.subarray(offset, offset + stored);
		found.set(
			file.toString("latin1", entry, entry + 4),
			stored < length ? inflateSync(data) : data,
		);
	}
	return found;
}

/** The glyph of each character, from the font's Unicode `cmap` (format 4). */
function glyphs(cmap: Buffer): Map<number, number> {
	const map = new Map<number, number>();
	for (let i = 0; i < cmap.readUInt16BE(2); i++) {
		const table = cmap.readUInt32BE(4 + i * 8 + 4);
		if (cmap.readUInt16BE(table) !== 4) continue;
		const segments = cmap.readUInt16BE(table + 6) / 2;
		const ends = table + 14;
		const starts = ends + segments * 2 + 2;
		const deltas = starts + segments * 2;
		const offsets = deltas + segments * 2;
		for (let s = 0; s < segments; s++) {
			const start = cmap.readUInt16BE(starts + s * 2);
			const end = cmap.readUInt16BE(ends + s * 2);
			const delta = cmap.readUInt16BE(deltas + s * 2);
			const offset = cmap.readUInt16BE(offsets + s * 2);
			for (let code = start; code <= end && code < 0xffff; code++) {
				const glyph = offset
					? cmap.readUInt16BE(offsets + s * 2 + offset + (code - start) * 2)
					: code;
				if (glyph) map.set(code, (glyph + delta) & 0xffff);
			}
		}
		return map;
	}
	throw new Error("The font has no format 4 cmap");
}

/** The advance of each character of one weight, as a share of the font size. */
function advances(weight: number): Map<number, number> {
	const file = readFileSync(
		require.resolve(
			`@fontsource/barlow-semi-condensed/files/barlow-semi-condensed-latin-${weight}-normal.woff`,
		),
	);
	const font = tables(file);
	const table = (name: string) => {
		const found = font.get(name);
		if (!found) throw new Error(`The font has no ${name} table`);
		return found;
	};
	const unitsPerEm = table("head").readUInt16BE(18);
	const metrics = table("hhea").readUInt16BE(34);
	const hmtx = table("hmtx");
	const result = new Map<number, number>();
	for (const [code, glyph] of glyphs(table("cmap")))
		result.set(
			code,
			hmtx.readUInt16BE(Math.min(glyph, metrics - 1) * 4) / unitsPerEm,
		);
	return result;
}

const byWeight = new Map<number, Map<number, number>>();
/** Widths already worked out: a test measures the same texts over and over. */
const measured = new Map<string, number>();

/**
 * The width of `text` in the table's font at `weight`, as a share of the
 * font size, with `tracking` (a share of the size too) after each character,
 * as a canvas adds letter spacing. Throws on a character the font's Latin
 * file doesn't have, so a test never measures with a width it made up.
 */
export function textWidthEm(text: string, weight: number, tracking = 0) {
	const key = `${weight} ${text}`;
	let width = measured.get(key);
	if (width === undefined) {
		let font = byWeight.get(weight);
		if (!font) {
			font = advances(weight);
			byWeight.set(weight, font);
		}
		width = 0;
		for (const char of text) {
			const advance = font.get(char.codePointAt(0) ?? 0);
			if (advance === undefined)
				throw new Error(
					`The table's font has no "${char}" at weight ${weight}`,
				);
			width += advance;
		}
		measured.set(key, width);
	}
	return width + tracking * [...text].length;
}
