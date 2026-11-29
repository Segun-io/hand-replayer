import { exportGGPoker, parseGGPoker } from "./ggpoker";
import { namesTitle } from "./ggpoker/format";
import type { HandRecord } from "./hand";
import { exportPokerStars, parsePokerStars } from "./pokerstars";
import { namesBuyIn } from "./pokerstars/format";
import { replay } from "./rules";
import { payout, rankShowdown } from "./showdown";

/** The hand-history layouts the exporters write. */
export type ExportFormat = "pokerstars" | "ggpoker";

/**
 * Something to know before a hand is exported, in words for the page.
 *
 * `basis` says what the warning rests on, and the page shows it as a tag:
 * - `tested`: the GTO Wizard upload of issue #4 (docs/research/gtow/README.md)
 *   or the exporters' own code shows it;
 * - `gtowHelp`: GTO Wizard's help says it, in words the detail quotes from
 *   the page `source` links to;
 * - `unconfirmed`: nobody here has checked it. The detail says what it rests
 *   on instead.
 */
export interface ExportWarning {
	kind: string;
	title: string;
	detail: string;
	basis: "tested" | "gtowHelp" | "unconfirmed";
	/** The open issue that tracks it, if there is one. */
	issue?: number;
	/** The page the detail quotes, if it quotes one. */
	source?: { href: string; label: string };
}

/** The site each format is named after, as `source.site` names it. */
export const SITES: Record<ExportFormat, string> = {
	pokerstars: "PokerStars",
	ggpoker: "GGPoker",
};

/** GTO Wizard's help pages, which the warnings quote. */
export const GTOW_UPLOAD_HELP =
	"https://help.gtowizard.com/how-to-upload-your-hand-histories/";
export const GTOW_ANALYZER_HELP =
	"https://help.gtowizard.com/how-to-use-the-hand-history-analyzer/";

/** The day the owner uploaded the three files of issue #4 to GTO Wizard. */
const UPLOADED = "28 November 2026";

/**
 * Effective stacks, in big blinds, outside which a warning says GTO Wizard
 * may have no solution. The numbers are this app's rule of thumb, not GTO
 * Wizard's: its help says stacks can be too deep or too shallow but gives no
 * depth (both pages read on 28 November 2026), and the upload tested hands of
 * 18 to 100 big blinds only.
 */
export const SHORT_STACK_BB = 10;
export const DEEP_STACK_BB = 200;

/**
 * The kinds of hand GTO Wizard has imported in the form the exporters write
 * (the three files of docs/research/gtow/, which the exporters write again
 * byte for byte), by format and game type.
 */
const UPLOADED_KINDS: Record<ExportFormat, { cash?: string; mtt?: string }> = {
	pokerstars: {
		cash: "a 6-max PokerStars cash hand at $0.50/$1 USD",
		mtt: "an 8-max PokerStars tournament hand at 600/1200 with a 1200 big blind ante",
	},
	ggpoker: {
		mtt: "an 8-max GGPoker tournament hand at 600/1,200 with a 150 ante from every player",
	},
};

/**
 * What the GTO Wizard upload of issue #4 showed about hands like this one, as
 * text of this format: whether a hand of the same site and game type was
 * uploaded, and which hands were. Pure; the page shows it only when there is
 * text to export.
 */
export function gtowTested(record: HandRecord, format: ExportFormat): string {
	const game = record.tournament ? "mtt" : "cash";
	const kind = UPLOADED_KINDS[format][game];
	const what = `${SITES[format]} ${record.tournament ? "tournament" : "cash"}`;
	// Not checked (#106): the only cash hand uploaded is in US dollars (README,
	// "The files"), so nothing is known of a cash hand in another currency.
	// Only PokerStars text in euros or pounds gets here: the exporters refuse
	// every other currency. Play chips are no currency and get no sentence.
	const currency =
		!record.tournament &&
		record.currency !== "USD" &&
		record.currency.toLowerCase() !== "chips"
			? ` The one cash hand uploaded was in USD: none in ${record.currency} has been, so how GTO Wizard reads these amounts isn't known.`
			: "";
	if (kind)
		return `Of ${what} hands, GTO Wizard has imported one, on ${UPLOADED}: ${kind}, in exactly the text these exporters write. Whether it analysed it isn't confirmed.${currency}`;
	return `No ${what} hand has been uploaded to GTO Wizard, so whether this text imports isn't known. On ${UPLOADED} it imported ${UPLOADED_KINDS.pokerstars.cash}, ${UPLOADED_KINDS.pokerstars.mtt} and ${UPLOADED_KINDS.ggpoker.mtt}.${currency}`;
}

/**
 * What GTO Wizard may make of a hand written as this format's text, from the
 * record alone. Each warning says what it rests on; see `ExportWarning.basis`.
 *
 * Issue #14 also asked for a warning for more than 9 players. A record can't
 * have more than 9 seats (`validateSchema` refuses it), so there is nothing to
 * warn about and no such warning.
 */
export function gtowWarnings(
	record: HandRecord,
	format: ExportFormat,
): ExportWarning[] {
	const warnings: ExportWarning[] = [];
	const hero = record.seats.find((s) => s.seat === record.heroSeat);

	// Known: in all three uploaded hands GTO Wizard took the hero and the
	// hero's cards from the `Dealt to` line (README, "Read correctly"). Both
	// exporters put cards on that line for the hero only (GGPoker text has a
	// `Dealt to` line for every seat, without cards for the others). Not
	// checked: what GTO Wizard does with a hand that has none, since no such
	// hand was uploaded.
	if (!hero?.cards)
		warnings.push({
			kind: "noHero",
			title: hero ? "The hero has no cards" : "No hero",
			detail: `In every hand uploaded on ${UPLOADED}, GTO Wizard read the hero and their cards from the “Dealt to” line. The text puts cards on that line for the hero only, and this hand has ${hero ? "none for the hero" : "no hero"}. No hand like it has been uploaded, so what GTO Wizard makes of it isn't known.`,
			basis: "unconfirmed",
		});

	// Issue #14 said an all-ante hand "doesn't parse"; the upload contradicts
	// that for GGPoker text. Its GGPoker file has a 150 ante from every player,
	// and GTO Wizard imported it with the hero's ante counted in the win/loss
	// (9.66 BB, where 9.78 BB would leave it out). No PokerStars text with an
	// ante from every player was uploaded (README, "Not shown by this test"):
	// the PokerStars file has a big blind ante, which gets no warning.
	if (record.ante > 0 && record.anteType === "each")
		warnings.push(
			format === "ggpoker"
				? {
						kind: "anteEach",
						title: "An ante from every player",
						detail: `One GGPoker hand with an ante from every player was uploaded, on ${UPLOADED}. GTO Wizard imported it with the hero's ante counted. Whether it analyses such a hand isn't confirmed.`,
						basis: "tested",
					}
				: {
						kind: "anteEach",
						title: "An ante from every player",
						detail: `No PokerStars text with an ante from every player has been uploaded to GTO Wizard, so whether it imports isn't known. GGPoker text with one did import, on ${UPLOADED}.`,
						basis: "unconfirmed",
					},
		);

	// Since #72 the PokerStars text writes a folded seat that shows its cards
	// as PokerStars does, "folds [Th 3d]" (pokerstars/export.ts, `foldShown`).
	// None of the three uploaded files has such a line (docs/research/gtow),
	// so what GTO Wizard makes of it isn't known (#89, from the review of #87,
	// R2). GGPoker text writes the cards on a "shows" line; the uploaded
	// GGPoker file has "shows" lines, but none for a seat that folded. That is
	// no new line for GGPoker text, so it is not warned about here.
	if (format === "pokerstars" && foldShows(record))
		warnings.push({
			kind: "foldShows",
			title: "A fold that shows its cards",
			detail: `The text writes a player who folds and shows their cards as PokerStars does, with the cards on the fold line (for example “folds [Th 3d]”). No hand with such a line has been uploaded, so what GTO Wizard makes of it isn't known.`,
			basis: "unconfirmed",
		});

	// GTO Wizard's upload help (read 28 November 2026) says the analyzer
	// ignores multiway postflop spots. None of the three uploaded hands was
	// multiway, so what it does with this one, its preflop play included, is
	// not checked. It warns only when three or more players see the flop and
	// someone acts after it, since a hand whose betting ended before the flop
	// has no postflop play.
	const flop = statesOf(record).find((s) => s.street === "flop");
	const seeFlop = flop ? flop.players.filter((p) => !p.folded).length : 0;
	if (seeFlop >= 3 && record.actions.some((a) => a.street !== "preflop"))
		warnings.push({
			kind: "multiway",
			title: `${seeFlop} players see the flop`,
			detail:
				"GTO Wizard's upload help says: “The Analyzer will ignore certain hands for which we don’t have solutions – such as multiway postflop spots.” What it does with this hand's preflop play hasn't been checked: no multiway hand has been uploaded.",
			basis: "gtowHelp",
			source: { href: GTOW_UPLOAD_HELP, label: "GTO Wizard's upload help" },
		});

	// GTO Wizard's analyzer help (read 28 November 2026) gives "Non-existing
	// GTO spot" for stacks too deep or shallow, without saying where; the
	// limits here are this app's own (see `SHORT_STACK_BB`).
	const depth = effectiveStack(record) / record.bb;
	const short = depth < SHORT_STACK_BB;
	if (short || depth > DEEP_STACK_BB)
		warnings.push({
			kind: short ? "shortStack" : "deepStack",
			title: `${short ? "Short" : "Deep"} stacks: ${formatBB(depth)} effective`,
			detail: `GTO Wizard's help says a hand gets “Non-existing GTO spot” in “situations where the stack sizes are too deep or shallow”, but not where those limits are. This app flags stacks under ${SHORT_STACK_BB} or over ${DEEP_STACK_BB} big blinds as its own rule of thumb; whether GTO Wizard has a solution for this hand hasn't been checked.`,
			basis: "unconfirmed",
			source: { href: GTOW_ANALYZER_HELP, label: "GTO Wizard's analyzer help" },
		});

	return warnings;
}

/**
 * Whether a seat that folds also shows, with cards, so that the PokerStars
 * exporter writes its fold as "folds [a b]".
 */
const foldShows = (record: HandRecord) =>
	(record.showdown ?? []).some(
		(e) =>
			e.type === "show" &&
			(e.cards ?? record.seats.find((s) => s.seat === e.seat)?.cards) &&
			record.actions.some((a) => a.seat === e.seat && a.type === "fold"),
	);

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

const EXPORTERS = { pokerstars: exportPokerStars, ggpoker: exportGGPoker };

/**
 * The exporter's text, or null when it refuses the hand. A record with no
 * source is dated with a fixed time: no caveat depends on the time.
 */
function textOf(record: HandRecord, format: ExportFormat): string | null {
	try {
		return EXPORTERS[format](record, { playedAt: "2026-01-01T00:00:00.000Z" });
	} catch {
		return null;
	}
}

/**
 * Where the text this format's exporter writes for the record is known to
 * differ from the hand or from the site's own text. Each says what it rests
 * on; most name the open issue that tracks them. A record the exporter
 * refuses gets none: the page shows the exporter's message instead.
 *
 * `namesHidden` says the record is one whose screen names, hand and
 * tournament numbers and table were hidden for export, so the hand number is
 * made up for that reason and the text is not the original history.
 */
export function exportCaveats(
	record: HandRecord,
	format: ExportFormat,
	options: { namesHidden?: boolean } = {},
): ExportWarning[] {
	const text = textOf(record, format);
	if (text === null) return [];
	const caveats: ExportWarning[] = [];
	const cash = !record.tournament;
	const site = SITES[format];
	const source = record.source;
	const from = source?.site;
	const sameSite = from === site;
	const t = record.tournament;

	// The hand number comes from the exported header. For a hand with no source,
	// the exporters use options.playedAt (or the current time), a synthetic
	// tournament id when its id is nonnumeric, and "Replayer" or a generated
	// tournament table number when no table name is supplied; see their header
	// construction below the doc comments in pokerstars/export.ts and
	// ggpoker/export.ts.
	const header = text.slice(0, text.indexOf("\n"));
	const kept =
		source?.originalHandId && header.includes(`#${source.originalHandId}:`);
	if (!kept)
		caveats.push({
			kind: "handNumber",
			title: "The hand number is made up",
			detail: options.namesHidden
				? "With screen names hidden, the text has a made-up hand number, so the hand can't be looked up by it."
				: !source
					? `A hand built here has no ${site} hand number, so the text has a made-up one, a made-up time${t ? ", a made-up tournament number and table name" : " and table name"}.`
					: !sameSite
						? `A ${from} hand has no ${site} hand number, so the text has a made-up one.`
						: "The hand has been changed since it was imported, so it is no longer the hand its number names, and the text has a made-up one.",
			basis: "tested",
		});

	if (format === "pokerstars") {
		// #36, R13: PokerStars rakes each pot, and the record keeps only the
		// total, so the exporter's split (`potRakes`) is an estimate; it matched
		// 7 of 10 real raked side-pot hands from 2010 to 2026 when #36 checked it.
		if (cash && record.rake > 0 && sidePots(record))
			caveats.push({
				kind: "rakeSplit",
				title: "The rake's split across pots is estimated",
				detail:
					"PokerStars takes rake from each pot, but the hand keeps only the total. The summary splits it by an estimate of PokerStars' rule that matched 7 of 10 real raked side-pot hands from 2010 to 2026 when issue #36 checked it.",
				basis: "tested",
			});
		// #89: some real cash headers have no currency code after the stakes
		// ("($0.10/$0.25)" in 2008 and 2009 hands, and "(€0.02/€0.05)" in euro
		// hands of 2025 and 2026). The importer reads the currency from the
		// sign, and the exporter writes the code where the uploaded cash file
		// has it ("($0.50/$1.00 USD)"). The exporter keeps the hand's own form
		// of the time: a header with a code and the 2008 form
		// ("2008/09/03 - 21:14:06 (ET)") is in no uploaded file, and the review
		// of #94 found it in no real hand either, so the caveat says so.
		const original = sameSite ? source?.rawText?.split("\n", 1)[0] : undefined;
		if (
			cash &&
			original &&
			/ No Limit \([^\s)/]+\/[^\s)/]+\) /.test(original) &&
			header.includes(` ${record.currency}) `)
		)
			caveats.push({
				kind: "currencyCode",
				title: `The header adds the currency code ${record.currency}`,
				detail: `The history's header gives the stakes with no currency code. The text adds “${record.currency}”, read from the stakes' sign, which is where the cash hand GTO Wizard imported has its code.${/ - \d\d?:\d\d:\d\d \([A-Z]{2,4}\)\s*$/.test(header) ? " No header with a code and this hand's form of the time has been uploaded." : ""}`,
				basis: "tested",
			});
		// A name that isn't buy-in text PokerStars writes, such as another
		// site's tournament name, gives way to the buy-in. What it reads back
		// as is read from the text.
		if (t && t.name !== "" && !namesBuyIn(t.name))
			caveats.push(
				nameCaveat(t.name, t.buyIn, readBack(text, format), "PokerStars"),
			);
	} else {
		// #43, R3: GGPoker's split of the rake across pots isn't published. The
		// exporter's rule (`splitRake`) was inferred from real hands, and its
		// collected lines matched those of 45 of 50 real raked side-pot hands
		// when #43 checked it.
		if (cash && record.rake > 0 && sidePots(record))
			caveats.push({
				kind: "rakeSplit",
				title: "The rake's split across pots is estimated",
				detail:
					"GGPoker doesn't publish how it splits the rake across pots, and the hand keeps only the total. The summary splits it by a rule inferred from real hands, which matched 45 of 50 real raked side-pot hands when issue #43 checked it.",
				basis: "tested",
			});
		if (t && t.name !== "" && !namesTitle(t.name))
			caveats.push(
				nameCaveat(t.name, t.buyIn, readBack(text, format), "GGPoker"),
			);
		// #43, R1: a buy-in can read back differently from GGPoker text, such
		// as one whose name has no dollar amount (PokerStars' "$10.00+$1.00
		// USD" reads back whole since R1). Found by reading the text back, so
		// it shows only when it happens.
		const buyIn = readBack(text, format)?.tournament?.buyIn;
		if (t && buyIn !== undefined && buyIn !== t.buyIn)
			caveats.push({
				kind: "buyInFee",
				title: "The buy-in reads back differently",
				detail: `Read back, this text gives a buy-in of ${dollars(buyIn)} where the hand has ${dollars(t.buyIn)}.`,
				basis: "tested",
			});
	}

	// The exporters' doc comments: a hand from the other site keeps its play;
	// a cash table name is made up and a tournament table is named in the
	// target site's form; PokerStars text has one rake figure where GGPoker
	// lists parts. GGPoker text lists five rake parts; when a PokerStars cash
	// hand is read back, its rake is all under Rake.
	if (from && !sameSite) {
		const changes = [
			cash
				? "the table name is made up"
				: `the table is named as ${site} names a tournament table`,
		];
		if (format === "pokerstars" && record.rake > 0)
			changes.push("the rake is one figure");
		if (format === "ggpoker" && cash && record.rake > 0)
			changes.push(
				"the summary lists Jackpot, Bingo, Fortune and Tax at $0 beside the Rake; read back, these add four empty parts to the hand",
			);
		// #97, review of #127, R1: each exporter pays the pots by its own
		// site's rule (`payout`), its chip and its split of the rake, so a pot
		// can pay other amounts than the hand's own site's rule gives: a 2008
		// PokerStars pot shared in 5-cent chips is paid to the cent.
		if (paysOtherwise(record, site))
			changes.push(
				`the collected lines pay the pots by ${whose(site)} rule, which pays some players other amounts than ${whose(from)} does`,
			);
		caveats.push({
			kind: "crossSite",
			title: `A ${from} hand written as ${site} text`,
			detail: `The play is the same, but ${list(changes)}.`,
			basis: "tested",
		});
	}

	// The same site's history, as pasted: either this is it, line for line,
	// or the record left something out. Not said with names hidden, where the
	// text is plainly not the original.
	if (sameSite && source?.rawText && !options.namesHidden)
		caveats.push(
			lines(text) === lines(source.rawText)
				? {
						kind: "original",
						title: "The original history, line for line",
						detail:
							"This text has the same lines as the history the hand was imported from.",
						basis: "tested",
					}
				: {
						kind: "notOriginal",
						title: "Not the original history, line for line",
						detail:
							"The text is written from the hand as the replayer holds it, so it can leave out lines the record doesn't keep, write other lines in its own form, or add lines.",
						basis: "tested",
					},
		);

	// #43, #74: the hand record has no place for an EV Cashout
	// (ggpoker/parse.ts, CASHOUT), so no export writes one. Only the original
	// text shows it.
	if (source?.rawText?.includes("EV Cashout"))
		caveats.push({
			kind: "evCashout",
			title: "The EV Cashout is left out",
			detail:
				"The original history has an EV Cashout, which the hand record doesn't keep, so the text doesn't have it.",
			basis: "tested",
			issue: 74,
		});

	return caveats;
}

/**
 * Whether `payout` pays any seat otherwise by `site`'s rule than by the rule
 * of the site the hand came from. False when the record can't be paid out.
 */
function paysOtherwise(record: HandRecord, site: string): boolean {
	try {
		const final = statesOf(record).at(-1);
		const ranks = final && rankShowdown(record, final.pots);
		if (!final || !ranks) return false;
		const own = payout(record, final, ranks).awards;
		const theirs = payout(record, final, ranks, site).awards;
		return Object.keys(own).some((seat) => own[+seat] !== theirs[+seat]);
	} catch {
		return false;
	}
}

/** A site's name as an owner: "GGPoker's", "PokerStars'". */
const whose = (site: string) => (site.endsWith("s") ? `${site}'` : `${site}'s`);

/** Whether the hand ends with more than one pot. */
const sidePots = (record: HandRecord) =>
	(statesOf(record).at(-1)?.pots.length ?? 0) > 1;

/** A text's lines, with its line endings and the blank lines at its end set aside. */
const lines = (text: string) => text.replace(/\r\n/g, "\n").replace(/\n+$/, "");

/** A buy-in, which both exporters write in US dollars: "$11.00". */
const dollars = (n: number) =>
	`$${Math.floor(n / 100)}.${String(n % 100).padStart(2, "0")}`;

/** The hand the text reads back as with this format's importer, if it does. */
function readBack(text: string, format: ExportFormat): HandRecord | undefined {
	try {
		return (format === "pokerstars" ? parsePokerStars : parseGGPoker)(text)
			.hands[0];
	} catch {
		return undefined;
	}
}

/** A tournament name the header can't carry, and what the text has instead. */
function nameCaveat(
	name: string,
	buyIn: number,
	back: HandRecord | undefined,
	site: string,
): ExportWarning {
	const as = back?.tournament?.name;
	// With no buy-in the header has a word in its place ("Freeroll" in
	// PokerStars text, "Tournament" in GGPoker text): the one read back.
	const inPlace = buyIn > 0 || !as ? "the buy-in" : `“${as}”`;
	return {
		kind: "tournamentName",
		title: "The tournament name gives way to the buy-in",
		detail: `A ${site} header can't carry the name “${name}”, so the text has ${inPlace} in its place${as ? `, which reads back as “${as}”` : ""}.`,
		basis: "tested",
	};
}

/** "a", "a and b", "a, b and c". */
const list = (items: string[]) =>
	items.length > 1
		? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`
		: items[0];
