import {
	type Card,
	formatAmount,
	type HandRecord,
	type Street,
} from "@hand-replayer/engine";
import { boardAt, type StepKind, type Timeline } from "@hand-replayer/table";

/**
 * The line under the players when what the pots pay is the engine's estimate
 * of what the site paid (`estimates` on the timeline's outcome; issue #97):
 * from the first step that pays a pot to the end, a sentence for each reason
 * (`Estimate` in the engine's showdown.ts). Null on any other step or hand.
 */
export function estimateLine(timeline: Timeline, step: number): string | null {
	const { outcome, frames, record } = timeline;
	if (outcome.kind !== "awarded" || !outcome.estimates) return null;
	const first = frames.findIndex((f) => f.kind === "award");
	if (first < 0 || step < first) return null;
	const site = record.source?.site === "GGPoker" ? "GGPoker" : "PokerStars";
	return outcome.estimates
		.map((why) =>
			why === "rakeSplit"
				? `The hand keeps only its total rake, not how ${site} took it from each pot, so what each pot pays here is an estimate and may differ from the history's.`
				: "GGPoker doesn't always split a pot between players as the table does, so what each of them is paid here is an estimate and may differ from the history's.",
		)
		.join(" ");
}

/** Suit signs, with the selector that keeps them text and never an emoji. */
export const SUIT_SIGNS = {
	s: "♠︎",
	h: "♥︎",
	d: "♦︎",
	c: "♣︎",
} as const;
export const SUIT_NAMES = {
	s: "spades",
	h: "hearts",
	d: "diamonds",
	c: "clubs",
} as const;
export type Suit = keyof typeof SUIT_SIGNS;

export const STREET_NAMES: Record<Street, string> = {
	preflop: "Preflop",
	flop: "Flop",
	turn: "Turn",
	river: "River",
};

export interface Names {
	/** For places that show the position beside it: the plate, the table. */
	short: Record<number, string>;
	/** For a sentence, where an anonymous villain needs the position to be told apart. */
	full: Record<number, string>;
}

/**
 * The name shown for each seat. Anonymized, the hero is "Hero" and every
 * other player is "Villain" with the position ("Player" when the hand has
 * no hero). Only the display changes; the record keeps the names.
 */
export function namesOf(timeline: Timeline, anonymize: boolean): Names {
	const { record, positions } = timeline;
	const other = record.heroSeat === undefined ? "Player" : "Villain";
	const names: Names = { short: {}, full: {} };
	for (const { seat, name } of record.seats) {
		const hero = seat === record.heroSeat;
		names.short[seat] = !anonymize ? name : hero ? "Hero" : other;
		names.full[seat] =
			!anonymize || hero
				? names.short[seat]
				: `${other} ${positions[seat] ?? seat}`;
	}
	return names;
}

const POST_NAMES = {
	sb: "SB",
	bb: "BB",
	straddle: "Straddle",
	extraBb: "Extra BB",
	dead: "Dead blind",
	ante: "Antes",
} as const;

export interface LogRow {
	step: number;
	kind: StepKind;
	street: Street;
	/** What the step did, as words. */
	text: string;
	/**
	 * Cards to show after the words: the ones a street put on the board, or
	 * the two a player shows as they fold ("folds and shows").
	 */
	cards: Card[];
	/**
	 * Who shows which cards on the step, each as words and the cards after
	 * them, in the record's order. On a showdown's row, with who mucks. On any
	 * other row (the award of a hand that had no showdown, most often), the
	 * players who had folded and showed once the betting was over.
	 */
	hands?: { text: string; cards: Card[] }[];
	/** The note on the step's action. */
	note: string | null;
	/** In a hand run twice, the run the step belongs to (`Frame.run`). */
	run?: 1 | 2;
}

/**
 * One row of words per step of the timeline, for the action log and for the
 * canvas's label. Amounts come from the engine's states on either side of
 * the action, so a raise reads as the total it was raised to.
 *
 * A row names hole cards only on the step where the hand showed them
 * (`Timeline.shownAt`): a showdown, the fold of a player who folds and
 * shows, or the step after the betting on which a player who had folded
 * shows (the table's `showsLate`). That is what the hand showed and when, so
 * the rows are the same whichever cards the table has face up.
 */
export function logRows(
	timeline: Timeline,
	names: Names,
	amount: (n: number) => string,
): LogRow[] {
	const { record, states, frames, outcome } = timeline;
	const entries = record.showdown ?? [];
	/** A showdown entry as a row's hand, when it shows cards on `step`. */
	const shows = (e: (typeof entries)[number], step: number) => {
		const cards = timeline.known[e.seat];
		return e.type === "show" && cards && timeline.shownAt[e.seat] === step
			? [{ text: `${names.full[e.seat]} shows`, cards: [...cards] }]
			: [];
	};
	return frames.map((frame): LogRow => {
		// Players who had folded and show on this step, after the betting. A
		// showdown lists its own hands, and a seat's own fold has the cards in
		// its words ("folds and shows").
		const acting =
			frame.kind === "action" ? record.actions[frame.actions[0]] : null;
		const hands =
			frame.kind === "showdown"
				? []
				: entries.flatMap((e) =>
						acting?.type === "fold" && acting.seat === e.seat
							? []
							: shows(e, frame.step),
					);
		const row = (text: string, cards: Card[] = []): LogRow => ({
			step: frame.step,
			kind: frame.kind,
			street: frame.street,
			text,
			cards,
			...(hands.length && { hands }),
			note: frame.note,
			...(frame.run && { run: frame.run }),
		});
		switch (frame.kind) {
			case "deal":
				return row(STREET_NAMES.preflop);
			case "posts": {
				const totals = new Map<string, number>();
				for (const i of frame.actions) {
					const action = record.actions[i];
					if (action.type !== "post") continue;
					const name = POST_NAMES[action.kind];
					totals.set(name, (totals.get(name) ?? 0) + action.amount);
				}
				return row(
					Object.values(POST_NAMES)
						.flatMap((name) => {
							const total = totals.get(name);
							return total ? [`${name} ${amount(total)}`] : [];
						})
						.join(" · "),
				);
			}
			case "action": {
				const action = record.actions[frame.actions[0]];
				const seatIn = (index: number) =>
					states[index].players.find((p) => p.seat === action.seat);
				const before = seatIn(frame.state - 1);
				const after = seatIn(frame.state);
				const paid = (before?.stack ?? 0) - (after?.stack ?? 0);
				const words = {
					fold: "folds",
					check: "checks",
					call: `calls ${amount(paid)}`,
					bet: `bets ${amount(after?.bet ?? 0)}`,
					raise: `raises to ${amount(after?.bet ?? 0)}`,
					post: `posts ${amount(paid)}`,
				}[action.type];
				// A player who folds and shows: the cards are named at the fold.
				const shown =
					action.type === "fold" && timeline.shownAt[action.seat] === frame.step
						? timeline.known[action.seat]
						: null;
				return row(
					`${names.full[action.seat]} ${words}${after?.allIn ? ", all-in" : ""}${shown ? " and shows" : ""}`,
					shown ? [...shown] : [],
				);
			}
			case "street": {
				// The board of the step's run, in a hand run twice.
				const shown = boardAt(timeline, frame.step).board;
				const dealt = frame.street === "flop" ? 3 : 1;
				return row(
					`${STREET_NAMES[frame.street]}${frame.run ? ` · run ${frame.run}` : ""}`,
					shown.slice(-dealt),
				);
			}
			case "showdown": {
				// Who turns a hand over on this step, and who mucks on it (a
				// muck is this step's when its cards leave on it).
				const mucked = new Set(
					frame.tweens.flatMap((tw) => (tw.type === "muck" ? [tw.seat] : [])),
				);
				const hands = entries.flatMap((e) => {
					if (e.type === "muck")
						return mucked.has(e.seat)
							? [{ text: `${names.full[e.seat]} mucks`, cards: [] }]
							: [];
					return shows(e, frame.step);
				});
				return { ...row("Showdown"), ...(hands.length && { hands }) };
			}
		}
		// The award: who collected what. In a hand run twice each run has its
		// own award, and its row says what that run paid.
		if (outcome.kind !== "awarded") return row("Pot awarded");
		const awards =
			frame.run && outcome.runs ? outcome.runs[frame.run - 1] : outcome.awards;
		const winners = Object.entries(awards)
			.filter(([, won]) => won > 0)
			.map(([seat, won]) => `${names.full[+seat]} wins ${amount(won)}`)
			.join(" · ");
		return row(
			frame.run && outcome.runs ? `Run ${frame.run}: ${winners}` : winners,
		);
	});
}

/** A card as text: `J♦`. */
export const cardText = (card: Card) =>
	`${card[0] === "T" ? "10" : card[0]}${SUIT_SIGNS[card[1] as Suit]}`;

/**
 * A row as one line of words, for a label: the canvas's, the scrubber's.
 * Hole cards a row names are in it, as text ("Okafor folds and shows A♠ K♠";
 * "Showdown: Brannigan shows 9♥ 9♣, Lindqvist mucks"; "Brannigan wins $9.50.
 * Okafor shows A♠ K♠"). A street's row stays
 * its name: its cards are the board's, which the canvas's label doesn't list.
 */
export function rowWords(row: LogRow): string {
	const cards = (list: Card[]) => list.map(cardText).join(" ");
	const own =
		row.kind === "street" || !row.cards.length
			? row.text
			: `${row.text} ${cards(row.cards)}`;
	if (!row.hands) return own;
	// A showdown's hands follow a colon; on any other row they are a sentence
	// of their own ("Brannigan wins $9.50. Okafor shows A♠ K♠").
	return `${own}${row.kind === "showdown" ? ":" : "."} ${row.hands
		.map((h) => (h.cards.length ? `${h.text} ${cards(h.cards)}` : h.text))
		.join(", ")}`;
}

/**
 * A title and a line of detail for a hand, from what the record knows. With
 * names hidden, the numbers that would identify the hand or the tournament
 * are left out too, so it can't be looked up by them.
 */
export function handTitle(record: HandRecord, anonymize = false) {
	const money = (n: number) => formatAmount(n, record);
	const blinds = `${money(record.sb)}/${money(record.bb)}`;
	const { tournament } = record;
	return {
		title: tournament
			? anonymize
				? "Tournament hand"
				: // A hand built in the editor (no source) has no tournament
					// number of a site's: its id is one the editor made up, which
					// is never shown (issue #168).
					tournament.id && record.source
					? `Tournament #${tournament.id}`
					: tournament.name || "Tournament hand"
			: `${blinds} cash game`,
		detail: [
			record.source?.site,
			record.source && !anonymize && `Hand #${record.source.originalHandId}`,
			tournament && tournament.level > 0 && `Level ${tournament.level}`,
			tournament && `Blinds ${blinds}`,
			record.ante > 0 && `Ante ${money(record.ante)}`,
			`${record.seats.length} players`,
		]
			.filter(Boolean)
			.join(" · "),
	};
}

/** The line for a hand in the list of pasted hands. */
export function handOption(
	record: HandRecord,
	index: number,
	anonymize = false,
) {
	const hero = record.seats.find((s) => s.seat === record.heroSeat)?.cards;
	return [
		`${index + 1}`,
		record.source && !anonymize ? `#${record.source.originalHandId}` : null,
		hero ? hero.map(cardText).join(" ") : null,
	]
		.filter(Boolean)
		.join(" · ");
}
