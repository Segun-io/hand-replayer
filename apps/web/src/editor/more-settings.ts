import type { Draft } from "./model";

/**
 * "More settings": what the setup form keeps behind a disclosure in its
 * Tournament, Blinds and Players sections (`docs/design/editor.md`, "Setup: what is
 * asked first"). Whether one is open is the page's to know, not the draft's:
 * everything here only reads a draft.
 */
export type More = "blinds" | "tournament" | "players";

/** The places (`Place.id`) of the fields each one holds. */
const PLACES: Record<More, readonly string[]> = {
	blinds: ["anteType", "ante", "straddle", "rake"],
	players: ["hero"],
	tournament: [
		"tournament-buyIn",
		"tournament-level",
		"tournament-playersLeft",
		"tournament-payouts",
	],
};

/**
 * Whether a problem's place is inside the section, which then has to be
 * open: a problem is shown at the place it points to.
 */
export const moreHolds = (which: More, place: string) =>
	PLACES[which].includes(place);

/** The settings a closed section holds, by name, when none of them is set. */
export function moreNames(draft: Draft, which: More): string {
	if (which === "tournament") return "Buy-in, level, players left and payouts";
	if (which === "players") return "Who the hero is";
	return draft.game === "cash"
		? "Ante, straddle and rake"
		: "Ante and straddle";
}

/**
 * What is set in the section that a new hand doesn't have, in words, for
 * its closed row: a closed section never hides a value without a sign. An
 * amount is written as its field has it.
 */
export function moreSet(draft: Draft, which: More): string[] {
	const text = (value: string) => value.trim();
	const part = (name: string, value: string) =>
		text(value) ? [`${name} ${text(value)}`] : [];
	if (which === "blinds") {
		const ante =
			draft.anteType === "none"
				? []
				: [
						`${draft.anteType === "bb" ? "big blind ante" : "everyone antes"} ${text(draft.ante)}`.trim(),
					];
		return [
			...ante,
			...part("straddle", draft.straddle),
			// A tournament has no rake: its field is not in the form.
			...(draft.game === "cash" ? part("rake", draft.rake) : []),
		];
	}
	// A new hand has a hero, its first player, whom the rows show first.
	if (which === "players") return draft.heroSeat === null ? ["no hero"] : [];
	if (draft.game !== "tournament") return [];
	const t = draft.tournament;
	// Counted as `compile` reads them.
	const payouts = t.payouts.split(/[,;\n]/).filter((p) => p.trim()).length;
	return [
		...part("buy-in", t.buyIn),
		...(text(t.level) === "1" ? [] : part("level", t.level)),
		...part("players left", t.playersLeft),
		...(payouts ? [`${payouts} ${payouts === 1 ? "payout" : "payouts"}`] : []),
	];
}
