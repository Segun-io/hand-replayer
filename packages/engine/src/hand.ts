import { parseAmount as parseGGAmount } from "./ggpoker/format";

export type Street = "preflop" | "flop" | "turn" | "river";
export type Card =
	`${"2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "T" | "J" | "Q" | "K" | "A"}${"c" | "d" | "h" | "s"}`;
export interface Seat {
	seat: number;
	name: string;
	stack: number;
	cards?: readonly [Card, Card] | null;
}
export type Action =
	| {
			seat: number;
			street: Street;
			type: "post";
			kind: "ante" | "sb" | "bb" | "straddle" | "dead" | "extraBb";
			amount: number;
	  }
	| {
			seat: number;
			street: Street;
			type: "bet" | "raise" | "call";
			amount: number;
	  }
	| { seat: number; street: Street; type: "fold" | "check" };
export interface Board {
	flop?: readonly [Card, Card, Card];
	turn?: Card;
	river?: Card;
}
/** What a history says was taken from the pot, which adds up to the rake. */
export interface Deduction {
	kind: "rake" | "jackpot" | "bingo" | "fortune" | "tax";
	amount: number;
}
export interface HandRecord {
	version: 2;
	schemaVersion: 2;
	game: "NLHE";
	tableSize: number;
	sb: number;
	bb: number;
	ante: number;
	anteType: "none" | "each" | "bb";
	straddle?: number;
	currency: string;
	seats: readonly Seat[];
	buttonSeat: number;
	heroSeat?: number;
	actions: readonly Action[];
	board: Board;
	secondBoard?: Board;
	showdown?: readonly {
		seat: number;
		type: "show" | "muck";
		cards?: readonly [Card, Card];
	}[];
	rake: number;
	/**
	 * The parts of the rake as the history listed them, such as GGPoker's
	 * "Rake 6 | Jackpot 5 | Bingo 0 | Fortune 0 | Tax 0". An exporter writes them
	 * while they add up to `rake`.
	 */
	deductions?: readonly Deduction[];
	/** The table's name, as in "Table 'Replayer II' 6-max". */
	tableName?: string;
	tournament?: {
		id: string;
		name: string;
		buyIn: number;
		level: number;
		playersLeft: number;
		payouts: readonly number[];
	};
	/**
	 * The session the hand was played in, as the user groups hands. It isn't
	 * how the hand was played: `contentKey`, so the fingerprint, and the
	 * exporters leave it out, and setting or changing it doesn't make an
	 * imported hand count as edited. No importer writes one (#165, #167).
	 */
	session?: {
		/** Made by the client: 16 characters of [0-9A-Za-z], random, never changed once made. */
		id: string;
		/** Shown to the user; one line, at most 100 characters, may be empty. */
		name: string;
	};
	source?: {
		site: string;
		originalHandId: string;
		playedAt: string;
		/**
		 * The header's time as written, as in "2026/11/27 14:05:12 ET". An
		 * exporter writes it again while it still reads as `playedAt`.
		 */
		headerTime?: string;
		/**
		 * `fingerprint(record)` when the hand was imported. A record whose
		 * fingerprint has changed since has been edited, so it is no longer the
		 * hand `originalHandId` names. A migration that changes anything the
		 * fingerprint covers must store it again, as `migrate()` does for
		 * version 1. It does not find duplicate hands (see `contentKey`).
		 */
		fingerprint?: string;
		/** The original text, so the hand can be parsed again. */
		rawText?: string;
	};
	notes?: Readonly<Record<number, string>>;
}
export interface HandError {
	path: string;
	reason: string;
}
/**
 * The hand as played, as text: what `fingerprint` and the exporters' synthetic
 * ids are taken from.
 *
 * Two records are the same hand as played when each exporter writes the same
 * text for both, apart from the hand id and the header's time. So the key
 * covers every field an exporter writes outside `source`: the game, table size
 * and name, blinds, ante, straddle, currency, button, hero, seats (number,
 * name, stack, cards), actions in order, boards, showdown in order, rake and
 * its parts, and the tournament's id, name, buy-in and level. It is built from
 * those fields by name, so a key the schema doesn't know is left out, as are
 * the versions, `notes`, `session` and the tournament's `playersLeft` and
 * `payouts`.
 *
 * `source` is left out although the exporters read it. Its `playedAt` and
 * `headerTime` are the header's time: a hand whose time is corrected is still
 * the same hand, and keeps its id. Its `site`, `originalHandId` and
 * `fingerprint` say where the hand came from, not how it was played. They
 * decide whether the original id and table name are written again, by
 * comparing the stored fingerprint with this one, so this can't depend on
 * them.
 *
 * What the exporters write alike is written one way:
 * - seats in seat order, `cards` that is `null` as absent, an empty `showdown`
 *   as absent, `undefined` values as absent, and keys sorted at every depth;
 * - a seat's cards only where an exporter writes them: the hero's, a seat's
 *   that shows, and a seat's that mucks at a showdown. A shown seat's cards are on
 *   the seat and on each of its showdown entries, wherever the record holds
 *   them, as the importers store them; a folded seat that shows has the
 *   entry's order on both. A mucked entry's cards are left out;
 * - `heroSeat` only while that seat has cards;
 * - `anteType` as `none` while `ante` is 0;
 * - `currency` as `chips` in a tournament;
 * - `deductions` only while they add up to `rake` and differ from the parts
 *   written for none ("Rake r | Jackpot 0 | Bingo 0 | Fortune 0 | Tax 0");
 * - a tournament's level as at least 1, and its buy-in only while its name
 *   is not written in its place (`NAME_FOR_BUY_IN`, the exporters' rules
 *   frozen);
 * - a post's kind and amount, a bet's, raise's or call's amount, and neither
 *   on a fold or check; a big blind after the first as `extraBb`.
 *
 * One known exception: the table name is covered as it is, though a name from
 * the other site is written as that site names a table, so two names can
 * write the same lines: "1" and no name do for a tournament hand from
 * GGPoker, and not for one from PokerStars. Which names write the same lines
 * depends on `source.site`, which the key leaves out.
 *
 * The fingerprint says whether a record has changed since it was imported. It
 * does not find the same hand twice: two records with the same hand id can
 * have different fingerprints, because an export rewrites what it can't
 * write as it was (34 of 585 real PokerStars hands change fingerprint over an
 * export and import, through the tournament name), so it must not be used to
 * find duplicate hands.
 *
 * Its rules are frozen: every rule it applies is written here, and none is
 * shared with the exporters, so a change to an exporter changes no stored
 * fingerprint. Changing any of them, or what the key covers, changes
 * fingerprints, which `fingerprint.pins.json` pins. That needs a migration,
 * and it can't simply store each record's fingerprint again, because an
 * edited record must stay edited: it must first compare the stored
 * fingerprint with the old key's, so the old key has to be kept for it.
 */
export function contentKey(record: HandRecord): string {
	const entries = record.showdown ?? [];
	const folded = new Set(
		record.actions.filter((a) => a.type === "fold").map((a) => a.seat),
	);
	const showdown = record.seats.filter((s) => !folded.has(s.seat)).length > 1;
	const heroSeat = record.seats.find(
		(s) => s.seat === record.heroSeat && s.cards,
	)?.seat;
	// The first showdown entry and the first seat with each seat number, as
	// `find` would return them, looked up in constant time so that a record
	// with many entries costs time linear in its size.
	const entryFor = firstBySeat(entries);
	const seatFor = firstBySeat(record.seats);
	// As the exporters read them: a showdown entry's cards, or else the seat's.
	const shown = (seat: number) =>
		entryFor(seat)?.cards ?? seatFor(seat)?.cards ?? undefined;
	const seatCards = (s: Seat) => {
		const entry = entryFor(s.seat);
		if (s.seat === heroSeat) return s.cards;
		if (entry?.type === "show")
			return folded.has(s.seat) ? shown(s.seat) : (s.cards ?? entry.cards);
		if (entry?.type === "muck" && showdown && !folded.has(s.seat))
			return s.cards;
		return undefined;
	};
	const board = (b: Board | undefined) =>
		b && { flop: b.flop, turn: b.turn, river: b.river };
	// Only the first big blind is the positional one, as `replay` reads them.
	const bbPost = record.actions.find(
		(a) => a.type === "post" && a.kind === "bb",
	);
	const action = (a: Action) => {
		const { seat, street, type } = a;
		switch (a.type) {
			case "post":
				return {
					seat,
					street,
					type,
					kind: a.kind === "bb" && a !== bbPost ? "extraBb" : a.kind,
					amount: a.amount,
				};
			case "fold":
			case "check":
				return { seat, street, type };
			default:
				return { seat, street, type, amount: a.amount };
		}
	};
	const listed = record.deductions;
	const unlisted = ["rake", "jackpot", "bingo", "fortune", "tax"];
	const deductions =
		listed &&
		listed.reduce((sum, d) => sum + d.amount, 0) === record.rake &&
		!(
			listed.length === unlisted.length &&
			listed.every(
				(d, i) => d.kind === unlisted[i] && (i === 0 || d.amount === 0),
			)
		)
			? listed.map((d) => ({ kind: d.kind, amount: d.amount }))
			: undefined;
	const t = record.tournament;
	const played = {
		game: record.game,
		tableSize: record.tableSize,
		tableName: record.tableName,
		sb: record.sb,
		bb: record.bb,
		ante: record.ante,
		anteType: record.ante === 0 ? "none" : record.anteType,
		straddle: record.straddle,
		currency: t ? "chips" : record.currency,
		buttonSeat: record.buttonSeat,
		heroSeat,
		seats: [...record.seats]
			.sort((a, b) => a.seat - b.seat)
			.map((s) => ({
				seat: s.seat,
				name: s.name,
				stack: s.stack,
				cards: seatCards(s) ?? undefined,
			})),
		actions: record.actions.map(action),
		board: board(record.board),
		secondBoard: board(record.secondBoard),
		showdown: entries.length
			? entries.map((e) => ({
					seat: e.seat,
					type: e.type,
					cards: e.type === "show" ? shown(e.seat) : undefined,
				}))
			: undefined,
		rake: record.rake,
		deductions,
		tournament: t && {
			id: t.id,
			name: t.name,
			buyIn: NAME_FOR_BUY_IN(t.name) ? undefined : t.buyIn,
			level: Math.max(1, t.level),
		},
	};
	const sorted = (x: unknown): unknown =>
		Array.isArray(x)
			? x.map(sorted)
			: object(x)
				? Object.fromEntries(
						Object.keys(x)
							.sort()
							.filter((k) => x[k] !== undefined)
							.map((k) => [k, sorted(x[k])]),
					)
				: x;
	return JSON.stringify(sorted(played));
}

/**
 * Whether both exporters write a tournament's name in place of its buy-in, as
 * they did when stored fingerprints began (#54): the PokerStars exporter's
 * `namesBuyIn` and the GGPoker exporter's `namesTitle`, copied. Never change
 * this to follow an exporter without the migration `contentKey` describes.
 */
const NAME_FOR_BUY_IN = (name: string) =>
	/^(?:[$€£]?\d+(?:\.\d{2})?(?:\+[$€£]?\d+(?:\.\d{2})?)*(?: [A-Z]{3})?|Freeroll)$/.test(
		name,
	) &&
	name.trim() === name &&
	/^[^\r\n]+$/.test(name);

/**
 * Finds the first item with a given `seat`, as `items.find((x) => x.seat ===
 * seat)` does, in constant time after one pass over the items. `contentKey`
 * uses it, so stored fingerprints depend on it (#54): never change it without
 * the migration `contentKey` describes.
 */
function firstBySeat<T extends { seat?: unknown }>(
	items: readonly T[],
): (seat: unknown) => T | undefined {
	const first = new Map<unknown, T>();
	for (const x of items) if (!first.has(x.seat)) first.set(x.seat, x);
	// A Map finds NaN under NaN, where `===` never matches it.
	return (seat) => (Number.isNaN(seat) ? undefined : first.get(seat));
}

const MASK64 = (1n << 64n) - 1n;

/**
 * A 64-bit hash of the text's UTF-16 code units: FNV-1a, then MurmurHash3's
 * 64-bit finaliser, so that every bit of the result, the low ones included,
 * depends on the whole text. Stored fingerprints depend on it (#54): never
 * change it without the migration `contentKey` describes.
 */
export function hash64(text: string): bigint {
	// FNV-1a 64 in two 32-bit halves. Its prime is 2^40 + 435.
	let hi = 0xcbf29ce4;
	let lo = 0x84222325;
	for (let i = 0; i < text.length; i++) {
		lo = (lo ^ text.charCodeAt(i)) >>> 0;
		const low = lo * 435;
		const carry = Math.floor(low / 0x100000000);
		hi = (Math.imul(hi, 435) + carry + (lo << 8)) >>> 0;
		lo = low >>> 0;
	}
	let h = (BigInt(hi) << 32n) | BigInt(lo);
	h ^= h >> 33n;
	h = (h * 0xff51afd7ed558ccdn) & MASK64;
	h ^= h >> 33n;
	h = (h * 0xc4ceb9fe1a85ec53n) & MASK64;
	h ^= h >> 33n;
	return h;
}

/**
 * A hand id of `digits` decimal digits, derived from the hand as played
 * (`contentKey`), so the same hand always gets the same id. It starts with 9,
 * and the other digits are the hash modulo a power of ten, which spreads
 * evenly over all of them.
 */
export function syntheticDigits(
	record: HandRecord,
	digits: number,
	salt: string,
): string {
	const rest = digits - 1;
	const n = hash64(salt + contentKey(record)) % 10n ** BigInt(rest);
	return `9${n.toString().padStart(rest, "0")}`;
}

/**
 * A 64-bit hash of the hand as played (see `contentKey`), as 16 hex digits.
 * Importers store it in `source.fingerprint`; an exporter keeps a hand's
 * original id only while it still matches. Never change it, how it writes the
 * hash included, without the migration `contentKey` describes (#54).
 */
export function fingerprint(record: HandRecord): string {
	return hash64(contentKey(record)).toString(16).padStart(16, "0");
}

const DEDUCTION = /^(Rake|Jackpot|Bingo|Fortune|Tax) (\S+)$/;

/**
 * Brings a record of any earlier version up to the current one and checks it.
 * Throws when the result is not a valid record.
 *
 * Version 1 kept the table name and the header time only in
 * `source.rawText`; they are read from it, and the fingerprint is taken from
 * the record as it stands, since version 1 had no way to edit a hand.
 */
export function migrate(record: unknown): HandRecord {
	let value = record;
	if (object(value) && value.version === 1 && value.schemaVersion === 1)
		value = fromVersion1(value);
	const errors = validateSchema(value);
	if (errors.length)
		throw new Error(errors.map((e) => `${e.path}: ${e.reason}`).join("; "));
	return value as HandRecord;
}

function fromVersion1(h: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = { ...h, version: 2, schemaVersion: 2 };
	if (!object(h.source)) return out;
	const source: Record<string, unknown> = { ...h.source };
	// Only the first two lines are read, and for GGPoker the first line that
	// starts with "Total pot ", each up to its end. Each is read as
	// `rawText.split(/\r?\n/)` gives it, and nothing else of the text is
	// split or matched.
	const raw = typeof source.rawText === "string" ? source.rawText : "";
	const first = lineAt(raw, 0);
	const next = raw.indexOf("\n");
	const second = next === -1 ? "" : lineAt(raw, next + 1);
	const table = /^Table '(.+)' \d+-max /.exec(second)?.[1];
	if (table !== undefined) out.tableName = table;
	const time = headerTimeOf(first);
	if (time !== undefined) source.headerTime = time;
	if (source.site === "GGPoker") {
		const cash = !object(h.tournament);
		const parts = firstLineStarting(raw, "Total pot ")
			?.trimEnd()
			.split(" | ")
			.slice(1)
			.map((part) => {
				const m = DEDUCTION.exec(part);
				const n = m ? parseGGAmount(m[2], cash) : null;
				return m && n !== null
					? { kind: m[1].toLowerCase(), amount: n }
					: undefined;
			});
		if (parts?.every((p) => p !== undefined)) out.deductions = parts;
	}
	out.source = source;
	if (validateSchema(out).length === 0)
		source.fingerprint = fingerprint(out as unknown as HandRecord);
	return out;
}

/** The line of `text` that starts at `start`, as `text.split(/\r?\n/)` gives it. */
function lineAt(text: string, start: number): string {
	const end = text.indexOf("\n", start);
	if (end === -1) return text.slice(start);
	return text.slice(start, text[end - 1] === "\r" ? end - 1 : end);
}

/** The first line of `text` that starts with `prefix`, which has no line break. */
function firstLineStarting(text: string, prefix: string): string | undefined {
	if (text.startsWith(prefix)) return lineAt(text, 0);
	const i = text.indexOf(`\n${prefix}`);
	return i === -1 ? undefined : lineAt(text, i + 1);
}

// What `.` does not match.
const LINE_BREAK = /[\n\r\u2028\u2029]/;
const YEAR = /^\d{4}\/$/;
const SESSION_ID = /^[0-9A-Za-z]{16}$/;
const SESSION_NAME_MAX = 100;

/**
 * The header's time: what `/ - (\d{4}\/.+?)\s*$/.exec(line)?.[1]` gives, in
 * time linear in the line's length, where that regex takes time quadratic in a
 * run of white space, or in a run of " - 2020/" before a line break.
 *
 * That is the text after the first " - " and a year and slash from which the
 * rest of the line, white space at its end aside, has no line break, with at
 * least one character after the slash, and without the white space at its end.
 */
function headerTimeOf(line: string): string | undefined {
	// `\s` and `trimEnd` remove the same characters.
	const end = line.trimEnd().length;
	// A match must start after the last line break before `end`.
	const last =
		end === 0
			? -1
			: Math.max(
					...["\n", "\r", "\u2028", "\u2029"].map((c) =>
						line.lastIndexOf(c, end - 1),
					),
				);
	for (
		let i = line.indexOf(" - ", Math.max(0, last - 7));
		i !== -1 && i + 9 <= line.length;
		i = line.indexOf(" - ", i + 1)
	)
		if (YEAR.test(line.slice(i + 3, i + 8)) && !LINE_BREAK.test(line[i + 8]))
			return line.slice(i + 3, Math.max(end, i + 9));
	return undefined;
}

const object = (x: unknown): x is Record<string, unknown> =>
	typeof x === "object" && x !== null && !Array.isArray(x);
export const amount = (x: unknown): x is number =>
	typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
export const card = (x: unknown): x is Card =>
	typeof x === "string" && /^[2-9TJQKA][cdhs]$/.test(x);
export function validateSchema(value: unknown): HandError[] {
	const errors: HandError[] = [];
	const check = (ok: unknown, path: string, reason: string) => {
		if (!ok) errors.push({ path, reason });
	};
	if (!object(value)) return [{ path: "", reason: "Expected a hand object" }];
	const h = value;
	check(h.version === 2, "version", "Expected version 2");
	check(h.schemaVersion === 2, "schemaVersion", "Expected schema version 2");
	check(h.game === "NLHE", "game", "Expected NLHE");
	check(
		amount(h.tableSize) && h.tableSize >= 2 && h.tableSize <= 9,
		"tableSize",
		"Expected 2–9 seats",
	);
	for (const key of ["sb", "bb", "ante", "rake"])
		check(amount(h[key]), key, "Expected integer minor units");
	check(
		amount(h.sb) && amount(h.bb) && h.sb > 0 && h.bb >= h.sb,
		"bb",
		"Invalid blinds",
	);
	check(
		["none", "each", "bb"].includes(h.anteType as string),
		"anteType",
		"Invalid ante type",
	);
	check(h.anteType !== "none" || h.ante === 0, "ante", "No ante requires zero");
	check(
		h.straddle === undefined ||
			(amount(h.straddle) && amount(h.bb) && h.straddle >= 2 * h.bb),
		"straddle",
		"Invalid straddle",
	);
	check(
		typeof h.currency === "string" && h.currency.length > 0,
		"currency",
		"Expected currency or chips",
	);
	const seats = new Set<number>();
	const seen = new Set<Card>();
	const cards = (v: unknown, n: number, path: string, known = seen) => {
		if (!Array.isArray(v) || v.length !== n || !v.every(card)) {
			check(false, path, "Invalid cards");
			return;
		}
		for (const c of v) {
			check(!known.has(c), path, "Duplicate card");
			known.add(c);
		}
	};
	if (!Array.isArray(h.seats) || h.seats.length < 2)
		check(false, "seats", "Expected at least two seats");
	else
		for (const [i, s] of h.seats.entries()) {
			const p = `seats.${i}`;
			if (!object(s)) {
				check(false, p, "Invalid seat");
				continue;
			}
			if (
				amount(s.seat) &&
				s.seat >= 1 &&
				amount(h.tableSize) &&
				s.seat <= h.tableSize
			) {
				check(!seats.has(s.seat), `${p}.seat`, "Duplicate seat");
				seats.add(s.seat);
			} else check(false, `${p}.seat`, "Invalid seat number");
			check(typeof s.name === "string", `${p}.name`, "Expected name");
			check(
				amount(s.stack) && s.stack > 0,
				`${p}.stack`,
				"Expected positive integer stack",
			);
			if (s.cards != null) cards(s.cards, 2, `${p}.cards`);
		}
	if (Array.isArray(h.seats))
		check(
			Number.isSafeInteger(
				h.seats.reduce(
					(sum, s) => sum + (object(s) && amount(s.stack) ? s.stack : 0),
					0,
				),
			),
			"seats",
			"Total stacks exceed safe integer range",
		);
	check(
		amount(h.buttonSeat) &&
			h.buttonSeat >= 1 &&
			amount(h.tableSize) &&
			h.buttonSeat <= h.tableSize,
		"buttonSeat",
		"Invalid button seat",
	);
	check(
		h.heroSeat === undefined || seats.has(h.heroSeat as number),
		"heroSeat",
		"Unknown hero seat",
	);
	const board = (b: unknown, path: string, known: Set<Card>) => {
		if (!object(b)) {
			check(false, path, "Invalid board");
			return;
		}
		if (b.flop !== undefined) cards(b.flop, 3, `${path}.flop`, known);
		if (b.turn !== undefined) {
			check(b.flop !== undefined, `${path}.turn`, "Turn requires flop");
			cards([b.turn], 1, `${path}.turn`, known);
		}
		if (b.river !== undefined) {
			check(b.turn !== undefined, `${path}.river`, "River requires turn");
			cards([b.river], 1, `${path}.river`, known);
		}
	};
	board(h.board, "board", seen);
	// Run-it-twice boards may repeat an identical shared street prefix, but
	// cards dealt after the split must be unique across both runs.
	if (h.secondBoard !== undefined) {
		const known = new Set(seen);
		if (object(h.board) && object(h.secondBoard)) {
			const first = h.board,
				second = h.secondBoard;
			// Compared only once both are three cards, so that a deeply nested
			// value costs no time here (review of #45, R12).
			const flop = (x: unknown): x is Card[] =>
				Array.isArray(x) && x.length === 3 && x.every(card);
			if (
				flop(first.flop) &&
				flop(second.flop) &&
				first.flop.join() === second.flop.join()
			) {
				for (const c of first.flop) known.delete(c);
				if (card(first.turn) && first.turn === second.turn)
					known.delete(first.turn);
			}
		}
		board(h.secondBoard, "secondBoard", known);
		for (const c of known) seen.add(c);
	}
	if (!Array.isArray(h.actions))
		check(false, "actions", "Expected action array");
	else
		for (const [i, a] of h.actions.entries()) {
			const p = `actions.${i}`;
			if (!object(a)) {
				check(false, p, "Invalid action");
				continue;
			}
			check(seats.has(a.seat as number), `${p}.seat`, "Unknown seat");
			check(
				["preflop", "flop", "turn", "river"].includes(a.street as string),
				`${p}.street`,
				"Invalid street",
			);
			check(
				["post", "fold", "check", "call", "bet", "raise"].includes(
					a.type as string,
				),
				`${p}.type`,
				"Invalid action",
			);
			if (["post", "call", "bet", "raise"].includes(a.type as string))
				check(
					amount(a.amount) && a.amount > 0,
					`${p}.amount`,
					"Expected positive integer amount",
				);
			if (a.type === "post")
				check(
					["ante", "sb", "bb", "straddle", "dead", "extraBb"].includes(
						a.kind as string,
					),
					`${p}.kind`,
					"Invalid post",
				);
		}
	if (h.showdown !== undefined) {
		// Each entry's seat and that seat's cards are looked up, not searched
		// for, so that many entries or many cards cost time linear in their
		// number. Only seats with a valid number are indexed (at most nine), so
		// seat numbers chosen to share a hash bucket can't make the map slow
		// (review of #45, R13); an entry for any other seat is an unknown seat.
		const seatFor = firstBySeat(
			Array.isArray(h.seats)
				? h.seats.filter((s) => object(s) && seats.has(s.seat as number))
				: [],
		);
		const held = new Map<unknown[], Set<unknown>>();
		const heldBy = (cards: unknown[]) => {
			const set = held.get(cards) ?? new Set(cards);
			held.set(cards, set);
			return set;
		};
		if (!Array.isArray(h.showdown)) check(false, "showdown", "Expected array");
		else
			for (const [i, s] of h.showdown.entries()) {
				const p = `showdown.${i}`;
				if (!object(s)) {
					check(false, p, "Invalid showdown");
					continue;
				}
				check(seats.has(s.seat as number), `${p}.seat`, "Unknown seat");
				check(
					s.type === "show" || s.type === "muck",
					`${p}.type`,
					"Invalid showdown type",
				);
				if (s.cards !== undefined) {
					const original = seatFor(s.seat);
					const own =
						original && Array.isArray(original.cards)
							? heldBy(original.cards)
							: undefined;
					// `seen` holds at most the 52 cards.
					const known = new Set(
						own ? [...seen].filter((c) => !own.has(c)) : seen,
					);
					cards(s.cards, 2, `${p}.cards`, known);
					if (own)
						check(
							Array.isArray(s.cards) && s.cards.every((c) => own.has(c)),
							`${p}.cards`,
							"Conflicting hole cards",
						);
					else if (Array.isArray(s.cards))
						for (const c of s.cards) if (card(c)) seen.add(c);
				}
			}
	}
	if (h.tournament !== undefined) {
		const t = h.tournament;
		check(
			object(t) &&
				typeof t.id === "string" &&
				typeof t.name === "string" &&
				amount(t.buyIn) &&
				amount(t.level) &&
				amount(t.playersLeft) &&
				Array.isArray(t.payouts) &&
				t.payouts.every(amount),
			"tournament",
			"Invalid tournament",
		);
	}
	if (h.session !== undefined) {
		const s = h.session;
		check(
			object(s) &&
				typeof s.id === "string" &&
				SESSION_ID.test(s.id) &&
				typeof s.name === "string" &&
				// Counted in characters (code points), not UTF-16 units; a name
				// far too long in units is refused before it is counted.
				s.name.length <= 2 * SESSION_NAME_MAX &&
				!LINE_BREAK.test(s.name) &&
				[...s.name].length <= SESSION_NAME_MAX,
			"session",
			"Invalid session",
		);
	}
	if (h.deductions !== undefined)
		check(
			Array.isArray(h.deductions) &&
				h.deductions.every(
					(d) =>
						object(d) &&
						["rake", "jackpot", "bingo", "fortune", "tax"].includes(
							d.kind as string,
						) &&
						amount(d.amount),
				),
			"deductions",
			"Invalid deductions",
		);
	if (h.tableName !== undefined)
		check(
			typeof h.tableName === "string" && /^[^\r\n]+$/.test(h.tableName),
			"tableName",
			"Expected a table name on one line",
		);
	if (h.source !== undefined) {
		const s = h.source;
		check(
			object(s) &&
				["site", "originalHandId", "playedAt"].every(
					(k) => typeof s[k] === "string",
				) &&
				["headerTime", "fingerprint", "rawText"].every(
					(k) => s[k] === undefined || typeof s[k] === "string",
				),
			"source",
			"Invalid source",
		);
	}
	if (h.notes !== undefined)
		check(
			object(h.notes) &&
				Object.entries(h.notes).every(
					([k, v]) =>
						/^\d+$/.test(k) &&
						Array.isArray(h.actions) &&
						Number(k) < h.actions.length &&
						typeof v === "string",
				),
			"notes",
			"Invalid action notes",
		);
	return errors;
}
