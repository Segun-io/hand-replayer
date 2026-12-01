import {
	type Action,
	type Board,
	type Card,
	fingerprint,
	formatAmount,
	type HandError,
	type HandRecord,
	type LegalAction,
	legalActions,
	type Pot,
	replay,
	type State,
	type Street,
	validate,
} from "@hand-replayer/engine";
import {
	buildTimeline,
	graphemes,
	positionNames,
	type Timeline,
} from "@hand-replayer/table";
import { newTournamentId } from "./tournament-id";

/**
 * The editor's model: a draft the form edits, and `compile`, which turns it
 * into a hand record and asks the engine about it. Nothing here decides a
 * poker rule. Which actions are legal and for how much comes from
 * `legalActions`, whether a hand can happen from `validate`, and who wins
 * from the table's timeline. The one thing the editor writes itself is the
 * forced posts of a hand built from nothing (`standardPosts`), and the engine
 * checks those like any others.
 *
 * Two rules hold for every change. A unit is only a way to show or to type a
 * number: an amount is held exactly, and what is typed in big blinds or in
 * percent of the pot is rounded to a whole chip where it is typed, in sight.
 * And an edit changes only what was edited: a loaded hand's forced posts and
 * its stacks stay as they were until the user changes them.
 */

export type PostAction = Extract<Action, { type: "post" }>;
export type PlayAction = Exclude<Action, { type: "post" }>;
export type ShowdownEntry = NonNullable<HandRecord["showdown"]>[number];
export type DealtStreet = Exclude<Street, "preflop">;

export const STREETS: readonly Street[] = ["preflop", "flop", "turn", "river"];
/**
 * The longest note the editor lets an action have, in characters as a reader
 * sees them (`noteLength`): an emoji, a flag or a Thai letter with its marks
 * is one.
 */
export const NOTE_LENGTH = 280;
/**
 * And in UTF-16 code units, 16 a character, so that a note of letters stacked
 * with marks can't run to many kilobytes. Real text is inside it: a kiss with
 * two skin tones, among the longest emoji, takes 15.
 */
export const NOTE_UNITS = 16 * NOTE_LENGTH;

/** A note's length in characters as a reader sees them. */
export const noteLength = (text: string) => graphemes(text).length;

/** Whether a note is within the editor's limits. */
export const noteFits = (text: string) =>
	text.length <= NOTE_UNITS && noteLength(text) <= NOTE_LENGTH;

/** Chips (or the currency), or big blinds. */
export type StackUnit = "chips" | "bb";

/** The small or the big blind. */
export type Blind = "sb" | "bb";

/** How a blind nobody typed got its text (`Draft.untyped`). */
export type Untyped = "default" | "filled";

/** A stack as it was typed, and the unit it was typed in. */
export interface HeldStack {
	/** As typed. */
	stack: string;
	/**
	 * The unit `stack` was typed in. The stack is held in it exactly: 12,345
	 * chips stay 12,345 chips while they are shown as 20.58 big blinds, and
	 * 100 big blinds stay 100 big blinds when the big blind changes. Only
	 * typing in the field changes it; the unit the form shows stacks in
	 * (`Draft.stackUnit`) never does.
	 */
	stackIn: StackUnit;
}

export interface SeatDraft extends HeldStack {
	seat: number;
	name: string;
	/**
	 * What the stack was before typing began in the other unit. A field that
	 * shows 20.58 for 12,345 chips stands for 12,345: typing 20.58 into it
	 * again gives the 12,345 back, not 20.58 big blinds.
	 */
	stackWas?: HeldStack;
	cards: readonly [Card, Card] | null;
}

/** The setup a record's forced posts were made for. */
export interface PostSetup {
	sb: number;
	bb: number;
	/** 0 with no ante. */
	ante: number;
	anteType: HandRecord["anteType"];
	straddle: number | undefined;
	buttonSeat: number;
	/** The seats with a player, in seat order. */
	seats: readonly number[];
	tableSize: number;
	/** Whether the posts are the ones the editor would make for it. */
	usual: boolean;
}

/**
 * A hand as the form holds it. Amounts of the setup are the text in their
 * fields, so a half-typed number is a state the draft can be in. Each is in
 * chips or the currency, except a stack, which says its own unit. Actions are
 * the engine's own, without the forced posts, which `compile` puts in front.
 */
export interface Draft {
	game: "cash" | "tournament";
	tableSize: number;
	/** `chips`, or a currency code whose amounts are typed with decimals. */
	currency: string;
	sb: string;
	bb: string;
	anteType: HandRecord["anteType"];
	ante: string;
	/** Empty for none. */
	straddle: string;
	/** Empty for none. */
	rake: string;
	/**
	 * The blinds nobody typed here: a new hand's own (`default`), and one
	 * filled in from the other blind (`filled`). Typing a blind fills the
	 * other one in while it is listed here or empty (`setBlind`). A blind that
	 * is not listed is the user's, or a loaded hand's: only typing in its own
	 * field changes it.
	 */
	untyped?: { readonly sb?: Untyped; readonly bb?: Untyped };
	tournament: {
		id: string;
		name: string;
		buyIn: string;
		level: string;
		playersLeft: string;
		payouts: string;
	};
	/** The unit the form shows stacks in, and reads a typed stack in. */
	stackUnit: StackUnit;
	/** The seats with a player, in seat order. */
	seats: readonly SeatDraft[];
	buttonSeat: number;
	heroSeat: number | null;
	actions: readonly PlayAction[];
	board: Board;
	showdown: readonly ShowdownEntry[];
	/** By index into `actions`. */
	notes: Readonly<Record<number, string>>;
	/** What a loaded record had that the form doesn't edit. */
	kept: {
		/**
		 * The forced posts as the record had them. They are never dropped: the
		 * hand has them whenever the setup is the one they were made for
		 * (`postsFor`), so changing a blind and changing it back changes
		 * nothing. See `compile`.
		 */
		posts: readonly PostAction[] | null;
		postsFor?: PostSetup;
		/** The user asked for the usual posts in place of the record's own. */
		usualPosts?: true;
		/**
		 * Players who left the table, so that they can be put back. Each is
		 * under a number no seat has (`GHOST` and up), which their actions and
		 * what they said at the showdown carry too: a player who leaves takes
		 * nothing with them, and nobody who sits down later inherits it.
		 */
		unseated?: Readonly<Record<number, SeatDraft>>;
		/** The hero, when the hero left the table: their number in `unseated`. */
		unseatedHero?: number;
		/**
		 * The seat the loaded record has each of its players in, by the number
		 * the player has now (a seat, or a number in `unseated`). `posts` and
		 * `postsFor` are written in the record's numbers and stay so; this says
		 * who is who after seats were renumbered. A player added here has none.
		 */
		own?: Readonly<Record<number, number>>;
		secondBoard?: Board;
		deductions?: HandRecord["deductions"];
		tableName?: string;
		/**
		 * The session the hand was played in, which the editor shows nowhere
		 * and keeps through every edit and "Save as a new hand" (#167).
		 */
		session?: HandRecord["session"];
		source?: HandRecord["source"];
	};
}

/** Where a problem is: the tab, and the id of the element it belongs to. */
export interface Place {
	tab: "setup" | "actions";
	id: string;
}
export interface Problem {
	at: Place;
	message: string;
}

/** What the hand needs next. */
export type Next =
	/** The setup has a problem: nothing can be played yet. */
	| { kind: "setup" }
	/** An action or the board has a problem that has to go first. */
	| { kind: "blocked" }
	| { kind: "act"; seat: number; legal: LegalAction[]; state: State }
	| { kind: "deal"; street: DealtStreet }
	| { kind: "showdown"; seats: number[] }
	/** One player is left: the hand is over without a showdown. */
	| { kind: "over" };

/** How the forced posts in front of the hand were made. */
export type PostsState =
	/** By the editor: the usual blinds and antes. */
	| { kind: "usual" }
	/** The record's own, which are not the usual ones. */
	| { kind: "kept" }
	/**
	 * The usual ones, in place of the record's own. `by` names what changed in
	 * the setup since they were posted; it is empty when the user asked.
	 */
	| { kind: "replaced"; by: string[] };

export interface Compiled {
	/** The setup with its forced posts and nothing played; null with a setup problem. */
	base: HandRecord | null;
	/** The whole hand, ready to save; null while there is any problem. */
	record: HandRecord | null;
	/** The hand as far as it can happen, which the preview shows. */
	shown: HandRecord | null;
	timeline: Timeline | null;
	problems: Problem[];
	/** How many forced posts are in front of the draft's actions in the record. */
	postCount: number;
	posts: PostsState;
	/** How many of the draft's actions are in `shown`. */
	applied: number;
	next: Next;
	/** Each seat's position name, also while the setup has a problem. */
	positions: Record<number, string>;
}

// Amounts as text. A currency's amounts are minor units typed with up to two
// decimals; chips are whole numbers.

export const isMoney = (currency: string) => currency.toLowerCase() !== "chips";
const moneyOf = (draft: Pick<Draft, "game" | "currency">) =>
	draft.game === "cash" && isMoney(draft.currency);

/**
 * The digits of a number as typed. A comma is read only as a thousands
 * separator, so it has to stand before groups of three digits (`1,500`,
 * `12,345.50`). Any other comma, as in `1,50`, makes the text no number at
 * all: read as a separator it would be a hundred times what a decimal comma
 * means.
 */
function digits(
	text: string,
): { whole: string; decimals: string; point: boolean } | null {
	const m = /^([1-9]\d{0,2}(?:,\d{3})+|\d*)(\.(\d*))?$/.exec(text.trim());
	if (!m || !/\d/.test(m[0])) return null;
	return {
		whole: m[1].replaceAll(",", ""),
		decimals: m[3] ?? "",
		point: m[2] !== undefined,
	};
}

/**
 * What to say when a text isn't an amount because of where its comma is, or
 * null when a comma isn't the reason.
 */
export function commaProblem(text: string, decimals: boolean): string | null {
	if (!text.includes(",") || digits(text) || !/^[\d.,\s]+$/.test(text))
		return null;
	return decimals
		? "A comma only separates thousands, as in 1,500. Write decimals after a point, as in 1.50."
		: "A comma only separates thousands, as in 1,500.";
}

/** Reads an amount as typed, in minor units, or null when it isn't one. */
export function parseAmount(text: string, money: boolean): number | null {
	const d = digits(text);
	if (!d || (money ? d.decimals.length > 2 : d.point)) return null;
	const n = money
		? Number(d.whole || 0) * 100 + Number(d.decimals.padEnd(2, "0"))
		: Number(d.whole);
	return Number.isSafeInteger(n) ? n : null;
}

/** An amount in minor units as the text of a field: `1250`, `0.50`, `3`. */
export function amountText(n: number, money: boolean): string {
	if (!money) return String(n);
	const cents = n % 100;
	return `${Math.floor(n / 100)}${cents ? `.${String(cents).padStart(2, "0")}` : ""}`;
}

/** An amount read from a number in another unit. */
export interface Read {
	/** In minor units, rounded to the nearest one. */
	amount: number;
	/** Whether what was typed is that amount exactly, with no rounding. */
	exact: boolean;
}

/** The typed number times `by` over `per`, worked out in whole numbers. */
function scaled(
	d: { whole: string; decimals: string },
	by: number,
	per = 1n,
): Read | null {
	if (!Number.isSafeInteger(by) || by < 0) return null;
	const scale = 10n ** BigInt(d.decimals.length) * per;
	const product = BigInt(`${d.whole}${d.decimals}` || "0") * BigInt(by);
	// Half a minor unit rounds up.
	const amount = Number((product * 2n + scale) / (scale * 2n));
	return Number.isSafeInteger(amount)
		? { amount, exact: product % scale === 0n }
		: null;
}

/**
 * Reads a number of big blinds as typed. It is rounded to a whole minor unit
 * here, where it is typed, and `exact` says whether it had to be, so that the
 * form can show the amount it came to.
 */
export function readBb(text: string, bb: number): Read | null {
	const d = digits(text);
	return d ? scaled(d, bb) : null;
}

/** Reads a number of big blinds as typed, in minor units, or null. */
export const parseBb = (text: string, bb: number): number | null =>
	readBb(text, bb)?.amount ?? null;

/**
 * An amount as a number of big blinds, to two decimals: `100`, `12.5`. This
 * is for showing: 12,345 at 600 is `20.58`, which read back is 12,348.
 */
export const bbText = (n: number, bb: number) =>
	String(Math.round((n / bb) * 100) / 100);

const sum = (ns: readonly number[]) => ns.reduce((a, b) => a + b, 0);
export const potTotal = (pots: readonly Pot[]) =>
	sum(pots.map((p) => p.amount));

function clockwise(seats: readonly number[], after: number): number[] {
	const sorted = [...seats].sort((a, b) => a - b);
	return [
		...sorted.filter((n) => n > after),
		...sorted.filter((n) => n <= after),
	];
}

type PostFields = Pick<
	HandRecord,
	"seats" | "buttonSeat" | "sb" | "bb" | "ante" | "anteType" | "straddle"
>;

/** Who posts what in a hand built in the editor. */
function blindSeats(r: {
	seats: readonly { seat: number }[];
	buttonSeat: number;
}) {
	const order = clockwise(
		r.seats.map((s) => s.seat),
		r.buttonSeat,
	);
	const headsUp = order.length === 2;
	const sb = headsUp ? r.buttonSeat : order[0];
	const bb = headsUp ? order[0] : order[1];
	return { sb, bb, straddle: headsUp ? null : clockwise(order, bb)[0] };
}

/**
 * The forced posts of a hand built in the editor, in the order PokerStars and
 * GGPoker write them, which is the order both importers keep: the antes (each
 * player's in seat order, or the big blind's ante), then the small and big
 * blind on the two seats after the button (the button and the other seat
 * heads-up), then a straddle from the seat after the big blind. A short stack
 * posts what it has, in that order, so a short big blind pays the ante first.
 * The engine checks them: a hand they don't fit shows the engine's reason in
 * the setup.
 */
export function standardPosts(r: PostFields): PostAction[] {
	const left = new Map(r.seats.map((s) => [s.seat, s.stack]));
	const posts: PostAction[] = [];
	const post = (seat: number, kind: PostAction["kind"], owed: number) => {
		const amount = Math.min(owed, left.get(seat) ?? 0);
		if (amount <= 0) return;
		left.set(seat, (left.get(seat) ?? 0) - amount);
		posts.push({ seat, street: "preflop", type: "post", kind, amount });
	};
	const seats = blindSeats(r);
	if (r.anteType === "each")
		for (const seat of [...left.keys()].sort((a, b) => a - b))
			post(seat, "ante", r.ante);
	if (r.anteType === "bb") post(seats.bb, "ante", r.ante);
	post(seats.sb, "sb", r.sb);
	post(seats.bb, "bb", r.bb);
	if (r.straddle !== undefined && seats.straddle !== null)
		post(seats.straddle, "straddle", r.straddle);
	return posts;
}

/**
 * Two posts are the same post when their fields are: compared field by
 * field, never as text, because a record from the backend has its keys in
 * another order than the importer writes them (issue #95).
 */
const samePost = (a: PostAction, b: PostAction) =>
	a.seat === b.seat &&
	a.street === b.street &&
	a.kind === b.kind &&
	a.amount === b.amount;

/** Whether two lists of cards hold the same cards, in any order. */
const sameCards = (a: readonly Card[] | undefined, b: readonly Card[]) =>
	a !== undefined &&
	a.length === b.length &&
	b.every((card) => a.includes(card));

const samePosts = (a: readonly PostAction[], b: readonly PostAction[]) =>
	a.length === b.length && b.every((s) => a.some((p) => samePost(p, s)));

/** Whether the posts a record has are the standard ones, in any order. */
const postsAreStandard = (
	posts: readonly PostAction[],
	record: PostFields,
): boolean => samePosts(posts, standardPosts(record));

/**
 * The name each player has in the record, by seat: the name typed, or for a
 * player with none, in seat order, "Villain 1", "Villain 2", … and "Hero"
 * for the hero, each one no other player has (issue #152). Two players who
 * typed the same name keep it: that is a problem `compile` shows.
 */
export function recordNames(draft: Draft): Record<number, string> {
	const typed = draft.seats.filter((s) => s.name.trim());
	const taken = new Set(typed.flatMap((s) => [s.name, s.name.trim()]));
	const names: Record<number, string> = {};
	let villain = 1;
	const nextVillain = () => {
		while (taken.has(`Villain ${villain}`)) villain++;
		return `Villain ${villain++}`;
	};
	for (const s of [...draft.seats].sort(bySeat)) {
		if (s.name.trim()) {
			names[s.seat] = s.name;
			continue;
		}
		const name =
			s.seat === draft.heroSeat && !taken.has("Hero") ? "Hero" : nextVillain();
		taken.add(name);
		names[s.seat] = name;
	}
	return names;
}

/**
 * A new hand: an eight-handed cash game that is valid as it stands. Nobody
 * has a name, the hero included: the record calls the hero "Hero" and the
 * others "Villain 1", "Villain 2", … (`recordNames`), and the name fields say
 * so in their placeholders.
 */
export function newDraft(): Draft {
	return {
		game: "cash",
		tableSize: 8,
		currency: "USD",
		sb: "0.50",
		bb: "1",
		anteType: "none",
		ante: "",
		straddle: "",
		rake: "",
		untyped: { sb: "default", bb: "default" },
		tournament: {
			// Made now, so the preview, an export and every save of the hand
			// have the same one; a cash record leaves it out.
			id: newTournamentId(),
			name: "",
			buyIn: "",
			level: "1",
			playersLeft: "",
			payouts: "",
		},
		stackUnit: "bb",
		seats: [1, 2, 3, 4, 5, 6, 7, 8].map((seat) => ({
			seat,
			name: "",
			stack: "100",
			stackIn: "bb",
			cards: null,
		})),
		buttonSeat: 1,
		heroSeat: 1,
		actions: [],
		board: {},
		showdown: [],
		notes: {},
		kept: { posts: null },
	};
}

/**
 * A saved record as a draft. Compiled unchanged, it gives back the same hand:
 * the same fingerprint, notes and source. Only spellings the fingerprint
 * ignores can differ (seats in seat order, a shown hand's cards on its seat).
 */
export function draftFromRecord(record: HandRecord): Draft {
	const money = isMoney(record.currency);
	const text = (n: number) => amountText(n, money);
	const posts = record.actions.filter(
		(a, i): a is PostAction =>
			a.type === "post" && record.actions.slice(0, i).every(isPost),
	);
	const t = record.tournament;
	// A shown hand can be on its showdown entry only; the form has one place
	// for a seat's cards.
	const shown = (seat: number) =>
		record.showdown?.find((e) => e.seat === seat && e.cards)?.cards;
	return {
		game: t ? "tournament" : "cash",
		tableSize: record.tableSize,
		currency: record.currency,
		sb: text(record.sb),
		bb: text(record.bb),
		anteType: record.anteType,
		ante: record.ante ? text(record.ante) : "",
		straddle: record.straddle === undefined ? "" : text(record.straddle),
		rake: record.rake ? text(record.rake) : "",
		tournament: {
			id: t?.id ?? "",
			name: t?.name ?? "",
			// A buy-in and payouts are money, whatever the chips are.
			buyIn: t?.buyIn ? amountText(t.buyIn, true) : "",
			level: String(t?.level ?? 1),
			playersLeft: t?.playersLeft ? String(t.playersLeft) : "",
			payouts: (t?.payouts ?? []).map((n) => amountText(n, true)).join(", "),
		},
		stackUnit: "chips",
		seats: [...record.seats]
			.sort((a, b) => a.seat - b.seat)
			.map((s) => ({
				seat: s.seat,
				name: s.name,
				stack: text(s.stack),
				stackIn: "chips",
				cards: s.cards ?? shown(s.seat) ?? null,
			})),
		buttonSeat: record.buttonSeat,
		heroSeat: record.heroSeat ?? null,
		actions: record.actions.slice(posts.length) as PlayAction[],
		board: record.board,
		showdown: record.showdown ?? [],
		// A note on a forced post, which only another program can have made,
		// gets an index below zero and is in the hand while those posts are.
		notes: Object.fromEntries(
			Object.entries(record.notes ?? {}).map(
				([k, v]) => [Number(k) - posts.length, v] as const,
			),
		),
		kept: {
			posts,
			postsFor: {
				sb: record.sb,
				bb: record.bb,
				ante: record.anteType === "none" ? 0 : record.ante,
				anteType: record.anteType,
				straddle: record.straddle,
				buttonSeat: record.buttonSeat,
				seats: record.seats.map((s) => s.seat).sort((a, b) => a - b),
				tableSize: record.tableSize,
				usual: postsAreStandard(posts, record),
			},
			own: Object.fromEntries(record.seats.map((s) => [s.seat, s.seat])),
			secondBoard: record.secondBoard,
			deductions: record.deductions,
			tableName: record.tableName,
			session: record.session,
			source: record.source,
		},
	};
}

const isPost = (a: Action) => a.type === "post";

const at = (tab: Place["tab"], id: string, message: string): Problem => ({
	at: { tab, id },
	message,
});

/** The engine's reasons that read better in other words; the rest are shown as they are. */
const REASONS: Record<string, string> = {
	"Invalid blinds": "The big blind can't be smaller than the small blind.",
	"Invalid straddle": "A straddle is at least twice the big blind.",
	"Illegal amount": "This amount isn't allowed here.",
	"Illegal action": "This action isn't allowed here.",
	"Acting out of turn": "It isn't this player's turn here.",
	"Duplicate card": "This card is in the hand twice.",
	"Hand already ended": "The hand is already over before this.",
	"Betting round is incomplete": "The betting before this isn't finished.",
	"Missing board cards": "The cards of this street aren't dealt.",
	"Incorrect forced post amount":
		"The blinds and antes don't fit these stacks.",
	"Total stacks exceed safe integer range": "The stacks are too large.",
	"Unknown seat": "This player is no longer at the table.",
};
const words = (reason: string) => REASONS[reason] ?? `${reason}.`;

/** The seat fields a schema path names, as the ids of the form. */
function setupPlace(path: string, seats: readonly number[]): string {
	const seat = /^seats\.(\d+)\.(name|stack|cards|seat)/.exec(path);
	if (seat)
		return `seat-${seats[Number(seat[1])]}-${seat[2] === "seat" ? "name" : seat[2]}`;
	if (path === "seats") return "players";
	if (path === "buttonSeat") return "button";
	if (path === "heroSeat") return "hero";
	if (path === "tournament") return "tournament-level";
	if (path.startsWith("actions.")) return "posts";
	return path;
}

function boardUpTo(board: Board, street: Street): Board {
	const depth = STREETS.indexOf(street);
	return {
		...(depth >= 1 && board.flop ? { flop: board.flop } : {}),
		...(depth >= 2 && board.turn ? { turn: board.turn } : {}),
		...(depth >= 3 && board.river ? { river: board.river } : {}),
	};
}

/** The deepest street the board has cards for. */
export function deepest(board: Board): Street {
	return board.river
		? "river"
		: board.turn
			? "turn"
			: board.flop
				? "flop"
				: "preflop";
}

/** The record cut to its first `count` actions, with the board they reach. */
function cut(record: HandRecord, count: number, street: Street): HandRecord {
	const { showdown: _s, secondBoard: _b, notes, ...rest } = record;
	const kept = Object.entries(notes ?? {}).filter(([k]) => Number(k) < count);
	return {
		...rest,
		actions: record.actions.slice(0, count),
		board: boardUpTo(record.board, street),
		...(kept.length ? { notes: Object.fromEntries(kept) } : {}),
	};
}

/** The engine's state just before the record's action `index`. */
function stateBefore(record: HandRecord, index: number): State | undefined {
	try {
		return replay(cut(record, index, record.actions[index].street)).at(-1);
	} catch {
		return undefined;
	}
}

/** What the engine allows at the record's action `index`, before it is made. */
export function legalAt(record: HandRecord, index: number): LegalAction[] {
	const state = stateBefore(record, index);
	return state ? legalActions(state) : [];
}

const actionIndex = (path: string) => {
	const m = /^actions\.(\d+)/.exec(path);
	return m ? Number(m[1]) : null;
};

// Stacks. A stack is held in the unit it was typed in, and shown in the unit
// the form shows stacks in.

/** A held stack in minor units, or null when it isn't an amount. */
function stackAmount(
	held: HeldStack,
	bb: number | null,
	money: boolean,
): number | null {
	if (held.stackIn === "chips") return parseAmount(held.stack, money);
	return bb ? parseBb(held.stack, bb) : null;
}

/** A held stack as text in `unit`, or null when it can't be worked out. */
function stackIn(draft: Draft, held: HeldStack, unit: StackUnit) {
	if (held.stackIn === unit) return held.stack;
	const money = moneyOf(draft);
	const bb = parseAmount(draft.bb, money);
	const amount = stackAmount(held, bb, money);
	if (!bb || amount === null) return null;
	return unit === "bb" ? bbText(amount, bb) : amountText(amount, money);
}

/**
 * Whether a seat's stack can't be shown in the unit the form shows stacks
 * in: one is held in the other unit, and the big blind isn't a number to
 * work it out with. Its field is then empty, says it needs the big blind,
 * and can't be typed into (`setSeat` takes no stack for it), so it never
 * shows a number in the wrong unit and the stack stays held as typed.
 */
export function stackWaits(draft: Draft, seat: SeatDraft): boolean {
	return (
		seat.stack.trim() !== "" &&
		seat.stackIn !== draft.stackUnit &&
		!parseAmount(draft.bb, moneyOf(draft))
	);
}

/**
 * What a seat's stack field shows: the stack in the unit the form shows
 * stacks in, or nothing while it can't be worked out (`stackWaits`). Showing
 * changes nothing: 12,345 chips shown as `20.58` are still 12,345 chips.
 */
export const stackText = (draft: Draft, seat: SeatDraft): string =>
	stackWaits(draft, seat)
		? ""
		: (stackIn(draft, seat, draft.stackUnit) ?? seat.stack);

/**
 * The seat's stack in minor units, when its field doesn't say it exactly:
 * the field is in big blinds and either shows a rounded number (`20.58` for
 * 12,345 at 600) or holds one that isn't a whole number of chips (`20.581`,
 * which is rounded to 12,349). Null when the field is exact, so the form
 * shows the exact stack only where there is something to say.
 */
export function stackRounded(draft: Draft, seat: SeatDraft): number | null {
	if (draft.stackUnit !== "bb") return null;
	const money = moneyOf(draft);
	const bb = parseAmount(draft.bb, money);
	const amount = stackAmount(seat, bb, money);
	if (!bb || amount === null) return null;
	const read = readBb(stackText(draft, seat), bb);
	return read?.exact && read.amount === amount ? null : amount;
}

// The forced posts. A hand built here has the usual ones (`standardPosts`).
// A loaded hand has its own, which stay for as long as the setup they were
// made for does.

const sameSeats = (a: readonly number[], b: readonly number[]) =>
	a.length === b.length && a.every((n, i) => n === b[i]);

/**
 * The seat the loaded record has a player in, by the number the player has
 * now, or undefined for a player the record doesn't have.
 */
const ownSeat = (draft: Draft, seat: number): number | undefined =>
	draft.kept.own?.[seat];

/** What differs in the setup from the one the record's posts were made for, in words. */
function postChanges(draft: Draft): string[] {
	const made = draft.kept.postsFor;
	if (!made) return [];
	const money = moneyOf(draft);
	const amount = (text: string) => parseAmount(text, money);
	const ante = draft.anteType === "none" ? 0 : amount(draft.ante);
	const straddle = draft.straddle.trim() ? amount(draft.straddle) : undefined;
	// The players the record had, each wherever they sit now.
	const seats = draft.seats
		.map((s) => ownSeat(draft, s.seat) ?? Number.NaN)
		.sort((a, b) => a - b);
	// A button on an empty seat is where the record has it while nobody moved.
	const button = draft.seats.some((s) => s.seat === draft.buttonSeat)
		? ownSeat(draft, draft.buttonSeat)
		: draft.buttonSeat;
	return [
		...(amount(draft.sb) === made.sb ? [] : ["the small blind"]),
		...(amount(draft.bb) === made.bb ? [] : ["the big blind"]),
		...(draft.anteType === made.anteType && ante === made.ante
			? []
			: ["the ante"]),
		...(straddle === made.straddle ? [] : ["the straddle"]),
		...(button === made.buttonSeat ? [] : ["the button"]),
		...(sameSeats(seats, made.seats) ? [] : ["the players at the table"]),
	];
}

/**
 * The record's own posts under the numbers its players have now: the same
 * posts by the same players. It is the record's own array while nobody was
 * renumbered, and null when a player who posted is not at the table.
 */
function ownPosts(draft: Draft): readonly PostAction[] | null {
	const { posts, own } = draft.kept;
	if (!posts) return null;
	const now = new Map<number, number>();
	for (const s of draft.seats) {
		const was = own?.[s.seat];
		if (was !== undefined) now.set(was, s.seat);
	}
	if (posts.every((p) => now.get(p.seat) === p.seat)) return posts;
	const moved: PostAction[] = [];
	for (const p of posts) {
		const seat = now.get(p.seat);
		if (seat === undefined) return null;
		moved.push({ ...p, seat });
	}
	return moved;
}

/** How the draft's forced posts are made (see `PostsState`). */
function postsState(draft: Draft): PostsState {
	const { posts, postsFor, usualPosts } = draft.kept;
	if (!posts || !postsFor || postsFor.usual) return { kind: "usual" };
	if (usualPosts) return { kind: "replaced", by: [] };
	const by = postChanges(draft);
	return by.length ? { kind: "replaced", by } : { kind: "kept" };
}

/**
 * The forced posts of the draft's hand. The record's own are used whenever
 * the setup is the one they were made for. When they are the usual posts,
 * they follow a changed stack as the usual posts do; when they are not (a
 * dead blind, a straddle from another seat), they stay as they are and the
 * engine says if a changed stack no longer fits them.
 */
function postsOf(
	draft: Draft,
	setup: HandRecord,
	state: PostsState,
	posts: readonly PostAction[] | null,
): readonly PostAction[] {
	if (!posts || !draft.kept.postsFor || state.kind === "replaced")
		return standardPosts(setup);
	if (state.kind === "kept") return posts;
	if (postChanges(draft).length) return standardPosts(setup);
	const standard = standardPosts(setup);
	// The same posts: the record's order, which its fingerprint covers.
	return samePosts(posts, standard) ? posts : standard;
}

/**
 * The record's own posts while the hand has them: the setup is the one they
 * were made for and the usual ones weren't asked for. Otherwise none.
 */
function postsInForce(draft: Draft): readonly PostAction[] {
	if (draft.kept.usualPosts || postChanges(draft).length) return [];
	return ownPosts(draft) ?? [];
}

/**
 * Each player's position as the table names it (`positionNames`): by the
 * hand's own posts while it has them, and by the button otherwise.
 */
export function positionsOf(draft: Draft): Record<number, string> {
	return positionNames({
		seats: draft.seats.map((s) => ({ seat: s.seat, name: s.name, stack: 1 })),
		buttonSeat: draft.buttonSeat,
		actions: postsInForce(draft),
	} as unknown as HandRecord);
}

/**
 * Turns the draft into a record and asks the engine about it.
 *
 * A call's amount is the engine's: when an earlier bet or a stack changes, a
 * later call is brought to what `legalActions` says a call costs there. Any
 * other action the engine refuses is a problem at that action, and the hand
 * is shown up to it.
 */
export function compile(draft: Draft): Compiled {
	const problems: Problem[] = [];
	const setup = (id: string, message: string) =>
		problems.push(at("setup", id, message));
	const money = moneyOf(draft);
	const currency = draft.game === "cash" ? draft.currency : "chips";
	const amount = (text: string) => parseAmount(text, money);
	/** What to say about a field that isn't an amount. */
	const enter = (text: string, otherwise: string, decimals = money) =>
		commaProblem(text, decimals) ?? otherwise;
	const seatNumbers = draft.seats.map((s) => s.seat);
	const postsHow = postsState(draft);
	const own = ownPosts(draft);
	const failed = (): Compiled => ({
		base: null,
		record: null,
		shown: null,
		timeline: null,
		problems,
		postCount: 0,
		posts: postsHow,
		applied: 0,
		next: { kind: "setup" },
		positions: positionsOf(draft),
	});

	// The setup's fields, as numbers.
	const sb = amount(draft.sb);
	const bb = amount(draft.bb);
	if (!sb) setup("sb", enter(draft.sb, "Enter the small blind."));
	if (!bb) setup("bb", enter(draft.bb, "Enter the big blind."));
	let ante = 0;
	if (draft.anteType !== "none") {
		ante = amount(draft.ante) ?? 0;
		if (!ante)
			setup("ante", enter(draft.ante, "Enter the ante, or choose no ante."));
	}
	let straddle: number | undefined;
	if (draft.straddle.trim()) {
		straddle = amount(draft.straddle) ?? undefined;
		if (!straddle)
			setup(
				"straddle",
				enter(draft.straddle, "Enter the straddle, or leave it empty."),
			);
		else if (draft.seats.length === 2)
			setup("straddle", "There is no straddle heads-up.");
	}
	let rake = 0;
	if (draft.game === "cash" && draft.rake.trim()) {
		const n = amount(draft.rake);
		if (n === null)
			setup("rake", enter(draft.rake, "Enter the rake, or leave it empty."));
		else rake = n;
	}
	const names = new Set<string>();
	const given = recordNames(draft);
	const seats = draft.seats.map((s) => {
		// A typed name goes into the record as it is: a loaded hand's names
		// are part of its fingerprint. The form trims a name when its field is
		// left. A player with no name gets one no other player has.
		const typed = s.name.trim() ? s.name : null;
		if (typed !== null && names.has(typed))
			setup(`seat-${s.seat}-name`, "Two players can't have the same name.");
		if (typed !== null) names.add(typed);
		const name = typed ?? given[s.seat];
		// The stack is the amount it was typed as, in the unit it was typed in.
		// Without a big blind, a stack in big blinds waits for it.
		const stack =
			s.stackIn === "bb" && !bb
				? /\d/.test(s.stack)
					? 1
					: null
				: stackAmount(s, bb, money);
		if (!stack)
			setup(
				`seat-${s.seat}-stack`,
				enter(s.stack, "Enter a stack.", money || s.stackIn === "bb"),
			);
		return {
			seat: s.seat,
			name,
			stack: stack ?? 0,
			...(s.cards ? { cards: s.cards } : {}),
		};
	});
	let tournament: HandRecord["tournament"];
	if (draft.game === "tournament") {
		const t = draft.tournament;
		const whole = (text: string, fallback: number) =>
			text.trim() ? parseAmount(text, false) : fallback;
		const level = whole(t.level, 1);
		const playersLeft = whole(t.playersLeft, 0);
		const buyIn = t.buyIn.trim() ? parseAmount(t.buyIn, true) : 0;
		const payouts = t.payouts
			.split(/[,;\n]/)
			.map((p) => p.trim().replace(/^[$€£]/, ""))
			.filter(Boolean)
			.map((p) => parseAmount(p, true));
		if (level === null)
			setup("tournament-level", "Enter the level as a number.");
		if (playersLeft === null)
			setup("tournament-playersLeft", "Enter the players left as a number.");
		if (buyIn === null)
			setup("tournament-buyIn", "Enter the buy-in as an amount.");
		if (payouts.includes(null))
			setup(
				"tournament-payouts",
				"Enter the payouts as amounts with commas between them.",
			);
		tournament = {
			id: t.id,
			name: t.name,
			buyIn: buyIn ?? 0,
			level: level ?? 1,
			playersLeft: playersLeft ?? 0,
			payouts: payouts.filter((p): p is number => p !== null),
		};
	}
	if (problems.length || !sb || !bb) return failed();

	const setupRecord: HandRecord = {
		version: 2,
		schemaVersion: 2,
		game: "NLHE",
		tableSize: draft.tableSize,
		sb,
		bb,
		ante,
		anteType: draft.anteType,
		...(straddle === undefined ? {} : { straddle }),
		currency,
		seats,
		buttonSeat: draft.buttonSeat,
		...(draft.heroSeat === null ? {} : { heroSeat: draft.heroSeat }),
		actions: [],
		board: {},
		rake,
		...(draft.kept.deductions ? { deductions: draft.kept.deductions } : {}),
		...(draft.kept.tableName === undefined
			? {}
			: { tableName: draft.kept.tableName }),
		...(tournament ? { tournament } : {}),
		...(draft.kept.session ? { session: draft.kept.session } : {}),
		...(draft.kept.source ? { source: draft.kept.source } : {}),
	};
	const posts = postsOf(draft, setupRecord, postsHow, own);
	const postCount = posts.length;
	// The engine waits for a straddle the record says there is. One that
	// can't be posted would leave the hand with nobody to act.
	if (straddle !== undefined && !posts.some((p) => p.kind === "straddle")) {
		const seat = blindSeats(setupRecord).straddle;
		const name = seats.find((s) => s.seat === seat)?.name.trim();
		setup(
			"straddle",
			posts === own || seat === null
				? "Nobody posts this straddle. Leave it empty."
				: `${name || "The player after the big blind"} would straddle, but the ante takes their whole stack. Leave the straddle empty, or give them more chips.`,
		);
		return failed();
	}
	const base: HandRecord = { ...setupRecord, actions: [...posts] };
	const baseErrors = validate(base);
	if (baseErrors.length) {
		for (const e of baseErrors)
			setup(
				setupPlace(
					e.path,
					seats.map((s) => s.seat),
				),
				words(e.reason),
			);
		return failed();
	}
	const positions = positionNames(base);

	// The whole hand.
	const play = (id: string, message: string) =>
		problems.push(at("actions", id, message));
	// A note on a forced post belongs to the record's own posts.
	const firstNote = posts === own ? -postCount : 0;
	const notes = Object.entries(draft.notes).filter(
		([k, v]) => v && Number(k) >= firstNote && Number(k) < draft.actions.length,
	);
	// A shown hand shows the seat's cards. An entry that already lists them,
	// in whatever order (a GGPoker showdown can list them in another order
	// than the deal), keeps its own order, so a loaded hand compiles to the
	// identical record (issue #95).
	const showdown = draft.showdown
		.filter((e) => seatNumbers.includes(e.seat))
		.map((e) => {
			const cards = draft.seats.find((s) => s.seat === e.seat)?.cards;
			return e.type === "show" && cards && !sameCards(e.cards, cards)
				? { ...e, cards }
				: e;
		});
	let candidate: HandRecord = {
		...base,
		actions: [...posts, ...draft.actions],
		board: draft.board,
		...(draft.kept.secondBoard ? { secondBoard: draft.kept.secondBoard } : {}),
		...(showdown.length ? { showdown } : {}),
		...(notes.length
			? {
					notes: Object.fromEntries(
						notes.map(([k, v]) => [Number(k) + postCount, v]),
					),
				}
			: {}),
	};
	for (let guard = draft.actions.length + 8; guard > 0; guard--) {
		const errors = validate(candidate);
		if (!errors.length) break;
		const [first] = errors;
		const index = actionIndex(first.path);
		if (index === null) {
			// The schema: cards that repeat, or something the form can't make.
			if (!problems.length)
				for (const e of errors) problems.push(schemaProblem(e, seatNumbers));
			candidate = base;
			break;
		}
		if (index < candidate.actions.length) {
			const action = candidate.actions[index];
			if (
				!problems.length &&
				action.type === "call" &&
				first.reason === "Illegal amount"
			) {
				// What a call costs here now, by the engine.
				const state = stateBefore(candidate, index);
				const call =
					state && legalActions(state).find((l) => l.type === "call");
				if (call && "min" in call && call.min !== action.amount) {
					candidate = {
						...candidate,
						actions: candidate.actions.map((a, i) =>
							i === index ? { ...action, amount: call.min } : a,
						),
					};
					continue;
				}
			}
			if (!problems.length)
				play(`action-${Math.max(0, index - postCount)}`, words(first.reason));
			candidate = cut(candidate, index, action.street);
			continue;
		}
		// Past the last action: the board has cards the betting hasn't reached.
		const street = deepest(candidate.board);
		if (!problems.length) play(`board-${street}`, words(first.reason));
		if (street === "preflop") {
			candidate = base;
			break;
		}
		candidate = cut(
			candidate,
			candidate.actions.length,
			STREETS[STREETS.indexOf(street) - 1],
		);
	}

	let timeline: Timeline;
	try {
		timeline = buildTimeline(candidate, { showCards: "known" });
	} catch (error) {
		// `validate` passed, so this is not expected; say so rather than crash.
		play("hand", error instanceof Error ? error.message : String(error));
		return { ...failed(), base, postCount, positions };
	}
	const applied = Math.min(
		draft.actions.length,
		candidate.actions.length - postCount,
	);
	const final = timeline.states[timeline.states.length - 1];
	const live = final.players.filter((p) => !p.folded).map((p) => p.seat);
	const blocked = problems.length > 0;
	let next: Next;
	if (blocked) next = { kind: "blocked" };
	else if (final.toAct !== null)
		next = {
			kind: "act",
			seat: final.toAct,
			legal: legalActions(final),
			state: final,
		};
	else if (live.length < 2) next = { kind: "over" };
	else if (final.board.length < 5)
		next = {
			kind: "deal",
			street:
				final.board.length === 0
					? "flop"
					: final.board.length === 3
						? "turn"
						: "river",
		};
	else next = { kind: "showdown", seats: clockwise(live, base.buttonSeat) };

	// The rake comes out of the pot, so it has to fit in it: in the pot so
	// far while the hand isn't finished, since that is the hand that is saved.
	// A hand that is over also has to pay its pots: the record says who showed
	// and who mucked.
	if (!blocked) {
		const finished = next.kind === "over" || next.kind === "showdown";
		const pot = potTotal(final.pots);
		if (rake > pot)
			setup(
				"rake",
				`The rake can't be more than the pot, which is ${formatAmount(pot, base)}${finished ? "" : " so far"}.`,
			);
		else if (finished && timeline.outcome.kind !== "awarded")
			play(
				"showdown",
				"Say who shows and who mucks, so that the pots can be awarded.",
			);
	}
	return {
		base,
		record: problems.length ? null : candidate,
		shown: candidate,
		timeline,
		problems,
		postCount,
		posts: postsHow,
		applied,
		next,
		positions,
	};
}

function schemaProblem(e: HandError, seats: readonly number[]): Problem {
	const street = /^(?:board|secondBoard)\.(flop|turn|river)/.exec(e.path);
	if (street) return at("actions", `board-${street[1]}`, words(e.reason));
	if (e.path.startsWith("showdown"))
		return at("actions", "showdown", words(e.reason));
	if (e.path.startsWith("notes")) return at("actions", "hand", words(e.reason));
	return at("setup", setupPlace(e.path, seats), words(e.reason));
}

/**
 * The record to save. An imported hand keeps its original text only while it
 * is still the hand that was imported: once the hand as played has changed
 * (its fingerprint no longer matches), the text describes another hand, with
 * names and cards the editor may have been used to change, so it is left out.
 * A note changes nothing the fingerprint covers.
 */
export function recordToSave(record: HandRecord): HandRecord {
	const { source } = record;
	if (
		!source?.rawText ||
		!source.fingerprint ||
		source.fingerprint === fingerprint(record)
	)
		return record;
	const { rawText: _gone, ...rest } = source;
	return { ...record, source: rest };
}

// Changes to a draft. Each returns a new draft, and changes only what it is
// asked to change: a hand's forced posts and the stacks nobody typed over
// stay exactly what they were.

/** A change to what was played: the showdown and a second board go with it. */
const replayed = (draft: Draft): Draft => ({
	...draft,
	showdown: [],
	kept: { ...draft.kept, secondBoard: undefined },
});

/**
 * The setup's amounts as text in another kind of unit, a currency or chips.
 * They stay what they are in minor units, so the hand as played stays valid:
 * $0.50/$1.00 becomes 50/100 in chips, and back.
 */
function rescaled(draft: Draft, before: boolean, after: boolean): Draft {
	if (before === after) return draft;
	const again = (text: string) => {
		const n = parseAmount(text, before);
		return n === null ? text : amountText(n, after);
	};
	const held = <T extends HeldStack>(h: T): T =>
		h.stackIn === "chips" ? { ...h, stack: again(h.stack) } : h;
	return {
		...draft,
		sb: again(draft.sb),
		bb: again(draft.bb),
		ante: again(draft.ante),
		straddle: again(draft.straddle),
		rake: again(draft.rake),
		seats: draft.seats.map(({ stackWas: _was, ...seat }) => held(seat)),
	};
}

export function setField(
	draft: Draft,
	field: "sb" | "bb" | "ante" | "anteType" | "straddle" | "rake" | "currency",
	value: string,
): Draft {
	const next = { ...draft, [field]: value } as Draft;
	if (field === "rake")
		// The parts of the rake no longer add up to it.
		return { ...next, kept: { ...next.kept, deductions: undefined } };
	// A currency and chips write the same amounts differently.
	return field === "currency"
		? rescaled(next, moneyOf(draft), moneyOf(next))
		: next;
}

const otherBlind = (blind: Blind): Blind => (blind === "sb" ? "bb" : "sb");

/**
 * What a blind is filled in with from the other one: twice the small blind,
 * or half the big blind. They are worked out in minor units, so twice is
 * exact, and half of an odd amount is rounded down to a whole one (`rounded`),
 * as odd big blinds are played in chips (1/3, 12/25) and in cents
 * ($0.02/$0.05); in a currency only an odd number of cents is rounded, so $3
 * gives $1.50. `text` is empty when
 * half comes to nothing (a big blind of one chip or one cent). Null when the
 * other blind isn't an amount above zero.
 */
function blindFrom(
	draft: Draft,
	blind: Blind,
): { text: string; rounded: boolean } | null {
	const money = moneyOf(draft);
	const other = parseAmount(draft[otherBlind(blind)], money);
	if (!other) return null;
	const amount = blind === "bb" ? other * 2 : Math.floor(other / 2);
	if (!Number.isSafeInteger(amount)) return null;
	return {
		text: amount > 0 ? amountText(amount, money) : "",
		rounded: blind === "sb" && other % 2 === 1,
	};
}

/**
 * A blind as typed into its field, which fills the other blind in: the big
 * blind with twice the small blind, the small blind with half the big blind
 * (`docs/design/editor.md`, "Blinds that fill each other in").
 *
 * Only a blind nobody typed is filled in: an empty one, a new hand's own, or
 * one that was filled in before (`Draft.untyped`). A blind the user typed and
 * the blinds of a loaded hand are never changed from here. A filled blind
 * follows the typed one key by key, and is empty while the typed one isn't
 * an amount above zero. Both blinds are set as `setField` sets them, so a
 * filled blind is the same change to the hand as typing that amount.
 */
export function setBlind(draft: Draft, blind: Blind, value: string): Draft {
	// Typing a value again as it was changes nothing.
	if (value === draft[blind]) return draft;
	const other = otherBlind(blind);
	// Typed into, the blind is the user's.
	const untyped = { [other]: draft.untyped?.[other] };
	const typed: Draft = { ...setField(draft, blind, value), untyped };
	if (draft[other].trim() !== "" && !untyped[other]) return typed;
	return {
		...setField(typed, other, blindFrom(typed, other)?.text ?? ""),
		untyped: { [other]: "filled" },
	};
}

/** What the form says about a blind that was filled in (`blindMark`). */
export type BlindMark =
	/** The big blind: twice the small blind. */
	| "twice"
	/** The small blind: half the big blind. */
	| "half"
	/** Half an odd big blind, rounded down to a whole chip or cent. */
	| "rounded"
	/** Half the big blind comes to nothing, so the small blind is empty. */
	| "none";

/**
 * How a blind was filled in from the other one, for the form to say so, or
 * null for a blind that wasn't: one the user typed, a loaded hand's, or a new
 * hand's own that nothing was typed beside. It is worked out from what the
 * two fields hold now, so it never says more than is true of them.
 */
export function blindMark(draft: Draft, blind: Blind): BlindMark | null {
	if (draft.untyped?.[blind] !== "filled") return null;
	const from = blindFrom(draft, blind);
	if (!from || from.text !== draft[blind]) return null;
	if (blind === "bb") return "twice";
	return from.text === "" ? "none" : from.rounded ? "rounded" : "half";
}

export function setTournament(
	draft: Draft,
	field: keyof Draft["tournament"],
	value: string,
): Draft {
	return { ...draft, tournament: { ...draft.tournament, [field]: value } };
}

/** Cash or tournament. The amounts stay what they are in minor units. */
export function setGame(draft: Draft, game: Draft["game"]): Draft {
	if (game === draft.game) return draft;
	const currency =
		game === "cash" && !isMoney(draft.currency) ? "USD" : draft.currency;
	const next = { ...draft, game, currency };
	return rescaled(next, moneyOf(draft), moneyOf(next));
}

// The players and their seats. The form asks for no seat number: it asks for
// the hero's position and works the seats and the button out
// (`docs/design/editor.md`, "Players: the hero's position, not seat numbers").
// A loaded hand keeps the seats and the button it has (`loaded`): its seats
// are renumbered only when the table is made smaller than a seat in use
// (`compacted`), and everything that names a seat then moves with its player
// (`renumbered`). A hand built here stays seated in order, so a player who
// leaves it has the gap closed after them.

const bySeat = (a: { seat: number }, b: { seat: number }) => a.seat - b.seat;

/**
 * The names of the positions for `count` players, clockwise from the button,
 * as the table names them (`positionNames`): heads-up the button is `SB`.
 */
export function positionsFor(count: number): string[] {
	const seats = Array.from({ length: count }, (_, i) => i + 1);
	const names = positionNames({
		seats: seats.map((seat) => ({ seat, name: "", stack: 1 })),
		buttonSeat: 1,
		actions: [],
	} as unknown as HandRecord);
	return seats.map((seat) => names[seat]);
}

/**
 * The positions the form offers for `count` players, in the order they act
 * before the flop: the first to act first, the blinds last.
 */
export function positionChoices(
	count: number,
): { value: string; label: string }[] {
	const names = positionsFor(count);
	if (count === 2)
		return [
			{ value: names[0], label: `${names[0]} (button)` },
			{ value: names[1], label: names[1] },
		];
	return [...names.slice(3), ...names.slice(0, 3)].map((name) => ({
		value: name,
		label: name,
	}));
}

/**
 * The seat the rows start from, which is the one the table draws at the
 * bottom centre: the hero's, or the lowest seat with no hero.
 */
export function anchorSeat(draft: Pick<Draft, "seats" | "heroSeat">): number {
	const seats = draft.seats.map((s) => s.seat);
	return draft.heroSeat !== null && seats.includes(draft.heroSeat)
		? draft.heroSeat
		: Math.min(...seats);
}

/** Seat numbers in the order they sit, starting with `first`. */
const from = (seats: readonly number[], first: number): number[] => {
	const round = clockwise(seats, first);
	return [...round.slice(-1), ...round.slice(0, -1)];
};

/** The players in the order of the form's rows: the hero, then clockwise. */
export function tableOrder(draft: Pick<Draft, "seats" | "heroSeat">) {
	const order = from(
		draft.seats.map((s) => s.seat),
		anchorSeat(draft),
	);
	return order.map(
		(seat) => draft.seats.find((s) => s.seat === seat) as SeatDraft,
	);
}

/** How many players `seat` is from the button, going clockwise: 0 on it. */
function placesFromButton(draft: Draft, seat: number): number {
	const round = clockwise(
		draft.seats.map((s) => s.seat),
		draft.buttonSeat,
	);
	return (round.indexOf(seat) + 1) % round.length;
}

/**
 * The position `seat` has by the button alone, as a name that can be kept
 * when the number of players changes: heads-up the button is `BTN` here.
 */
function heldPosition(draft: Draft, seat: number): string {
	const places = placesFromButton(draft, seat);
	return draft.seats.length === 2 && places === 0
		? "BTN"
		: positionsFor(draft.seats.length)[places];
}

/**
 * The seat the button is on when the first of `order` (the players as they
 * sit) has `position`, or null when that many players have no such position.
 * Heads-up, `BTN` is the button.
 */
function buttonFor(order: readonly number[], position: string): number | null {
	const names = positionsFor(order.length);
	const places =
		order.length === 2 && position === "BTN" ? 0 : names.indexOf(position);
	return places < 0 ? null : order[(order.length - places) % order.length];
}

/**
 * Whether the players are seated in order: in seats 1 to n, with no empty
 * seat between them. Every hand built here is, and stays so.
 */
export const inOrder = (draft: Pick<Draft, "seats">): boolean =>
	[...draft.seats].sort(bySeat).every((s, i) => s.seat === i + 1);

/**
 * Whether the hand was loaded (saved or imported) and not built here. A
 * loaded hand's seats and button are what was played: adding or removing a
 * player moves neither, so the two cancel out and the record is the one that
 * was loaded. A hand built here has no seats of its own to keep: its players
 * are seated in order, and its button follows the hero's position.
 */
export const loaded = (draft: Pick<Draft, "kept">): boolean =>
	draft.kept.own !== undefined;

/** The first number no seat can have: a player who left the table has one. */
export const GHOST = 100;

const nextGhost = (draft: Draft): number =>
	Math.max(GHOST - 1, ...Object.keys(draft.kept.unseated ?? {}).map(Number)) +
	1;

/**
 * The draft with its players under other numbers: `to` gives the new number
 * of each one that changes. Everything that names a seat moves with its
 * player: the seats, the button, the hero, the actions, the showdown, and
 * the players who left. The record's own posts stay in the record's numbers
 * (`Draft.kept.own` says who is who). Notes are by action, and stay.
 */
function renumbered(draft: Draft, to: ReadonlyMap<number, number>): Draft {
	const now = (seat: number) => to.get(seat) ?? seat;
	if ([...to].every(([was, is]) => was === is)) return draft;
	const { unseated, unseatedHero, own } = draft.kept;
	return {
		...draft,
		seats: draft.seats.map((s) => ({ ...s, seat: now(s.seat) })).sort(bySeat),
		buttonSeat: now(draft.buttonSeat),
		heroSeat: draft.heroSeat === null ? null : now(draft.heroSeat),
		actions: draft.actions.map((a) => ({ ...a, seat: now(a.seat) })),
		showdown: draft.showdown.map((e) => ({ ...e, seat: now(e.seat) })),
		kept: {
			...draft.kept,
			...(unseated
				? {
						unseated: Object.fromEntries(
							Object.entries(unseated).map(([seat, player]) => [
								now(Number(seat)),
								{ ...player, seat: now(Number(seat)) },
							]),
						),
					}
				: {}),
			...(unseatedHero === undefined
				? {}
				: { unseatedHero: now(unseatedHero) }),
			...(own
				? {
						own: Object.fromEntries(
							Object.entries(own).map(([seat, was]) => [
								now(Number(seat)),
								was,
							]),
						),
					}
				: {}),
		},
	};
}

/**
 * The draft with the button on a player: a button on an empty seat goes to
 * the player before it, which changes nobody's position.
 */
function buttonOnPlayer(draft: Draft): Draft {
	const seats = draft.seats.map((s) => s.seat);
	if (seats.includes(draft.buttonSeat)) return draft;
	// Going round from the empty seat, the last player is the one before it.
	return {
		...draft,
		buttonSeat: clockwise(seats, draft.buttonSeat).at(-1) as number,
	};
}

/**
 * The players in seats 1 to n, in the order they sit: the one way seats are
 * renumbered. Nobody changes place round the table.
 */
function compacted(draft: Draft): Draft {
	const based = buttonOnPlayer(draft);
	const seats = [...based.seats].sort(bySeat);
	return renumbered(based, new Map(seats.map((s, i) => [s.seat, i + 1])));
}

/** A new player has no name: the record names them (`recordNames`). */
const blankSeat = (draft: Draft, seat: number): SeatDraft => {
	const first = draft.seats[0];
	return {
		seat,
		name: "",
		stack: first?.stack ?? "",
		stackIn: first?.stackIn ?? draft.stackUnit,
		cards: null,
	};
};

/**
 * The empty seat a new player takes: going round from the anchor's right,
 * the seat after the first player who has an empty seat after them. In a
 * hand seated in order that is seat n + 1, so the new player is the last row.
 *
 * A loaded hand keeps its button, so a new player who sits between the
 * button and the big blind posts a blind, and the blinds go to other players
 * than in the hand as played. There the empty seats are tried first by what
 * a new player there keeps, each in the same order: those after the
 * straddle round to the button, where every forced post stays with its
 * player; then those after the big blind round to the button, where the
 * small and big blind do (the straddle passes to the new player); and only
 * then the first rule. The button's own seat counts as after both when it is
 * empty. A straddle on the button, three-handed, leaves no seat after it, and
 * heads-up every new player changes who posts (issue #95, N23).
 */
function emptySeat(draft: Draft): number | null {
	const taken = new Set(draft.seats.map((s) => s.seat));
	const order = tableOrder(draft).map((s) => s.seat);
	const seats = [...order.slice(1).reverse(), order[0]]
		.map((seat) => (seat % draft.tableSize) + 1)
		.filter((seat) => !taken.has(seat));
	if (loaded(draft) && draft.seats.length >= 3) {
		const blinds = blindSeats(draft);
		const after = [blinds.bb];
		if (draft.straddle.trim() !== "" && blinds.straddle !== null)
			after.unshift(blinds.straddle);
		for (const last of after) {
			const free = upToButton(draft, last);
			const seat = seats.find((s) => free.has(s));
			if (seat !== undefined) return seat;
		}
	}
	return seats[0] ?? null;
}

/**
 * The empty seats after `seat` going round to the button, the button's own
 * seat included when it is empty: none when `seat` is the button. A new
 * player there sits after `seat` and before the small blind, so every post
 * from the small blind round to `seat` stays with its player.
 */
function upToButton(draft: Draft, seat: number): Set<number> {
	const taken = new Set(draft.seats.map((s) => s.seat));
	const free = new Set<number>();
	for (
		let next = seat, n = 0;
		next !== draft.buttonSeat && n < draft.tableSize;
		n++
	) {
		next = (next % draft.tableSize) + 1;
		if (!taken.has(next)) free.add(next);
	}
	return free;
}

/**
 * The hero's position in a hand built here, to keep when a player is added
 * or removed: it is the form's field, and the button is worked out from it.
 * Null with no hero, when the field is the button's player, who keeps the
 * button.
 */
const fieldPosition = (draft: Draft): string | null =>
	draft.heroSeat === null ? null : heldPosition(draft, anchorSeat(draft));

/**
 * The draft with a new player in the empty seat `seat`, and nobody else
 * moved. In a loaded hand the button stays on its seat, so the hero's
 * position is whatever the new number of players makes it. In a hand built
 * here the hero keeps their position: the button moves to keep it.
 */
function seated(draft: Draft, seat: number): Draft {
	const seats = [...draft.seats, blankSeat(draft, seat)].sort(bySeat);
	if (loaded(draft)) return { ...draft, seats };
	const position = fieldPosition(draft);
	const order = from(
		seats.map((s) => s.seat),
		anchorSeat(draft),
	);
	return {
		...draft,
		seats,
		buttonSeat:
			(position === null ? null : buttonFor(order, position)) ??
			draft.buttonSeat,
	};
}

/** Adds a player in an empty seat (`emptySeat`), as `seated` does. */
export function addPlayer(draft: Draft): Draft {
	const seat = emptySeat(draft);
	return seat === null ? draft : seated(draft, seat);
}

/**
 * The seat the button is on once the player in `seat` has left.
 *
 * In a loaded hand it stays on the seat it is on. When that is the seat of
 * the player who leaves, the button is on an empty seat (a dead button),
 * which is what the record then means: the blinds are still posted by the
 * two players after it. Only with two players left does it go to a player,
 * the next one after it, because heads-up the button posts the small blind:
 * left on an empty seat it would take the small blind out of the hand.
 *
 * In a hand built here the hero keeps their position while the players left
 * have one of that name, and the button moves to keep it. Otherwise it stays
 * with its player, and passes to the next one when its player is the one who
 * leaves.
 */
function buttonWithout(draft: Draft, seat: number): number {
	const stay = draft.seats.map((s) => s.seat).filter((n) => n !== seat);
	if (loaded(draft))
		return stay.length === 2 && !stay.includes(draft.buttonSeat)
			? clockwise(stay, draft.buttonSeat)[0]
			: draft.buttonSeat;
	const position = seat === draft.heroSeat ? null : fieldPosition(draft);
	const passed =
		draft.buttonSeat === seat ? clockwise(stay, seat)[0] : draft.buttonSeat;
	return (
		(position === null
			? null
			: buttonFor(from(stay, anchorSeat(draft)), position)) ?? passed
	);
}

/**
 * Takes a player from the table. They are kept aside with what they did and
 * said, under a number no seat has, so that `restorePosts` can put the table
 * back as it was. In a loaded hand nobody else moves and the button stays on
 * its seat, so removing a player who was just added gives the hand as it was
 * loaded. A hand built here closes the gap, so that it stays seated in
 * order, and its button follows the hero's position (`buttonWithout`).
 */
export function removePlayer(draft: Draft, seat: number): Draft {
	if (draft.seats.length <= 2 || !draft.seats.some((s) => s.seat === seat))
		return draft;
	const buttonSeat = buttonWithout(draft, seat);
	const ghost = nextGhost(draft);
	const moved = renumbered(draft, new Map([[seat, ghost]]));
	const player = moved.seats.find((s) => s.seat === ghost) as SeatDraft;
	const without: Draft = {
		...moved,
		seats: moved.seats.filter((s) => s.seat !== ghost),
		buttonSeat,
		heroSeat: moved.heroSeat === ghost ? null : moved.heroSeat,
		kept: {
			...moved.kept,
			unseated: { ...moved.kept.unseated, [ghost]: player },
			...(moved.heroSeat === ghost ? { unseatedHero: ghost } : {}),
		},
	};
	return loaded(draft) ? without : compacted(without);
}

/**
 * The number of players ("Seats at the table" before issue #152, and still the
 * record's `tableSize`). More seats come with a player each: in a loaded hand
 * the player sits in the seat that was added, and in a hand built here in
 * the next seat after the players (`addPlayer`), which keeps it seated in
 * order.
 *
 * Fewer seats take players away in the order that undoes that, and never the
 * hero. First, in a loaded hand, the players it didn't have who sit in a seat
 * the table no longer has: one seat more and one seat fewer is then the hand
 * as it was loaded, whatever was typed for the player in between. Then, in
 * every hand, the player in the highest seat while there are more players
 * than seats: the one the last seat added came with, and in a hand built
 * here whose hero is its first player, the last row. Only when a player then
 * still sits in a seat the table no longer has are the players seated in
 * order (`compacted`), which is the one way a loaded hand's seats are
 * renumbered.
 */
export function setTableSize(draft: Draft, tableSize: number): Draft {
	if (tableSize === draft.tableSize) return draft;
	if (tableSize > draft.tableSize) {
		let next: Draft = { ...draft, tableSize };
		for (let seat = draft.tableSize + 1; seat <= tableSize; seat++)
			next = loaded(next) ? seated(next, seat) : addPlayer(next);
		return next;
	}
	/** The seats of everyone but the hero, the highest first. */
	const others = (d: Draft) =>
		d.seats
			.map((s) => s.seat)
			.filter((seat) => seat !== d.heroSeat)
			.sort((a, b) => b - a);
	let next = draft;
	if (loaded(draft))
		for (const seat of others(draft))
			if (seat > tableSize && ownSeat(next, seat) === undefined)
				next = removePlayer(next, seat);
	while (next.seats.length > Math.max(2, tableSize))
		next = removePlayer(next, others(next)[0]);
	if (next.seats.some((s) => s.seat > tableSize)) next = compacted(next);
	if (next.buttonSeat > tableSize) next = buttonOnPlayer(next);
	return { ...next, tableSize };
}

/**
 * A seat's name, or its stack as typed into the field, which is in the unit
 * the form shows stacks in. Typing back what the field showed for a stack
 * held in the other unit gives that stack back as it was. A stack that waits
 * for the big blind (`stackWaits`) takes nothing typed.
 */
export function setSeat(
	draft: Draft,
	seat: number,
	change: Partial<Pick<SeatDraft, "name" | "stack">>,
): Draft {
	const { stack: typed, ...rest } = change;
	const unit = draft.stackUnit;
	return {
		...draft,
		seats: draft.seats.map((s) => {
			if (s.seat !== seat) return s;
			// A stack that waits for the big blind is held, not typed over.
			if (typed === undefined || stackWaits(draft, s)) return { ...s, ...rest };
			const { stackWas, ...held } = s;
			const was: HeldStack | undefined =
				s.stackIn === unit ? stackWas : { stack: s.stack, stackIn: s.stackIn };
			if (was && typed === stackIn(draft, was, unit))
				return { ...held, ...rest, ...was };
			return {
				...held,
				...rest,
				stack: typed,
				stackIn: unit,
				...(was ? { stackWas: was } : {}),
			};
		}),
	};
}

/** A seat's hole cards, or none. A hand that was shown can't lose its cards and stay shown. */
export function setCards(
	draft: Draft,
	seat: number,
	cards: readonly [Card, Card] | null,
): Draft {
	return {
		...draft,
		seats: draft.seats.map((s) => (s.seat === seat ? { ...s, cards } : s)),
		showdown: cards
			? draft.showdown
			: draft.showdown.filter((e) => !(e.seat === seat && e.type === "show")),
	};
}

/** Where the button is, for the line under "Hero's position". */
export type ButtonPlace =
	| { on: "hero" }
	| { on: "player"; seat: number }
	/**
	 * `heroLast`: the hero is the last player before the empty seat, and is
	 * named BTN for it. After the flop the hero then acts last, as a player
	 * on the button does.
	 */
	| { on: "empty"; heroLast: boolean };

/**
 * Where the button is, when the form has a hero. `positions` are the names
 * the hand has now (`Compiled.positions`).
 */
export function buttonPlace(
	draft: Draft,
	positions: Record<number, string>,
): ButtonPlace {
	const hero = anchorSeat(draft);
	const seats = draft.seats.map((s) => s.seat);
	if (draft.buttonSeat === hero) return { on: "hero" };
	if (seats.includes(draft.buttonSeat))
		return { on: "player", seat: draft.buttonSeat };
	return {
		on: "empty",
		heroLast:
			positions[hero] === "BTN" &&
			clockwise(seats, draft.buttonSeat).at(-1) === hero,
	};
}

/** The seat the button is on: what the form asks for when there is no hero. */
export const setButton = (draft: Draft, buttonSeat: number): Draft => ({
	...draft,
	buttonSeat,
});

/**
 * The position of the hero, which is what the form asks for: the button
 * goes to the player that gives the hero that position, and nothing else
 * changes. No seat is renumbered, and nobody's name, stack or cards move.
 *
 * In a hand whose blinds were posted another way, positions are named as it
 * was played, so the button may be there already while the hero's position
 * is another: the blinds are then posted the usual way, which gives it.
 */
export function setPosition(draft: Draft, position: string): Draft {
	const anchor = anchorSeat(draft);
	if (positionsOf(draft)[anchor] === position) return draft;
	const button = buttonFor(
		tableOrder(draft).map((s) => s.seat),
		position,
	);
	if (button === null) return draft;
	if (button !== draft.buttonSeat) return setButton(draft, button);
	return postsState(draft).kind === "kept" ? repost(draft) : draft;
}

/**
 * Who the hero is, or nobody. It changes only that: no seat moves and no name
 * changes. A new hand's players have no name, so the record calls whoever is
 * the hero "Hero" (`recordNames`), and a name a player typed stays theirs
 * (issue #152).
 */
export const setHero = (draft: Draft, heroSeat: number | null): Draft => ({
	...draft,
	heroSeat,
});

/**
 * The unit stacks are shown in, and read in when one is typed. It changes no
 * stack: each stays the amount it was typed as, in the unit it was typed in.
 */
export function setStackUnit(draft: Draft, stackUnit: StackUnit): Draft {
	if (stackUnit === draft.stackUnit) return draft;
	return {
		...draft,
		stackUnit,
		seats: draft.seats.map(({ stackWas: _was, ...seat }) => seat),
	};
}

/**
 * Posts the usual blinds and antes in place of the record's own, for a hand
 * whose own posts no longer fit what was changed.
 */
export const repost = (draft: Draft): Draft => ({
	...draft,
	kept: { ...draft.kept, usualPosts: true },
});

/**
 * Puts the setup back to the one the record's posts were made for: its
 * blinds, ante, straddle and button, and the players it had at the table,
 * each in the seat the record has them in, whatever was renumbered since.
 * The hand then has those posts again, exactly as they were. Stacks, names
 * and everything played stay as they are now. A player added since is not
 * one of them and leaves the table, as `removePlayer` takes one from it.
 */
export function restorePosts(draft: Draft): Draft {
	const made = draft.kept.postsFor;
	if (!made) return draft;
	const text = (n: number) => amountText(n, moneyOf(draft));
	// Everyone under the record's number again; a player it doesn't have
	// under a number no seat has.
	let ghost = nextGhost(draft);
	const to = new Map<number, number>();
	for (const s of draft.seats)
		to.set(s.seat, ownSeat(draft, s.seat) ?? ghost++);
	for (const seat of Object.keys(draft.kept.unseated ?? {}).map(Number)) {
		const was = ownSeat(draft, seat);
		if (was !== undefined) to.set(seat, was);
	}
	const moved = [...to].some(([was, is]) => was !== is);
	const numbered = renumbered(draft, to);
	const everyone = new Map<number, SeatDraft>([
		...Object.entries(numbered.kept.unseated ?? {}).map(
			([seat, player]) => [Number(seat), player] as const,
		),
		...numbered.seats.map((s) => [s.seat, s] as const),
	]);
	const sized =
		!moved &&
		sameSeats(
			numbered.seats.map((s) => s.seat),
			made.seats,
		)
			? numbered
			: { ...numbered, tableSize: made.tableSize };
	const seats = made.seats.map(
		(seat) => everyone.get(seat) ?? blankSeat(sized, seat),
	);
	const unseated = Object.fromEntries(
		[...everyone].filter(([seat]) => !made.seats.includes(seat)),
	);
	const hero = numbered.kept.unseatedHero;
	const { usualPosts: _asked, ...kept } = numbered.kept;
	return {
		...sized,
		seats,
		sb: text(made.sb),
		bb: text(made.bb),
		// The record's own blinds again: nothing fills them in.
		untyped: {},
		anteType: made.anteType,
		ante: made.anteType === "none" ? draft.ante : text(made.ante),
		straddle: made.straddle === undefined ? "" : text(made.straddle),
		buttonSeat: made.buttonSeat,
		heroSeat:
			numbered.heroSeat !== null && made.seats.includes(numbered.heroSeat)
				? numbered.heroSeat
				: hero !== undefined && made.seats.includes(hero)
					? hero
					: null,
		kept: { ...kept, unseated },
	};
}

export const addAction = (draft: Draft, action: PlayAction): Draft =>
	replayed({ ...draft, actions: [...draft.actions, action] });

/**
 * A bet's or raise's amount. Later calls follow it when the hand is compiled.
 * Who is still in at the end doesn't change with an amount, so the showdown
 * stays as it was said.
 */
export function setAmount(draft: Draft, index: number, amount: number): Draft {
	return {
		...draft,
		actions: draft.actions.map((a, i) =>
			i === index && (a.type === "bet" || a.type === "raise")
				? { ...a, amount }
				: a,
		),
	};
}

/** Removes the action at `index` and everything played after it. */
export function removeFrom(draft: Draft, index: number): Draft {
	const street = draft.actions[index]?.street ?? "preflop";
	return replayed({
		...draft,
		actions: draft.actions.slice(0, index),
		board: boardUpTo(draft.board, street),
		notes: Object.fromEntries(
			Object.entries(draft.notes).filter(([k]) => Number(k) < index),
		),
	});
}

/** Removes a street's cards and everything played from that street on. */
export function removeStreet(draft: Draft, street: DealtStreet): Draft {
	const depth = STREETS.indexOf(street);
	const first = draft.actions.findIndex(
		(a) => STREETS.indexOf(a.street) >= depth,
	);
	const before = first === -1 ? draft : removeFrom(draft, first);
	return replayed({
		...before,
		board: boardUpTo(before.board, STREETS[depth - 1]),
	});
}

/** What Undo would take back, or null when nothing is played. */
export function undoTarget(
	draft: Draft,
):
	| { kind: "showdown" }
	| { kind: "street"; street: DealtStreet }
	| { kind: "action"; index: number }
	| null {
	// What an unseated player said waits aside and is not there to undo.
	if (draft.showdown.some((e) => draft.seats.some((s) => s.seat === e.seat)))
		return { kind: "showdown" };
	const street = deepest(draft.board);
	if (street !== "preflop" && !draft.actions.some((a) => a.street === street))
		return { kind: "street", street };
	return draft.actions.length
		? { kind: "action", index: draft.actions.length - 1 }
		: null;
}

/** Takes back the last thing played: the showdown, a street's cards, or an action. */
export function undo(draft: Draft): Draft {
	const target = undoTarget(draft);
	if (!target) return draft;
	if (target.kind === "showdown") return replayed(draft);
	if (target.kind === "action") return removeFrom(draft, target.index);
	return removeStreet(draft, target.street);
}

/** Deals a street, or changes its cards. */
export function setStreet(
	draft: Draft,
	street: DealtStreet,
	cards: readonly Card[],
): Draft {
	const board: Board =
		street === "flop"
			? { ...draft.board, flop: cards as unknown as Board["flop"] }
			: { ...draft.board, [street]: cards[0] };
	return {
		...draft,
		board,
		kept: { ...draft.kept, secondBoard: undefined },
	};
}

/** Says that a player still in shows or mucks. Showing needs the seat's cards. */
export function setShowdown(
	draft: Draft,
	seat: number,
	type: ShowdownEntry["type"],
): Draft {
	const entry: ShowdownEntry = { seat, type };
	const has = draft.showdown.some((e) => e.seat === seat);
	return {
		...draft,
		showdown: has
			? draft.showdown.map((e) => (e.seat === seat ? entry : e))
			: [...draft.showdown, entry],
	};
}

/** Which of the note's limits stopped a change: characters, or code units. */
export type NoteLimit = "length" | "units";

/** What a change to a note keeps (`fitNote`, `fitInsert`). */
export interface FittedNote {
	/** The note after the change. */
	note: string;
	/** Of what was put in, what went in. */
	kept: string;
	/** Where the caret goes, in code units. */
	caret: number;
	/** The limit that cut what was put in, for a note that was within both. */
	cut: NoteLimit | null;
}

const lowSurrogate = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * What putting `data` in place of the note's code units `start` to `end` (a
 * key, a paste, a drop, with the selection it replaces) keeps. The editor's
 * own notes are within `NOTE_LENGTH` and `NOTE_UNITS` (`noteFits`), and an
 * input that would take one past them keeps all the text the note had, code
 * unit for code unit: only what was put in is cut, at a whole character of
 * it as a reader sees it, to the longest start of it with which the note
 * still fits, joined to its neighbours as it will be. So a key at the limit
 * is refused, a paste keeps what fits of its start wherever the caret is, and
 * a character the note had is never taken with a part of the input it would
 * join (a lone regional indicator, a combining mark or a skin tone at the
 * code-unit cap). When none of it fits, nothing changes, not even the
 * selection it was to replace. A note past the limits, which only another
 * program can have written, is never cut: an input is taken only when it
 * makes the note shorter or brings it within the limits.
 */
export function fitInsert(
	old: string,
	start: number,
	end: number,
	data: string,
): FittedNote {
	const from = Math.min(Math.max(Math.min(start, end), 0), old.length);
	const to = Math.min(Math.max(start, end, from), old.length);
	return fitPut(old, old.slice(0, from), data, old.slice(to));
}

function fitPut(
	old: string,
	head: string,
	put: string,
	tail: string,
): FittedNote {
	const whole = head + put + tail;
	const refused: FittedNote = {
		note: old,
		kept: "",
		caret: head.length,
		cut: null,
	};
	if (!noteFits(old)) {
		return noteFits(whole) || whole.length < old.length
			? { note: whole, kept: put, caret: head.length + put.length, cut: null }
			: refused;
	}
	if (noteFits(whole))
		return {
			note: whole,
			kept: put,
			caret: head.length + put.length,
			cut: null,
		};
	const chars = graphemes(put);
	// As many whole characters as the counts allow, then fewer while the note,
	// joined where they meet, still doesn't fit.
	let count = noteLength(head + tail);
	let units = head.length + tail.length;
	let kept = 0;
	for (const char of chars) {
		if (count + 1 > NOTE_LENGTH || units + char.length > NOTE_UNITS) break;
		count++;
		units += char.length;
		kept++;
	}
	const note = (n: number) => head + chars.slice(0, n).join("") + tail;
	while (kept > 0 && !noteFits(note(kept))) kept--;
	// And more while it does: what joins the note's own character (a mark, a
	// skin tone, a second half of a flag at the start of the input) adds no
	// character, so the count above stopped one early (review of #88, N11).
	while (kept < chars.length && noteFits(note(kept + 1))) kept++;
	// The limit the next character would pass.
	const next = note(kept + 1);
	const cut: NoteLimit | null =
		put === "" ? null : noteLength(next) > NOTE_LENGTH ? "length" : "units";
	// Nothing fits: the input is refused whole.
	if (kept === 0 || !noteFits(note(kept))) return { ...refused, cut };
	const went = chars.slice(0, kept).join("");
	return {
		note: note(kept),
		kept: went,
		caret: head.length + went.length,
		cut,
	};
}

/**
 * The same, for a change already made: the note's text `old` became `text`,
 * and what was put in ends at `end` in it, in code units (the caret after the
 * input, `selectionEnd`). The note's own text is what the two share, by code
 * units, at the start and after `end`; what is between them in `text` was
 * put in. Without `end`, the change is taken to be where the two texts first
 * differ, which can't tell where a paste of text the note already repeats
 * went. It is the editor's way for an input it can't keep from going in,
 * such as an input method's composition.
 */
export function fitNote(old: string, text: string, end?: number): FittedNote {
	// What follows the caret wasn't put in, so it is shared when it can be.
	const after =
		end === undefined
			? Number.POSITIVE_INFINITY
			: text.length - Math.min(Math.max(end, 0), text.length);
	const most = Math.min(old.length, text.length);
	const shareHead = (limit: number) => {
		let h = 0;
		while (h < limit && old[h] === text[h]) h++;
		// Never between the two halves of a surrogate pair.
		if (h > 0 && h < text.length && lowSurrogate(text.charCodeAt(h))) h--;
		return h;
	};
	const shareTail = (limit: number) => {
		let t = 0;
		while (t < limit && old[old.length - 1 - t] === text[text.length - 1 - t])
			t++;
		if (
			t > 0 &&
			t < text.length &&
			lowSurrogate(text.charCodeAt(text.length - t))
		)
			t--;
		return t;
	};
	let head: number;
	let tail: number;
	if (end === undefined) {
		head = shareHead(most);
		tail = shareTail(most - head);
	} else {
		tail = shareTail(Math.min(most, after));
		head = shareHead(most - tail);
	}
	return fitPut(
		old,
		old.slice(0, head),
		text.slice(head, text.length - tail),
		old.slice(old.length - tail),
	);
}

/** How long a note is in each of its two limits. */
export interface NoteSize {
	/** Characters as a reader sees them (`noteLength`). */
	chars: number;
	/** UTF-16 code units. */
	units: number;
}

/** The size of `text` in both limits. */
export function noteSize(text: string): NoteSize {
	return { chars: noteLength(text), units: text.length };
}

/** The larger of two sizes in each count: the most a note has been. */
export function largest(a: NoteSize, b: NoteSize): NoteSize {
	return {
		chars: Math.max(a.chars, b.chars),
		units: Math.max(a.units, b.units),
	};
}

/**
 * Whether a step back through the field's own history (an undo) may put
 * `text` in a note that has been at most `most` in this editor: when it is
 * within both limits, or no longer than `most` in characters and in code
 * units. So in a note longer than the limits, which only another program
 * writes, a deletion can be undone (review of #88, N15), also after a
 * change that gave the note more characters and fewer code units (review
 * of #100, N8), and no undo gives a note longer than it has been.
 */
export function historyFits(text: string, most: NoteSize): boolean {
	return (
		noteFits(text) ||
		(text.length <= most.units && noteLength(text) <= most.chars)
	);
}

/**
 * An action's note, as `fitNote` keeps it. With `most`, the most the note
 * has been in this editor (`historyFits`), the text is an undo, and is
 * taken whole when `historyFits` says it may be. A redo is taken as any
 * input is (review of #100, N11).
 */
export function setNote(
	draft: Draft,
	index: number,
	text: string,
	end?: number,
	most?: NoteSize,
): Draft {
	const { [index]: old = "", ...rest } = draft.notes;
	const { note } =
		most !== undefined && historyFits(text, most)
			? { note: text }
			: fitNote(old, text, end);
	if (note === old) return draft;
	return { ...draft, notes: note ? { ...rest, [index]: note } : rest };
}

/** Every card the draft has somewhere: hole cards and the board. */
export function cardsInUse(draft: Draft): Card[] {
	const { flop, turn, river } = draft.board;
	return [
		...draft.seats.flatMap((s) => s.cards ?? []),
		...(flop ?? []),
		...(turn ? [turn] : []),
		...(river ? [river] : []),
	];
}

// Bet sizes.

/**
 * The total a bet or raise of `percent` of the pot is made to, measured as
 * the engine's `stats` measures a bet: what is put in above a call, over the
 * pot once the call is in. A pot-sized raise is 100.
 */
export function potSized(state: State, percent: number): number {
	return state.currentBet + Math.round((percent * potAfterCall(state)) / 100);
}

/** The pot once the player to act has called. */
function potAfterCall(state: State): number {
	const actor = state.players.find((p) => p.seat === state.toAct);
	const toCall = Math.max(0, state.currentBet - (actor?.bet ?? 0));
	return potTotal(state.pots) + toCall;
}

/**
 * Reads a percent of the pot as typed: the total the bet or raise is made
 * to, rounded to a whole minor unit here, where it is typed.
 */
export function readPercent(text: string, state: State): Read | null {
	const d = digits(text);
	const read = d && scaled(d, potAfterCall(state), 100n);
	return read ? { ...read, amount: state.currentBet + read.amount } : null;
}

/** The percent of the pot a bet or raise to `total` is; the inverse of `potSized`. */
export function percentOfPot(state: State, total: number): number | null {
	const pot = potAfterCall(state);
	return pot > 0 ? ((total - state.currentBet) / pot) * 100 : null;
}

export const clamp = (n: number, min: number, max: number) =>
	Math.min(max, Math.max(min, n));
