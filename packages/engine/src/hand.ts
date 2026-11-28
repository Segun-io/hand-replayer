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
		 * version 1.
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
 * Two records are the same hand as played when an exporter writes the same
 * text for both, apart from the hand id. So the key covers every field an exporter
 * writes: the game, table size and name, blinds, ante, straddle, currency,
 * button, hero, seats (number, name, stack, cards), actions in order, boards,
 * showdown in order, rake and its parts, and the tournament's id, name, buy-in
 * and level. It leaves out what no exporter writes: the versions, `source`,
 * `notes`, and the tournament's `playersLeft` and `payouts`. Forms that mean
 * the same are written one way: seats in seat order, `cards` that is `null`
 * as absent, an empty `showdown` as absent, `undefined` values as absent, and
 * keys sorted at every depth. Fields this list doesn't name, such as ones a
 * later version adds, are covered while they are set.
 *
 * Changing this changes every fingerprint, so stored records then need a
 * migration that stores theirs again.
 */
export function contentKey(record: HandRecord): string {
	const {
		version: _version,
		schemaVersion: _schemaVersion,
		source: _source,
		notes: _notes,
		seats,
		showdown,
		tournament,
		...hand
	} = record;
	const played = {
		...hand,
		seats: [...seats]
			.sort((a, b) => a.seat - b.seat)
			.map(({ cards, ...seat }) => (cards ? { ...seat, cards } : seat)),
		...(showdown?.length ? { showdown } : {}),
		...(tournament
			? {
					tournament: {
						id: tournament.id,
						name: tournament.name,
						buyIn: tournament.buyIn,
						level: tournament.level,
					},
				}
			: {}),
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

const MASK64 = (1n << 64n) - 1n;

/**
 * A 64-bit hash of the text's UTF-16 code units: FNV-1a, then MurmurHash3's
 * 64-bit finaliser, so that every bit of the result, the low ones included,
 * depends on the whole text.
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
 * original id only while it still matches.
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
	const lines =
		typeof source.rawText === "string" ? source.rawText.split(/\r?\n/) : [];
	const table = /^Table '(.+)' \d+-max /.exec(lines[1] ?? "")?.[1];
	if (table !== undefined) out.tableName = table;
	const time = / - (\d{4}\/.+?)\s*$/.exec(lines[0] ?? "")?.[1];
	if (time !== undefined) source.headerTime = time;
	if (source.site === "GGPoker") {
		const cash = !object(h.tournament);
		const parts = lines
			.find((l) => l.startsWith("Total pot "))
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
			if (
				Array.isArray(first.flop) &&
				Array.isArray(second.flop) &&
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
					const original = Array.isArray(h.seats)
						? h.seats.find((x) => object(x) && x.seat === s.seat)
						: undefined;
					const known = new Set(seen);
					if (object(original) && Array.isArray(original.cards))
						for (const c of original.cards) known.delete(c);
					cards(s.cards, 2, `${p}.cards`, known);
					if (object(original) && Array.isArray(original.cards))
						check(
							Array.isArray(s.cards) &&
								s.cards.every((c) => (original.cards as unknown[]).includes(c)),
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
