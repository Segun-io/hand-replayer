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
export interface HandRecord {
	version: 1;
	schemaVersion: 1;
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
		rawText: string;
	};
	notes?: Readonly<Record<number, string>>;
}
export interface HandError {
	path: string;
	reason: string;
}
export function migrate(record: unknown): HandRecord {
	const errors = validateSchema(record);
	if (errors.length)
		throw new Error(errors.map((e) => `${e.path}: ${e.reason}`).join("; "));
	return record as HandRecord;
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
	check(h.version === 1, "version", "Expected version 1");
	check(h.schemaVersion === 1, "schemaVersion", "Expected schema version 1");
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
	if (h.source !== undefined)
		check(
			object(h.source) &&
				["site", "originalHandId", "playedAt", "rawText"].every(
					(k) => object(h.source) && typeof h.source[k] === "string",
				),
			"source",
			"Invalid source",
		);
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
