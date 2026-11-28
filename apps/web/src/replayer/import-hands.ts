import {
	type HandRecord,
	type ParseError,
	type ParseResult,
	parsePokerStars,
} from "@hand-replayer/engine";

/** A poker site whose hand histories the paste box knows by their header. */
export interface Importer {
	site: string;
	/** Matches the first line of one of the site's hands, anywhere in a text. */
	header: RegExp;
	/** Leave out for a site that is recognised but can't be imported yet. */
	parse?: (text: string) => ParseResult;
}

/**
 * The one place a hand-history format is plugged in: add the site's header
 * and its parser here.
 */
export const importers: readonly Importer[] = [
	{
		site: "PokerStars",
		header: /^PokerStars [^#\n]*(?:Hand|Game) #\d/m,
		parse: parsePokerStars,
	},
	// GGPoker text is recognised so the page can say it is not supported; its
	// parser belongs here once the engine has one (issue #9).
	{ site: "GGPoker", header: /^Poker Hand #[A-Z]{2,3}\d+:/m },
];

export type ImportResult =
	| { kind: "empty" }
	/** The text is from a site that is known but has no parser yet. */
	| { kind: "unsupported"; site: string }
	| { kind: "parsed"; site: string; hands: HandRecord[]; errors: ParseError[] };

/**
 * Finds out which site a pasted text is from and parses it with that site's
 * importer. The site is the one whose hand header comes first in the text.
 * Text no importer knows goes to the first importer, whose errors say which
 * line it expected a hand to start on.
 */
export function importHands(text: string): ImportResult {
	if (!text.trim()) return { kind: "empty" };
	const [first] = importers
		.map((importer) => ({ importer, at: text.search(importer.header) }))
		.filter((found) => found.at >= 0)
		.sort((a, b) => a.at - b.at);
	const importer = first?.importer ?? importers[0];
	if (!importer.parse) return { kind: "unsupported", site: importer.site };
	return { kind: "parsed", site: importer.site, ...importer.parse(text) };
}
