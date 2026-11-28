import type { HandRecord } from "./hand";
import { replay } from "./rules";

/** The hand-history layouts the exporters write. */
export type ExportFormat = "pokerstars" | "ggpoker";

/**
 * Something to know before a hand is exported, in words for the page.
 *
 * `basis` says what the warning rests on: `tested` when the GTO Wizard spike
 * of issue #4 (docs/research/gtow/README.md) or the exporters' own code shows
 * it, `unconfirmed` when it rests only on what issue #14 says about GTO
 * Wizard, which nobody here has checked. The page says which.
 */
export interface ExportWarning {
	kind: string;
	title: string;
	detail: string;
	basis: "tested" | "unconfirmed";
	/** The open issue that tracks it, if there is one. */
	issue?: number;
}

/** The site each format is named after, as `source.site` names it. */
export const SITES: Record<ExportFormat, string> = {
	pokerstars: "PokerStars",
	ggpoker: "GGPoker",
};

/**
 * Effective stacks, in big blinds, outside which a warning says GTO Wizard's
 * preset solutions may not fit. The numbers are a guess, not GTO Wizard's: it
 * publishes no list of the depths it has solved, and the spike tested hands of
 * 18 to 100 big blinds only.
 */
export const SHORT_STACK_BB = 10;
export const DEEP_STACK_BB = 200;

/**
 * What GTO Wizard may make of a hand, from the record alone. Each warning
 * says what is known and what is not; see `ExportWarning.basis`.
 *
 * Issue #14 also asked for a warning for more than 9 players. A record can't
 * have more than 9 seats (`validateSchema` refuses it), so there is nothing to
 * warn about and no such warning.
 */
export function gtowWarnings(record: HandRecord): ExportWarning[] {
	const warnings: ExportWarning[] = [];
	const hero = record.seats.find((s) => s.seat === record.heroSeat);

	// Evidence: tested. The spike found that GTO Wizard takes the hero and the
	// hero's cards from the `Dealt to` line (README, "Read correctly"), and
	// every hand known to import has one. The exporters write that line only
	// for a hero with cards. No hand without one was uploaded, so whether it
	// imports is not known.
	if (!hero?.cards)
		warnings.push({
			kind: "noHero",
			title: hero ? "The hero has no cards" : "No hero",
			detail:
				"GTO Wizard reads the hero and their cards from the “Dealt to” line, which the text has only for a hero with cards. Every hand known to import into GTO Wizard has one; a hand without it hasn't been tried.",
			basis: "tested",
		});

	// Evidence: tested, for import only. Issue #14 said an all-ante hand
	// "doesn't parse"; the spike contradicts that. Its GGPoker file has a 150
	// ante from every player, and GTO Wizard imported it with the hero's ante
	// counted in the win/loss (9.66 BB, where 9.78 BB would leave it out).
	// Whether GTO Wizard analyses such a hand is the spike's open question, so
	// the warning says that and no more. A big blind ante (`anteType: "bb"`)
	// imported too, in the PokerStars tournament file.
	if (record.ante > 0 && record.anteType === "each")
		warnings.push({
			kind: "anteEach",
			title: "An ante from every player",
			detail:
				"A hand with an ante from every player imports into GTO Wizard with the ante counted (tested on 28 November 2026). Whether GTO Wizard analyses it is not confirmed.",
			basis: "tested",
		});

	// Evidence: unconfirmed. Issue #14 says GTO Wizard doesn't analyse the
	// postflop play of a multiway pot. The spike's three hands were all heads
	// up after the flop, so nothing here shows it either way. It warns only when
	// three or more players see the flop and someone acts after it, since a
	// hand whose betting ended before the flop has no postflop play.
	const flop = statesOf(record).find((s) => s.street === "flop");
	const seeFlop = flop ? flop.players.filter((p) => !p.folded).length : 0;
	if (seeFlop >= 3 && record.actions.some((a) => a.street !== "preflop"))
		warnings.push({
			kind: "multiway",
			title: `${seeFlop} players see the flop`,
			detail:
				"GTO Wizard may analyse only the preflop play of a multiway pot, not what happens after the flop. This hasn't been checked.",
			basis: "unconfirmed",
		});

	// Evidence: unconfirmed. Issue #14 says stacks unusually deep or short may
	// not fit GTO Wizard's preset solutions; see `SHORT_STACK_BB`.
	const depth = effectiveStack(record) / record.bb;
	if (depth < SHORT_STACK_BB || depth > DEEP_STACK_BB)
		warnings.push({
			kind: depth < SHORT_STACK_BB ? "shortStack" : "deepStack",
			title: `${depth < SHORT_STACK_BB ? "Short" : "Deep"} stacks: ${formatBB(depth)} effective`,
			detail: `GTO Wizard's preset solutions may not cover stacks ${depth < SHORT_STACK_BB ? `under ${SHORT_STACK_BB}` : `over ${DEEP_STACK_BB}`} big blinds deep, so the hand may be matched to a different depth or not analysed. This hasn't been checked.`,
			basis: "unconfirmed",
		});

	return warnings;
}

/** The hand's states, or none for a record the rules refuse. */
function statesOf(record: HandRecord) {
	try {
		return replay(record);
	} catch {
		return [];
	}
}

/**
 * The stack the hand is played for at the start, before any post: the hero's
 * against the biggest other stack, or without a hero, the second biggest.
 */
function effectiveStack(record: HandRecord): number {
	const stacks = record.seats.map((s) => s.stack).sort((a, b) => b - a);
	const hero = record.seats.find((s) => s.seat === record.heroSeat);
	if (!hero) return stacks[1] ?? stacks[0];
	const other = Math.max(
		0,
		...record.seats.filter((s) => s !== hero).map((s) => s.stack),
	);
	return Math.min(hero.stack, other);
}

const formatBB = (n: number) =>
	`${n.toLocaleString("en-US", { maximumFractionDigits: 1 })} BB`;

/**
 * Where the exporter is known to write a hand differently from the site, from
 * the record alone. Each names the open issue that tracks it. A record the
 * exporter refuses (it throws) gets no caveats from here: the page shows the
 * exporter's message instead.
 */
export function exportCaveats(
	record: HandRecord,
	format: ExportFormat,
): ExportWarning[] {
	const caveats: ExportWarning[] = [];
	const cash = !record.tournament;
	const money = cash && ["USD", "EUR", "GBP"].includes(record.currency);

	if (format === "pokerstars") {
		// #36, R9: the exporter always writes stakes with cents.
		if (money && record.sb % 100 === 0 && record.bb % 100 === 0)
			caveats.push({
				kind: "wholeStakes",
				title: "Stakes written with cents",
				detail:
					"The stakes are written as, for example, $1.00/$2.00, where PokerStars writes $1/$2.",
				basis: "tested",
				issue: 36,
			});
		// #36, R13: the exporter takes all the rake from the main pot.
		if (cash && record.rake > 0) {
			const final = statesOf(record).at(-1);
			if (final && final.pots.length > 1)
				caveats.push({
					kind: "rakeMainPot",
					title: "Rake taken from the main pot",
					detail:
						"The summary takes all of the rake from the main pot, where PokerStars takes some from each pot.",
					basis: "tested",
					issue: 36,
				});
		}
	} else {
		// #43, R1: a PokerStars buy-in such as "$10.00+$1.00 USD", written as
		// GGPoker text, reads back without its fee (1100 becomes 1000).
		if (record.tournament && record.source?.site === "PokerStars")
			caveats.push({
				kind: "buyInFee",
				title: "The buy-in may lose its fee",
				detail:
					"A PokerStars tournament hand written as GGPoker text reads back with a smaller buy-in, without the fee.",
				basis: "tested",
				issue: 43,
			});
	}

	// The exporters' own rule (their doc comments): a hand from the other site
	// keeps its play, but its table name is written in the target site's
	// form, and PokerStars text has one rake figure where GGPoker lists parts.
	const site = SITES[format];
	const from = record.source?.site;
	if (from && from !== site) {
		const changes = [`the table name is written as ${site} names a table`];
		if (format === "pokerstars") {
			changes.push("the rake as one figure");
			if (record.tournament)
				changes.push("a tournament name PokerStars can't carry as the buy-in");
		}
		caveats.push({
			kind: "crossSite",
			title: `A ${from} hand written as ${site} text`,
			detail: `The play is the same, but ${list(changes)}.`,
			basis: "tested",
		});
	}

	// #43: the hand record has no place for an EV Cashout (ggpoker/parse.ts,
	// CASHOUT), so no export writes one. Only the original text shows it.
	if (record.source?.rawText?.includes("EV Cashout"))
		caveats.push({
			kind: "evCashout",
			title: "The EV Cashout is left out",
			detail:
				"The original history has an EV Cashout, which the hand record doesn't keep, so the text doesn't have it.",
			basis: "tested",
			issue: 43,
		});

	return caveats;
}

/** "a", "a and b", "a, b and c". */
const list = (items: string[]) =>
	items.length > 1
		? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`
		: items[0];
