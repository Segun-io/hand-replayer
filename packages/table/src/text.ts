/**
 * Text by the characters a reader sees (grapheme clusters): a Thai letter
 * with its vowel and tone marks, an emoji joined from several, such as a
 * family, or a flag is one character, never split across lines or cut at an
 * ellipsis. A runtime without `Intl.Segmenter` (Chromium before 87, Safari
 * before 14.1, Firefox before 125) gets code points instead, which keeps a
 * single emoji whole but can split a joined one. Current Chromium, Safari
 * and Firefox have it, in a page and in a worker, and so has Node 22.
 */
const segmenter =
	typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
		? new Intl.Segmenter(undefined, { granularity: "grapheme" })
		: null;

/** The characters of `text` as a reader sees them, in order. */
export function graphemes(text: string): string[] {
	return segmenter
		? Array.from(segmenter.segment(text), (s) => s.segment)
		: Array.from(text);
}
