// Generates small hand records for tests that search the rules engine: every
// forced-post layout the rules might allow on a few seats with small stacks,
// then every order of play from each layout. Only records the engine accepts
// are kept, so a search walks exactly what `validate` lets through.
//
// The engine comes in as a parameter, so a script can run the same walk over
// another build of it (such as main's) and compare the two.
import type { Action, HandError, HandRecord } from "../src/hand";
import type { LegalAction, State } from "../src/rules";

export interface Engine {
	validate: (record: unknown) => HandError[];
	replay: (record: HandRecord) => State[];
	legalActions: (state: State) => LegalAction[];
}

// The board a record holds once it has reached each street. A record that
// holds a street's cards must reach that street, so a walk deals one street
// at a time, when the betting before it is done.
const boards: HandRecord["board"][] = [
	{},
	{ flop: ["2c", "7d", "9h"] },
	{ flop: ["2c", "7d", "9h"], turn: "Js" },
	{ flop: ["2c", "7d", "9h"], turn: "Js", river: "Kc" },
];
/** How many streets after preflop a record's board deals. */
const dealtStreets = (board: HandRecord["board"]) =>
	board.river ? 3 : board.turn ? 2 : board.flop ? 1 : 0;

const post = (
	seat: number,
	kind: "sb" | "bb" | "ante" | "straddle" | "dead" | "extraBb",
	amount: number,
): Action => ({ type: "post", street: "preflop", seat, kind, amount });

/** Blinds 2/4, ante 1, straddle 8: a short stack can sit under every level. */
export function tables(
	stackChoices: readonly number[],
	players: readonly number[],
): HandRecord[] {
	const result: HandRecord[] = [];
	for (const n of players) {
		// Seats with a gap, so an empty seat can sit between the button and the
		// blinds, and the button on every seat or on the empty one.
		const seatNumbers = [1, 2, 4, 5, 6].slice(0, n);
		const buttons = [...seatNumbers, 3].slice(0, n + 1);
		const stackLists: number[][] = [[]];
		for (let i = 0; i < n; i++)
			stackLists.splice(
				0,
				stackLists.length,
				...stackLists.flatMap((l) => stackChoices.map((s) => [...l, s])),
			);
		for (const stacks of stackLists)
			for (const buttonSeat of buttons)
				for (const [ante, anteType] of [
					[0, "none"],
					[1, "each"],
					[1, "bb"],
				] as const)
					for (const straddle of [undefined, 8])
						result.push({
							version: 2,
							schemaVersion: 2,
							game: "NLHE",
							tableSize: 6,
							sb: 2,
							bb: 4,
							ante,
							anteType,
							...(straddle ? { straddle } : {}),
							currency: "chips",
							seats: seatNumbers.map((seat, i) => ({
								seat,
								name: `P${seat}`,
								stack: stacks[i],
							})),
							buttonSeat,
							actions: [],
							board: {},
							rake: 0,
						});
	}
	return result;
}

/**
 * Every forced-post list for a table: antes, the blinds on any seat, an extra
 * live or dead post from any other seat, and up to two straddles from any
 * seat, each at every amount it might take. Kept when `validate` accepts it.
 */
export function layouts(engine: Engine, table: HandRecord): Action[][] {
	const seats = table.seats.map((s) => s.seat);
	const stackOf = new Map(table.seats.map((s) => [s.seat, s.stack]));
	const accepted: Action[][] = [];
	const ok = (actions: Action[]) =>
		engine.validate({ ...table, actions }).length === 0;
	// A post is its full amount or, when the stack is shorter, the whole
	// stack; try both and let the engine say which it takes.
	const amounts = (seat: number, nominal: number, already: number) => {
		const stack = (stackOf.get(seat) ?? 0) - already;
		return [...new Set([Math.min(nominal, stack), stack])].filter(
			(a) => a > 0 && a <= stack,
		);
	};
	const paid = (actions: Action[], seat: number) =>
		actions
			.filter((a) => a.seat === seat)
			.reduce((n, a) => n + ("amount" in a ? a.amount : 0), 0);
	const anteLists: Action[][] =
		table.anteType === "none"
			? [[]]
			: table.anteType === "each"
				? [seats.map((s) => post(s, "ante", Math.min(1, stackOf.get(s) ?? 0)))]
				: seats.map((s) => [post(s, "ante", Math.min(1, stackOf.get(s) ?? 0))]);
	for (const antes of anteLists)
		for (const sb of [undefined, ...seats])
			for (const bb of seats) {
				if (sb === bb) continue;
				const withSb =
					sb === undefined
						? [antes]
						: amounts(sb, table.sb, paid(antes, sb)).map((a) => [
								...antes,
								post(sb, "sb", a),
							]);
				for (const list of withSb) {
					// No big blind post: an ante may have taken the seat's stack.
					if (ok(list)) accepted.push(list);
					for (const a of amounts(bb, table.bb, paid(list, bb))) {
						const blinds = [...list, post(bb, "bb", a)];
						if (ok(blinds)) accepted.push(blinds);
					}
				}
			}
	const withExtras: Action[][] = [];
	const unique = [
		...new Map(accepted.map((l) => [JSON.stringify(l), l])).values(),
	];
	for (const blinds of unique) {
		withExtras.push(blinds);
		for (const seat of seats) {
			const extras: Action[][] = [];
			for (const a of amounts(seat, table.bb, paid(blinds, seat))) {
				extras.push([post(seat, "extraBb", a)]);
				const left = (stackOf.get(seat) ?? 0) - paid(blinds, seat) - a;
				if (left > 0)
					for (const d of new Set([
						Math.min(table.sb, left),
						Math.min(table.bb, left),
					]))
						extras.push([post(seat, "extraBb", a), post(seat, "dead", d)]);
			}
			for (const d of new Set([table.sb, table.bb]))
				for (const a of amounts(seat, d, paid(blinds, seat)))
					extras.push([post(seat, "dead", a)]);
			for (const extra of extras) {
				const list = [...blinds, ...extra];
				if (ok(list)) withExtras.push(list);
			}
		}
	}
	const result: Action[][] = [];
	const straddles = (list: Action[], depth: number) => {
		if (ok(list)) result.push(list);
		if (depth === 2 || !table.straddle) return;
		const s = engine.replay({ ...table, actions: list }).at(-1);
		const first = !list.some((a) => a.type === "post" && a.kind === "straddle");
		for (const seat of seats) {
			const p = s?.players.find((p) => p.seat === seat);
			if (!p || p.stack === 0) continue;
			const level = first ? table.straddle : 2 * (s?.currentBet ?? 0);
			for (const a of new Set([Math.min(level - p.bet, p.stack), p.stack]))
				if (a > 0) {
					const next = [...list, post(seat, "straddle", a)];
					if (ok(next)) straddles(next, depth + 1);
				}
		}
	};
	for (const list of withExtras) straddles(list, 0);
	return result;
}

/**
 * Walks every order of play from a forced-post list: each seat to act may
 * fold, check, call, make the smallest bet or raise or go all in, and a seat
 * all in on a forced post may fold as the turn passes it (#40). Calls `visit`
 * on every accepted record, the forced posts alone included.
 */
export function walk(
	engine: Engine,
	table: HandRecord,
	posts: Action[],
	visit: (record: HandRecord, states: State[]) => void,
	budget: { records: number; deadline: number },
	/** The last street to deal; a search over many layouts may stop early. */
	lastStreet: "preflop" | "flop" | "turn" | "river" = "river",
): void {
	const lastStreetIndex = ["preflop", "flop", "turn", "river"].indexOf(
		lastStreet,
	);
	const go = (actions: Action[], board: HandRecord["board"]) => {
		if (budget.records <= 0 || Date.now() > budget.deadline) return;
		const record = { ...table, actions, board };
		// replay refuses what validate refuses, so one call does for both.
		let states: State[];
		try {
			states = engine.replay(record);
		} catch (e) {
			if (engine.validate(record).length) return;
			throw e;
		}
		budget.records--;
		visit(record, states);
		const s = states[states.length - 1];
		const street = s.street;
		const next: Action[] = [];
		if (s.toAct !== null) {
			const seat = s.toAct;
			for (const l of engine.legalActions(s)) {
				if (!("min" in l)) next.push({ seat, type: l.type, street });
				else
					for (const amount of new Set([l.min, l.max]))
						next.push({ seat, type: l.type, amount, street });
			}
		}
		for (const p of s.players)
			if (p.allIn && !p.folded && s.street === "preflop")
				next.push({ seat: p.seat, type: "fold", street: "preflop" });
		for (const a of next) go([...actions, a], board);
		// The betting is done and two or more players are left: deal on.
		const streets = dealtStreets(board);
		if (
			s.toAct === null &&
			streets < Math.min(3, lastStreetIndex) &&
			s.players.filter((p) => !p.folded).length > 1
		)
			go(actions, boards[streets + 1]);
	};
	go(posts, {});
}

/** A seeded generator, so a random run can be repeated. */
export function random(seed: number): () => number {
	let t = seed >>> 0;
	return () => {
		t = (t + 0x6d2b79f5) >>> 0;
		let r = Math.imul(t ^ (t >>> 15), 1 | t);
		r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
		return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * One random record: random seats and stacks, random forced posts (often
 * wrong, so most are refused), then random play until the hand ends or the
 * engine refuses. Returns the longest accepted prefix, or null.
 */
export function randomRecord(
	engine: Engine,
	rand: () => number,
): HandRecord | null {
	const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
	const n = 2 + Math.floor(rand() * 5);
	const seats = [1, 2, 3, 4, 5, 6, 7, 8, 9]
		.sort(() => rand() - 0.5)
		.slice(0, n)
		.sort((a, b) => a - b);
	const stacks = seats.map(() => pick([1, 2, 3, 4, 5, 7, 8, 10, 15, 40, 200]));
	const [ante, anteType] = pick([
		[0, "none"],
		[1, "each"],
		[2, "bb"],
	] as const);
	const straddle = rand() < 0.3 ? 8 : undefined;
	const table: HandRecord = {
		version: 2,
		schemaVersion: 2,
		game: "NLHE",
		tableSize: 9,
		sb: 2,
		bb: 4,
		ante,
		anteType,
		...(straddle ? { straddle } : {}),
		currency: "chips",
		seats: seats.map((seat, i) => ({
			seat,
			name: `P${seat}`,
			stack: stacks[i],
		})),
		buttonSeat: pick([...seats, 1 + Math.floor(rand() * 9)]),
		actions: [],
		board: {},
		rake: 0,
	};
	const stackOf = new Map(seats.map((s, i) => [s, stacks[i]]));
	const left = new Map(stackOf);
	const actions: Action[] = [];
	const add = (
		seat: number,
		kind: Parameters<typeof post>[1],
		nominal: number,
	) => {
		const l = left.get(seat) ?? 0;
		if (l <= 0) return;
		const amount =
			rand() < 0.8 ? Math.min(nominal, l) : 1 + Math.floor(rand() * l);
		left.set(seat, l - amount);
		actions.push(post(seat, kind, amount));
	};
	if (anteType === "each") for (const s of seats) add(s, "ante", ante);
	const order = [
		...seats.filter((s) => s > table.buttonSeat),
		...seats.filter((s) => s <= table.buttonSeat),
	];
	if (rand() < 0.9)
		add(
			n === 2
				? seats.includes(table.buttonSeat)
					? table.buttonSeat
					: order[0]
				: order[0],
			"sb",
			2,
		);
	const bbSeat =
		n === 2
			? (order.find((s) => s !== table.buttonSeat) ?? order[0])
			: order[rand() < 0.8 ? 1 : 0];
	if (anteType === "bb") add(bbSeat, "ante", ante);
	add(bbSeat, "bb", 4);
	for (const s of seats) {
		const r = rand();
		if (r < 0.15) add(s, "extraBb", 4);
		else if (r < 0.22) add(s, "dead", pick([2, 4]));
		else if (r < 0.27) {
			add(s, "extraBb", 4);
			add(s, "dead", 2);
		}
	}
	if (straddle) {
		const k = rand() < 0.7 ? 1 : 2;
		let level = 8;
		for (let i = 0; i < k; i++) {
			add(pick(seats), "straddle", level);
			level *= 2;
		}
	}
	if (engine.validate({ ...table, actions }).length) return null;
	let record: HandRecord = { ...table, actions };
	for (let i = 0; i < 40; i++) {
		const states = engine.replay(record);
		const s = states[states.length - 1];
		const allInFolds = s.players.filter(
			(p) => p.allIn && !p.folded && s.street === "preflop",
		);
		let next: Action | undefined;
		if (allInFolds.length && rand() < 0.2)
			next = { seat: pick(allInFolds).seat, type: "fold", street: "preflop" };
		else if (s.toAct !== null) {
			const l = pick(engine.legalActions(s));
			const seat = s.toAct;
			if (!("min" in l)) next = { seat, type: l.type, street: s.street };
			else
				next = {
					seat,
					type: l.type,
					amount:
						rand() < 0.5
							? l.min
							: rand() < 0.5
								? l.max
								: l.min + Math.floor(rand() * (l.max - l.min + 1)),
					street: s.street,
				};
		}
		if (!next) {
			const streets = dealtStreets(record.board);
			const more = { ...record, board: boards[streets + 1] ?? {} };
			if (
				s.toAct !== null ||
				streets === 3 ||
				s.players.filter((p) => !p.folded).length < 2 ||
				engine.validate(more).length
			)
				break;
			record = more;
			continue;
		}
		if (engine.validate({ ...record, actions: [...actions, next] }).length)
			break;
		actions.push(next);
		record = { ...record, actions: [...actions] };
	}
	return record;
}
