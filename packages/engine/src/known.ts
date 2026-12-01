import type { Action, Board, Deduction, HandRecord, Seat } from "./hand";

/**
 * Every key of a type, as an object with one entry per key. Listing them this
 * way makes the type check fail when the engine adds a field, so a new field
 * is never dropped without anyone noticing.
 */
type Keys<T> = { [K in T extends unknown ? keyof T : never]-?: true };
type Showdown = NonNullable<HandRecord["showdown"]>[number];

const RECORD_KEYS: Keys<HandRecord> = {
	version: true,
	schemaVersion: true,
	game: true,
	tableSize: true,
	sb: true,
	bb: true,
	ante: true,
	anteType: true,
	straddle: true,
	currency: true,
	seats: true,
	buttonSeat: true,
	heroSeat: true,
	actions: true,
	board: true,
	secondBoard: true,
	showdown: true,
	rake: true,
	deductions: true,
	tableName: true,
	tournament: true,
	session: true,
	source: true,
	notes: true,
};
const SEAT_KEYS: Keys<Seat> = {
	seat: true,
	name: true,
	stack: true,
	cards: true,
};
const ACTION_KEYS = {
	post: { seat: true, street: true, type: true, kind: true, amount: true },
	bet: { seat: true, street: true, type: true, amount: true },
	raise: { seat: true, street: true, type: true, amount: true },
	call: { seat: true, street: true, type: true, amount: true },
	fold: { seat: true, street: true, type: true },
	check: { seat: true, street: true, type: true },
} as const satisfies {
	[K in Action["type"]]: Keys<Extract<Action, { type: K }>>;
};
const BOARD_KEYS: Keys<Board> = { flop: true, turn: true, river: true };
const SHOWDOWN_KEYS: Keys<Showdown> = { seat: true, type: true, cards: true };
const DEDUCTION_KEYS: Keys<Deduction> = { kind: true, amount: true };
const TOURNAMENT_KEYS: Keys<NonNullable<HandRecord["tournament"]>> = {
	id: true,
	name: true,
	buyIn: true,
	level: true,
	playersLeft: true,
	payouts: true,
};
const SESSION_KEYS: Keys<NonNullable<HandRecord["session"]>> = {
	id: true,
	name: true,
};
const SOURCE_KEYS: Keys<NonNullable<HandRecord["source"]>> = {
	site: true,
	originalHandId: true,
	playedAt: true,
	headerTime: true,
	fingerprint: true,
	rawText: true,
};

function pick<T>(value: T, keys: Keys<T>): T {
	return Object.fromEntries(
		Object.entries(value as object).filter(([key]) => Object.hasOwn(keys, key)),
	) as T;
}
function pickAction(action: Action): Action {
	switch (action.type) {
		case "post":
			return pick(action, ACTION_KEYS.post);
		case "bet":
			return pick(action, ACTION_KEYS.bet);
		case "raise":
			return pick(action, ACTION_KEYS.raise);
		case "call":
			return pick(action, ACTION_KEYS.call);
		case "fold":
			return pick(action, ACTION_KEYS.fold);
		case "check":
			return pick(action, ACTION_KEYS.check);
		default:
			return unreachable(action);
	}
}
function unreachable(value: never): never {
	throw new Error(`Unknown action: ${String(value)}`);
}
const maybe = <T>(value: T | undefined, keys: Keys<T>) =>
	value === undefined ? undefined : pick(value, keys);

/**
 * The record with only the fields the engine's schema knows. The backend
 * stores a record this way (`checkRecord` in `packages/backend/convex/hands.ts`),
 * and the editor compares what it sent with what is stored after the same
 * step (`apps/web/src/editor/own-save.ts`), so the two can't drift apart.
 */
export function known(record: HandRecord): HandRecord {
	const kept = {
		...pick(record, RECORD_KEYS),
		seats: record.seats.map((s) => pick(s, SEAT_KEYS)),
		actions: record.actions.map(pickAction),
		board: pick(record.board, BOARD_KEYS),
		secondBoard: maybe(record.secondBoard, BOARD_KEYS),
		showdown: record.showdown?.map((s) => pick(s, SHOWDOWN_KEYS)),
		deductions: record.deductions?.map((d) => pick(d, DEDUCTION_KEYS)),
		tournament: maybe(record.tournament, TOURNAMENT_KEYS),
		session: maybe(record.session, SESSION_KEYS),
		source: maybe(record.source, SOURCE_KEYS),
	};
	// Fields the record didn't have stay absent rather than `undefined`.
	return Object.fromEntries(
		Object.entries(kept).filter(([, value]) => value !== undefined),
	) as unknown as HandRecord;
}
