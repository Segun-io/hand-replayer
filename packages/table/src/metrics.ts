/**
 * How wide the table's font (Barlow Semi Condensed) sets the characters an
 * amount or a percentage is written with, at weight 700, as a share of the
 * font size. They are the font's own advances (`metrics.test.ts` reads them
 * from the bundled font file), so a width worked out from them is a matter
 * of numbers: it needs no canvas and no loaded font, and it is the same on
 * a canvas of any size.
 */
const ADVANCE: Readonly<Record<string, number>> = {
	"0": 0.511,
	"1": 0.319,
	"2": 0.499,
	"3": 0.487,
	"4": 0.544,
	"5": 0.488,
	"6": 0.488,
	"7": 0.451,
	"8": 0.49,
	"9": 0.482,
	",": 0.238,
	".": 0.247,
	" ": 0.2,
	"-": 0.37,
	"%": 0.795,
	$: 0.508,
	"€": 0.567,
	"£": 0.565,
	A: 0.577,
	B: 0.545,
	C: 0.536,
	D: 0.547,
	E: 0.511,
	F: 0.49,
	G: 0.54,
	H: 0.554,
	I: 0.246,
	J: 0.518,
	K: 0.558,
	L: 0.499,
	M: 0.631,
	N: 0.59,
	O: 0.547,
	P: 0.531,
	Q: 0.527,
	R: 0.543,
	S: 0.52,
	T: 0.526,
	U: 0.554,
	V: 0.555,
	W: 0.783,
	X: 0.553,
	Y: 0.546,
	Z: 0.485,
};

/**
 * What any other character counts as: a whole em, more than the font gives
 * any letter or sign of its Latin file's ASCII range, so a text with a
 * character that isn't listed is never taken for narrower than it is.
 */
export const UNLISTED = 1;

/** The characters `boldWidth` knows the width of. */
export const listed = Object.keys(ADVANCE);

/**
 * The width of `text` at weight 700, as a share of the font size: the sum
 * of its characters' advances. A canvas also applies the font's kerning,
 * which only tightens these texts, so the text is drawn this wide or a
 * little narrower.
 */
export function boldWidth(text: string): number {
	let width = 0;
	for (const char of text) width += ADVANCE[char] ?? UNLISTED;
	return width;
}
