import { describe, expect, it } from "vitest";
import { contrast, type TableTheme, themes } from "./theme";

/** Every pairing of text on a surface that `render` draws. */
const textPairs = (
	t: TableTheme,
): [name: string, text: string, on: string][] => [
	["name and stack on a plate", t.text, t.plate],
	["position and folded text on a plate", t.muted, t.plate],
	["equity on a plate", t.accent, t.plate],
	["fresh and winning tags", t.onAccent, t.accent],
	["all-in tag", t.onDanger, t.danger],
	["tag and bet amount", t.text, t.tag],
	["fold tag", t.muted, t.tag],
	["a folded player's shown card, muted", t.muted, t.tag],
	["stats values on the background", t.text, t.bg],
	["stats labels on the background", t.muted, t.bg],
	["spades on a card", t.suits.s, t.cardFace],
	["hearts on a card", t.suits.h, t.cardFace],
	["diamonds on a card", t.suits.d, t.cardFace],
	["clubs on a card", t.suits.c, t.cardFace],
	["dealer button letter", t.cardBorder, t.chip],
];

describe.each(Object.values(themes))("$name theme", (theme) => {
	it.each(textPairs(theme))("%s reads at 4.5:1 or better", (_, text, on) => {
		expect(contrast(text, on)).toBeGreaterThanOrEqual(4.5);
	});

	it("marks the player to act with a border that stands out from the plate", () => {
		expect(contrast(theme.accent, theme.plate)).toBeGreaterThanOrEqual(3);
	});

	it("keeps cards apart from the felt", () => {
		const edge = Math.max(
			contrast(theme.cardFace, theme.felt),
			contrast(theme.cardBorder, theme.felt),
		);
		expect(edge).toBeGreaterThanOrEqual(3);
	});
});

describe("contrast", () => {
	it("follows the WCAG formula", () => {
		expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21);
		expect(contrast("#777777", "#FFFFFF")).toBeCloseTo(4.48, 2);
		expect(contrast("#18201C", "#18201C")).toBe(1);
	});
});
