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
	positionNames,
	type Timeline,
} from "@hand-replayer/table";

/**
 * The editor's model: a draft the form edits, and `compile`, which turns it
 * into a hand record and asks the engine about it. Nothing here decides a
 * poker rule. Which actions are legal and for how much comes from
 * `legalActions`, whether a hand can happen from `validate`, and who wins
 * from the table's timeline. The one thing the editor writes itself is the
 * forced posts of a hand built from nothing (`standardPosts`), and the engine
 * checks those like any others.
 */

export type PostAction = Extract<Action, { type: "post" }>;
export type PlayAction = Exclude<Action, { type: "post" }>;
export type ShowdownEntry = NonNullable<HandRecord["showdown"]>[number];
export type DealtStreet = Exclude<Street, "preflop">;

export const STREETS: readonly Street[] = ["preflop", "flop", "turn", "river"];
/** The longest note on an action. */
export const NOTE_LENGTH = 280;

export interface SeatDraft {
	seat: number;
	name: string;
	/** As typed, in `stackUnit`. */
	stack: string;
	cards: readonly [Card, Card] | null;
}

/**
 * A hand as the form holds it. Amounts of the setup are the text in their
 * fields, so a half-typed number is a state the draft can be in. Actions are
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
	tournament: {
		id: string;
		name: string;
		buyIn: string;
		level: string;
		playersLeft: string;
		payouts: string;
	};
	stackUnit: "chips" | "bb";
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
		 * The forced posts as the record had them, kept until the setup changes
		 * in a way that posts them again.
		 */
		posts: readonly PostAction[] | null;
		secondBoard?: Board;
		deductions?: HandRecord["deductions"];
		tableName?: string;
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
	/** How many of the draft's actions are in `shown`. */
	applied: number;
	next: Next;
	/** Each seat's position name, also while the setup has a problem. */
	positions: Record<number, string>;
}

// Amounts as text. A currency's amounts are minor units typed with up to two
// decimals; chips are whole numbers.

export const isMoney = (currency: string) => currency.toLowerCase() !== "chips";

/** Reads an amount as typed, in minor units, or null when it isn't one. */
export function parseAmount(text: string, money: boolean): number | null {
	const t = text.trim().replaceAll(",", "");
	const m = (money ? /^(\d*)(?:\.(\d{0,2}))?$/ : /^(\d+)$/).exec(t);
	if (!m || !/\d/.test(t)) return null;
	const n = money
		? Number(m[1] || 0) * 100 + Number((m[2] ?? "").padEnd(2, "0"))
		: Number(m[1]);
	return Number.isSafeInteger(n) ? n : null;
}

/** An amount in minor units as the text of a field: `1250`, `0.50`, `3`. */
export function amountText(n: number, money: boolean): string {
	if (!money) return String(n);
	const cents = n % 100;
	return `${Math.floor(n / 100)}${cents ? `.${String(cents).padStart(2, "0")}` : ""}`;
}

/** Reads a number of big blinds as typed, in minor units, or null. */
export function parseBb(text: string, bb: number): number | null {
	const t = text.trim().replaceAll(",", "");
	if (!/^\d*\.?\d*$/.test(t) || !/\d/.test(t)) return null;
	const n = Math.round(Number(t) * bb);
	return Number.isSafeInteger(n) ? n : null;
}

/** An amount as a number of big blinds, to two decimals: `100`, `12.5`. */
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

/**
 * The forced posts of a hand built in the editor: every ante, the small and
 * big blind on the two seats after the button (the button and the other seat
 * heads-up), a big blind ante after the blind, and a straddle from the seat
 * after the big blind. A short stack posts what it has. The engine checks
 * them: a hand they don't fit shows the engine's reason in the setup.
 */
export function standardPosts(
	r: Pick<
		HandRecord,
		"seats" | "buttonSeat" | "sb" | "bb" | "ante" | "anteType" | "straddle"
	>,
): PostAction[] {
	const left = new Map(r.seats.map((s) => [s.seat, s.stack]));
	const posts: PostAction[] = [];
	const post = (seat: number, kind: PostAction["kind"], owed: number) => {
		const amount = Math.min(owed, left.get(seat) ?? 0);
		if (amount <= 0) return;
		left.set(seat, (left.get(seat) ?? 0) - amount);
		posts.push({ seat, street: "preflop", type: "post", kind, amount });
	};
	const order = clockwise([...left.keys()], r.buttonSeat);
	const headsUp = order.length === 2;
	const sbSeat = headsUp ? r.buttonSeat : order[0];
	const bbSeat = headsUp ? order[0] : order[1];
	if (r.anteType === "each")
		for (const seat of [...left.keys()].sort((a, b) => a - b))
			post(seat, "ante", r.ante);
	post(sbSeat, "sb", r.sb);
	post(bbSeat, "bb", r.bb);
	if (r.anteType === "bb") post(bbSeat, "ante", r.ante);
	if (r.straddle !== undefined && !headsUp)
		post(clockwise(order, bbSeat)[0], "straddle", r.straddle);
	return posts;
}

const sameAction = (a: Action, b: Action) =>
	JSON.stringify(a) === JSON.stringify(b);

/** Whether the posts a record has are the standard ones, in any order. */
export function postsAreStandard(
	posts: readonly PostAction[],
	record: HandRecord,
): boolean {
	const standard = standardPosts(record);
	return (
		posts.length === standard.length &&
		standard.every((s) => posts.some((p) => sameAction(p, s)))
	);
}

/** A new hand: a six-handed cash game that is valid as it stands. */
export function newDraft(): Draft {
	return {
		game: "cash",
		tableSize: 6,
		currency: "USD",
		sb: "0.50",
		bb: "1",
		anteType: "none",
		ante: "",
		straddle: "",
		rake: "",
		tournament: {
			id: "",
			name: "",
			buyIn: "",
			level: "1",
			playersLeft: "",
			payouts: "",
		},
		stackUnit: "bb",
		seats: [1, 2, 3, 4, 5, 6].map((seat) => ({
			seat,
			name: `Player ${seat}`,
			stack: "100",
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
				cards: s.cards ?? shown(s.seat) ?? null,
			})),
		buttonSeat: record.buttonSeat,
		heroSeat: record.heroSeat ?? null,
		actions: record.actions.slice(posts.length) as PlayAction[],
		board: record.board,
		showdown: record.showdown ?? [],
		// A note on a forced post, which only another program can have made,
		// gets an index below zero and stays while the posts do.
		notes: Object.fromEntries(
			Object.entries(record.notes ?? {}).map(
				([k, v]) => [Number(k) - posts.length, v] as const,
			),
		),
		kept: {
			posts,
			secondBoard: record.secondBoard,
			deductions: record.deductions,
			tableName: record.tableName,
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
	const money = draft.game === "cash" && isMoney(draft.currency);
	const currency = draft.game === "cash" ? draft.currency : "chips";
	const amount = (text: string) => parseAmount(text, money);
	const seatNumbers = draft.seats.map((s) => s.seat);
	const minimal = {
		seats: draft.seats.map((s) => ({ seat: s.seat, name: s.name, stack: 1 })),
		buttonSeat: draft.buttonSeat,
		actions: draft.kept.posts ?? [],
	} as unknown as HandRecord;
	const failed = (): Compiled => ({
		base: null,
		record: null,
		shown: null,
		timeline: null,
		problems,
		postCount: 0,
		applied: 0,
		next: { kind: "setup" },
		positions: positionNames(minimal),
	});

	// The setup's fields, as numbers.
	const sb = amount(draft.sb);
	const bb = amount(draft.bb);
	if (!sb) setup("sb", "Enter the small blind.");
	if (!bb) setup("bb", "Enter the big blind.");
	let ante = 0;
	if (draft.anteType !== "none") {
		ante = amount(draft.ante) ?? 0;
		if (!ante) setup("ante", "Enter the ante, or choose no ante.");
	}
	let straddle: number | undefined;
	if (draft.straddle.trim()) {
		straddle = amount(draft.straddle) ?? undefined;
		if (!straddle) setup("straddle", "Enter the straddle, or leave it empty.");
		else if (draft.seats.length === 2)
			setup("straddle", "There is no straddle heads-up.");
	}
	let rake = 0;
	if (draft.game === "cash" && draft.rake.trim()) {
		const n = amount(draft.rake);
		if (n === null) setup("rake", "Enter the rake, or leave it empty.");
		else rake = n;
	}
	const names = new Set<string>();
	const seats = draft.seats.map((s) => {
		// The name goes into the record as it is: a loaded hand's names are
		// part of its fingerprint. The form trims a name when its field is left.
		const { name } = s;
		if (!name.trim()) setup(`seat-${s.seat}-name`, "Enter a name.");
		else if (names.has(name))
			setup(`seat-${s.seat}-name`, "Two players can't have the same name.");
		names.add(name);
		const stack =
			draft.stackUnit === "bb"
				? bb
					? parseBb(s.stack, bb)
					: /\d/.test(s.stack)
						? 1
						: null
				: amount(s.stack);
		if (!stack) setup(`seat-${s.seat}-stack`, "Enter a stack.");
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
		...(draft.kept.source ? { source: draft.kept.source } : {}),
	};
	const posts = draft.kept.posts ?? standardPosts(setupRecord);
	const postCount = posts.length;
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
	const notes = Object.entries(draft.notes).filter(
		([k, v]) => v && Number(k) < draft.actions.length,
	);
	const showdown = draft.showdown.map((e) => {
		const cards = draft.seats.find((s) => s.seat === e.seat)?.cards;
		return e.type === "show" && cards ? { ...e, cards } : e;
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

	// A hand that is over has to pay its pots: the rake fits in the pot, and
	// the record says who showed and who mucked.
	if (!blocked && (next.kind === "over" || next.kind === "showdown")) {
		const pot = potTotal(final.pots);
		if (rake > pot)
			setup(
				"rake",
				`The rake can't be more than the pot, which is ${formatAmount(pot, base)}.`,
			);
		else if (timeline.outcome.kind !== "awarded")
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

// Changes to a draft. Each returns a new draft.

/** Setup fields that decide the forced posts: changing one posts them again. */
type PostField = "sb" | "bb" | "ante" | "anteType" | "straddle";
const reposted = (draft: Draft): Draft =>
	draft.kept.posts
		? {
				...draft,
				notes: Object.fromEntries(
					Object.entries(draft.notes).filter(([k]) => Number(k) >= 0),
				),
				kept: { ...draft.kept, posts: null },
			}
		: draft;
/** A change to what was played: the showdown and a second board go with it. */
const replayed = (draft: Draft): Draft => ({
	...draft,
	showdown: [],
	kept: { ...draft.kept, secondBoard: undefined },
});

export function setField(
	draft: Draft,
	field: PostField | "rake" | "currency",
	value: string,
): Draft {
	const next = { ...draft, [field]: value } as Draft;
	if (field === "rake")
		// The parts of the rake no longer add up to it.
		return { ...next, kept: { ...next.kept, deductions: undefined } };
	return field === "currency" ? next : reposted(next);
}

export function setTournament(
	draft: Draft,
	field: keyof Draft["tournament"],
	value: string,
): Draft {
	return { ...draft, tournament: { ...draft.tournament, [field]: value } };
}

/**
 * Cash or tournament. The amounts stay what they are in minor units, so the
 * hand as played stays valid: $0.50/$1.00 becomes 50/100 in chips.
 */
export function setGame(draft: Draft, game: Draft["game"]): Draft {
	if (game === draft.game) return draft;
	const before = draft.game === "cash" && isMoney(draft.currency);
	const currency =
		game === "cash" && !isMoney(draft.currency) ? "USD" : draft.currency;
	const after = game === "cash" && isMoney(currency);
	const again = (text: string) => {
		const n = parseAmount(text, before);
		return n === null ? text : amountText(n, after);
	};
	return {
		...draft,
		game,
		currency,
		sb: again(draft.sb),
		bb: again(draft.bb),
		ante: again(draft.ante),
		straddle: again(draft.straddle),
		rake: again(draft.rake),
		seats:
			draft.stackUnit === "bb"
				? draft.seats
				: draft.seats.map((s) => ({ ...s, stack: again(s.stack) })),
	};
}

const blankSeat = (draft: Draft, seat: number): SeatDraft => {
	const taken = new Set(draft.seats.map((s) => s.name));
	let name = `Player ${seat}`;
	for (let n = 2; taken.has(name); n++) name = `Player ${seat} (${n})`;
	return { seat, name, stack: draft.seats[0]?.stack ?? "", cards: null };
};

function withSeats(draft: Draft, seats: SeatDraft[]): Draft {
	const sorted = [...seats].sort((a, b) => a.seat - b.seat);
	const has = (seat: number | null) => sorted.some((s) => s.seat === seat);
	return reposted({
		...draft,
		seats: sorted,
		buttonSeat: has(draft.buttonSeat) ? draft.buttonSeat : sorted[0].seat,
		heroSeat: has(draft.heroSeat) ? draft.heroSeat : null,
		showdown: draft.showdown.filter((e) => has(e.seat)),
	});
}

/** Seats at the table. New seats come with a player; seats past the size go. */
export function setTableSize(draft: Draft, tableSize: number): Draft {
	let seats = draft.seats.filter((s) => s.seat <= tableSize);
	const next = { ...draft, tableSize };
	for (let seat = draft.tableSize + 1; seat <= tableSize; seat++)
		seats.push(blankSeat({ ...next, seats }, seat));
	// A table always has two players.
	for (let seat = 1; seats.length < 2; seat++)
		if (!seats.some((s) => s.seat === seat))
			seats = [...seats, blankSeat({ ...next, seats }, seat)];
	return withSeats(next, seats);
}

export function addSeat(draft: Draft, seat: number): Draft {
	if (draft.seats.some((s) => s.seat === seat)) return draft;
	return withSeats(draft, [...draft.seats, blankSeat(draft, seat)]);
}

export function removeSeat(draft: Draft, seat: number): Draft {
	if (draft.seats.length <= 2) return draft;
	return withSeats(
		draft,
		draft.seats.filter((s) => s.seat !== seat),
	);
}

export function setSeat(
	draft: Draft,
	seat: number,
	change: Partial<Pick<SeatDraft, "name" | "stack">>,
): Draft {
	const next = {
		...draft,
		seats: draft.seats.map((s) => (s.seat === seat ? { ...s, ...change } : s)),
	};
	return change.stack === undefined ? next : reposted(next);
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

export const setButton = (draft: Draft, buttonSeat: number): Draft =>
	reposted({ ...draft, buttonSeat });

export const setHero = (draft: Draft, heroSeat: number | null): Draft => ({
	...draft,
	heroSeat,
});

/** Stacks typed in chips or in big blinds; what is typed is converted. */
export function setStackUnit(
	draft: Draft,
	stackUnit: Draft["stackUnit"],
): Draft {
	if (stackUnit === draft.stackUnit) return draft;
	const money = draft.game === "cash" && isMoney(draft.currency);
	const bb = parseAmount(draft.bb, money);
	return {
		...draft,
		stackUnit,
		seats: draft.seats.map((s) => {
			if (!bb) return s;
			const chips =
				draft.stackUnit === "bb"
					? parseBb(s.stack, bb)
					: parseAmount(s.stack, money);
			if (chips === null) return s;
			return {
				...s,
				stack:
					stackUnit === "bb" ? bbText(chips, bb) : amountText(chips, money),
			};
		}),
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
	if (draft.showdown.length) return { kind: "showdown" };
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

export function setNote(draft: Draft, index: number, text: string): Draft {
	const { [index]: _old, ...rest } = draft.notes;
	const note = text.slice(0, NOTE_LENGTH);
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
	const actor = state.players.find((p) => p.seat === state.toAct);
	const toCall = Math.max(0, state.currentBet - (actor?.bet ?? 0));
	return Math.round(
		state.currentBet + (percent / 100) * (potTotal(state.pots) + toCall),
	);
}

/** The percent of the pot a bet or raise to `total` is; the inverse of `potSized`. */
export function percentOfPot(state: State, total: number): number | null {
	const actor = state.players.find((p) => p.seat === state.toAct);
	const toCall = Math.max(0, state.currentBet - (actor?.bet ?? 0));
	const pot = potTotal(state.pots) + toCall;
	return pot > 0 ? ((total - state.currentBet) / pot) * 100 : null;
}

export const clamp = (n: number, min: number, max: number) =>
	Math.min(max, Math.max(min, n));
