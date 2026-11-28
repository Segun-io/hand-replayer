import {
	type Card,
	type HandError,
	type HandRecord,
	type Street,
	validateSchema,
} from "./hand";
export interface PlayerState {
	seat: number;
	stack: number;
	bet: number;
	contributed: number;
	folded: boolean;
	allIn: boolean;
}
export interface Pot {
	amount: number;
	eligible: number[];
}
export interface State {
	players: PlayerState[];
	pots: Pot[];
	street: Street;
	board: Card[];
	toAct: number | null;
	buttonSeat: number;
	bb: number;
	currentBet: number;
	minRaise: number;
	actedAt: Record<number, number>;
	pending: number[];
}
export type LegalAction =
	| { type: "fold" | "check" }
	| { type: "call" | "bet" | "raise"; min: number; max: number };
const streets: Street[] = ["preflop", "flop", "turn", "river"];
function clockwise(seats: number[], after: number): number[] {
	return [...seats]
		.sort((a, b) => a - b)
		.filter((n) => n > after)
		.concat([...seats].sort((a, b) => a - b).filter((n) => n <= after));
}
function pots(players: PlayerState[]): Pot[] {
	const levels = [
		...new Set(players.map((p) => p.contributed).filter((n) => n > 0)),
	].sort((a, b) => a - b);
	let previous = 0;
	const result: Pot[] = [];
	for (const level of levels) {
		const contributors = players.filter((p) => p.contributed >= level);
		const eligible = contributors.filter((p) => !p.folded).map((p) => p.seat);
		const amount = (level - previous) * contributors.length;
		const last = result.at(-1);
		if (last && last.eligible.join() === eligible.join()) last.amount += amount;
		else result.push({ amount, eligible });
		previous = level;
	}
	return result;
}
export function legalActions(s: State): LegalAction[] {
	const p = s.players.find((p) => p.seat === s.toAct);
	if (!p || p.folded || p.allIn) return [];
	const owed = Math.max(0, s.currentBet - p.bet);
	const actions: LegalAction[] = owed
		? [
				{ type: "fold" },
				{
					type: "call",
					min: Math.min(owed, p.stack),
					max: Math.min(owed, p.stack),
				},
			]
		: [{ type: "check" }];
	const max = p.bet + p.stack;
	const reopened =
		s.actedAt[p.seat] === undefined ||
		s.currentBet - s.actedAt[p.seat] >= s.minRaise;
	if (
		reopened &&
		max > s.currentBet &&
		s.players.some((o) => o.seat !== p.seat && !o.folded && !o.allIn)
	) {
		if (s.currentBet === 0)
			actions.push({ type: "bet", min: Math.min(s.bb, max), max });
		else
			actions.push({
				type: "raise",
				min: Math.min(s.currentBet + s.minRaise, max),
				max,
			});
	}
	return actions;
}
function run(record: HandRecord): State[] {
	const players = record.seats.map((p) => ({
		seat: p.seat,
		stack: p.stack,
		bet: 0,
		contributed: 0,
		folded: false,
		allIn: false,
	}));
	const order = clockwise(
		players.map((p) => p.seat),
		record.buttonSeat,
	);
	const sb = players.length === 2 ? record.buttonSeat : order[0];
	const bb = clockwise(order, sb)[0];
	const straddle = clockwise(order, bb)[0];
	const posts: {
		seat: number;
		kind: "ante" | "sb" | "bb" | "straddle";
		amount: number;
	}[] = [];
	if (record.ante > 0) {
		if (record.anteType === "each")
			for (const seat of order)
				posts.push({ seat, kind: "ante", amount: record.ante });
		if (record.anteType === "bb")
			posts.push({ seat: bb, kind: "ante", amount: record.ante });
	}
	posts.push(
		{ seat: sb, kind: "sb", amount: record.sb },
		{ seat: bb, kind: "bb", amount: record.bb },
	);
	if (record.straddle)
		posts.push({ seat: straddle, kind: "straddle", amount: record.straddle });
	const s: State = {
		players,
		pots: [],
		street: "preflop",
		board: [],
		toAct: null,
		buttonSeat: record.buttonSeat,
		bb: record.bb,
		currentBet: 0,
		minRaise: record.bb,
		actedAt: {},
		pending: [],
	};
	const states: State[] = [];
	let postIndex = 0;
	let bigBlindAnte = 0;
	const active = () => players.filter((p) => !p.folded && !p.allIn);
	const refund = () => {
		const sorted = [...players].sort((a, b) => b.bet - a.bet);
		const excess = sorted[0].bet - sorted[1].bet;
		if (excess > 0) {
			const p = sorted[0];
			p.bet -= excess;
			p.contributed -= excess;
			p.stack += excess;
			p.allIn = false;
		}
	};
	const choose = (after: number) => {
		if (players.filter((p) => !p.folded).length <= 1) {
			s.pending = [];
			s.toAct = null;
			refund();
			return;
		}
		s.pending = s.pending.filter((n) => active().some((p) => p.seat === n));
		if (active().length === 1) {
			s.currentBet = Math.max(...players.map((p) => p.bet));
			s.pending = s.pending.filter((n) =>
				players.some((p) => p.seat === n && p.bet < s.currentBet),
			);
		}
		s.toAct = clockwise(s.pending, after)[0] ?? null;
		if (s.toAct === null) refund();
	};
	const snapshot = () => {
		s.pots = pots(players);
		if (bigBlindAnte > 0) {
			const eligible = players.filter((p) => !p.folded).map((p) => p.seat);
			if (s.pots[0]?.eligible.join() === eligible.join())
				s.pots[0].amount += bigBlindAnte;
			else s.pots.unshift({ amount: bigBlindAnte, eligible });
		}
		states.push(structuredClone(s));
	};
	const pay = (p: PlayerState, n: number, live: boolean) => {
		p.stack -= n;
		p.contributed += n;
		if (live) p.bet += n;
		p.allIn = p.stack === 0;
	};
	const fail = (i: number, reason: string): never => {
		throw new RuleError({ path: `actions.${i}`, reason });
	};
	const advance = (street: Street, i: number) => {
		if (s.toAct !== null || postIndex < posts.length)
			fail(i, "Betting round is incomplete");
		if (players.filter((p) => !p.folded).length < 2)
			fail(i, "Hand already ended");
		if (streets.indexOf(street) !== streets.indexOf(s.street) + 1)
			fail(i, "Street out of order");
		const cards =
			street === "flop"
				? record.board.flop
				: street === "turn"
					? [record.board.turn]
					: [record.board.river];
		if (!cards || cards.some((c) => !c)) fail(i, "Missing board cards");
		s.board.push(...(cards as Card[]));
		s.street = street;
		s.currentBet = 0;
		s.minRaise = record.bb;
		s.actedAt = {};
		for (const p of players) p.bet = 0;
		s.pending = active().map((p) => p.seat);
		choose(record.buttonSeat);
		snapshot();
	};
	snapshot();
	for (const [i, a] of record.actions.entries()) {
		while (streets.indexOf(a.street) > streets.indexOf(s.street))
			advance(streets[streets.indexOf(s.street) + 1], i);
		if (a.street !== s.street) fail(i, "Street out of order");
		const p = players.find((p) => p.seat === a.seat);
		if (!p)
			throw new RuleError({
				path: `actions.${i}.seat`,
				reason: "Unknown seat",
			});
		if (a.type === "post") {
			const expected = posts[postIndex];
			if (!expected || s.street !== "preflop") fail(i, "Unexpected post");
			// Antes can be posted in any seat order.
			const idx = posts.findIndex(
				(post, j) =>
					j >= postIndex && post.kind === a.kind && post.seat === a.seat,
			);
			if (idx < 0 || expected.kind !== a.kind) fail(i, "Incorrect forced post");
			const post = posts[idx];
			if (a.amount !== Math.min(post.amount, p.stack))
				fail(i, "Incorrect forced post amount");
			[posts[idx], posts[postIndex]] = [posts[postIndex], posts[idx]];
			pay(p, a.amount, a.kind !== "ante");
			if (a.kind === "ante" && record.anteType === "bb") {
				p.contributed -= a.amount;
				bigBlindAnte += a.amount;
			}
			postIndex++;
			while (
				postIndex < posts.length &&
				players.some((p) => p.seat === posts[postIndex].seat && p.stack === 0)
			) {
				const skipped = posts[postIndex++];
				if (skipped.kind !== "ante")
					s.currentBet = Math.max(s.currentBet, skipped.amount);
				if (skipped.kind === "straddle") s.minRaise = skipped.amount;
			}
			if (a.kind !== "ante") s.currentBet = Math.max(s.currentBet, post.amount);
			if (a.kind === "straddle") s.minRaise = post.amount;
			if (postIndex === posts.length) {
				s.pending = active().map((p) => p.seat);
				choose(record.straddle ? straddle : bb);
			}
		} else {
			if (postIndex !== posts.length) fail(i, "Missing forced posts");
			if (a.seat !== s.toAct) fail(i, "Acting out of turn");
			const legal = legalActions(s).find((l) => l.type === a.type);
			if (!legal) fail(i, "Illegal action");
			if (
				"amount" in a &&
				(!legal ||
					!("min" in legal) ||
					a.amount < legal.min ||
					a.amount > legal.max)
			)
				fail(i, "Illegal amount");
			s.pending = s.pending.filter((n) => n !== p.seat);
			if (a.type === "fold") p.folded = true;
			if (a.type === "call") pay(p, a.amount, true);
			if (a.type === "bet" || a.type === "raise") {
				const increment = a.amount - s.currentBet;
				pay(p, a.amount - p.bet, true);
				if (increment >= s.minRaise) {
					s.minRaise = increment;
				}
				s.currentBet = a.amount;
				s.pending = active()
					.filter((o) => o.seat !== p.seat && o.bet < s.currentBet)
					.map((o) => o.seat);
			}
			s.actedAt[p.seat] = s.currentBet;
			choose(p.seat);
		}
		snapshot();
	}
	for (const street of streets.slice(streets.indexOf(s.street) + 1)) {
		const exists =
			street === "flop"
				? record.board.flop
				: street === "turn"
					? record.board.turn
					: record.board.river;
		if (!exists) break;
		advance(street, record.actions.length);
	}
	return states;
}
class RuleError extends Error {
	constructor(readonly detail: HandError) {
		super(detail.reason);
	}
}
export function validate(record: unknown): HandError[] {
	const errors = validateSchema(record);
	if (errors.length) return errors;
	try {
		run(record as HandRecord);
		return [];
	} catch (e) {
		if (e instanceof RuleError) return [e.detail];
		throw e;
	}
}
export function replay(record: HandRecord): State[] {
	const errors = validateSchema(record);
	if (errors.length) throw new RuleError(errors[0]);
	return run(record);
}
/** Higher rank wins. A second ranker splits each pot into two runs, first run receives the odd chip. */
export function awardPots(
	state: State,
	showdown: {
		rank: (seat: number) => number;
		secondRank?: (seat: number) => number;
		rake?: number;
	},
): Record<number, number> {
	const awards: Record<number, number> = Object.fromEntries(
		state.players.map((p) => [p.seat, 0]),
	);
	let rake = showdown.rake ?? 0;
	if (
		!Number.isSafeInteger(rake) ||
		rake < 0 ||
		rake > state.pots.reduce((a, p) => a + p.amount, 0)
	)
		throw new Error("Invalid rake");
	for (const pot of state.pots) {
		const deduction = Math.min(rake, pot.amount);
		rake -= deduction;
		const net = pot.amount - deduction;
		const distribute = (amount: number, rank: (seat: number) => number) => {
			const eligible = pot.eligible;
			if (!eligible.length) throw new Error("No eligible players");
			const ranked = eligible.map((seat) => ({
				seat,
				rank: eligible.length === 1 ? 0 : rank(seat),
			}));
			const best = Math.max(...ranked.map((p) => p.rank));
			const winners = clockwise(
				ranked.filter((p) => p.rank === best).map((p) => p.seat),
				state.buttonSeat,
			);
			for (const [i, seat] of winners.entries())
				awards[seat] +=
					Math.floor(amount / winners.length) +
					(i < amount % winners.length ? 1 : 0);
		};
		if (showdown.secondRank) {
			distribute(Math.ceil(net / 2), showdown.rank);
			distribute(Math.floor(net / 2), showdown.secondRank);
		} else distribute(net, showdown.rank);
	}
	return awards;
}
