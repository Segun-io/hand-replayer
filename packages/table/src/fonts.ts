import { FONT_FAMILY, FONT_WEIGHTS } from "./draw";

/**
 * Resolves once the table's font is ready to draw with. Call it before the
 * first `render`, with the page importing `@hand-replayer/table/fonts.css`.
 *
 * The font comes in subsets by script. Pass the text that will be drawn
 * (player names, notes) so the subsets it needs are loaded too.
 */
export async function loadTableFonts(
	text = "",
	fonts: FontFaceSet = document.fonts,
): Promise<void> {
	await Promise.all(
		FONT_WEIGHTS.map((weight) =>
			fonts.load(`${weight} 16px "${FONT_FAMILY}"`, `Aa0 ${text}`),
		),
	);
}
