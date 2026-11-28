import { FONT_FAMILY, FONT_WEIGHTS } from "./draw";

/**
 * Resolves once the table's font is ready to draw with. Call it before the
 * first `render`, with the page importing `@hand-replayer/table/fonts.css`.
 *
 * The font comes in subsets by script. Pass the text that will be drawn
 * (player names, notes) so the subsets it needs are loaded too.
 *
 * Rejects when a weight of the font is not there to load, for example when
 * the stylesheet was not imported, and when a font file fails to load.
 * Drawing without the font would use a fallback with other widths, so names
 * would be cut in the wrong place and no screenshot would match.
 *
 * `fonts` defaults to the document's set. A worker has no document and does
 * not get the stylesheet: add the faces to `self.fonts` and pass that.
 */
export async function loadTableFonts(
	text = "",
	fonts: FontFaceSet | undefined = globalThis.document?.fonts,
): Promise<void> {
	if (!fonts)
		throw new Error(
			"loadTableFonts needs a FontFaceSet: there is no document here, so pass one (in a worker, self.fonts).",
		);
	const loaded = await Promise.all(
		FONT_WEIGHTS.map((weight) =>
			fonts.load(`${weight} 16px "${FONT_FAMILY}"`, `Aa0 ${text}`),
		),
	);
	// `load` resolves with no faces when nothing matches the font it was asked for.
	const missing = FONT_WEIGHTS.filter((_, i) => loaded[i].length === 0);
	if (missing.length)
		throw new Error(
			`The table font "${FONT_FAMILY}" has no face for weight ${missing.join(", ")}. Import "@hand-replayer/table/fonts.css" before calling loadTableFonts.`,
		);
}
