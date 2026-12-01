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
	/** Includes live street bets; do not add bet amounts again. */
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
/**
 * A copy of a state that shares no object or array with it, so the states a
 * replay returns don't change as it goes on. Written out field by field: the
 * engine copies the state after every action and street, and
 * `structuredClone` was more than half the time of checking a record (issue
 * #139). Every field is named, so a new required field of a state, a player
 * or a pot fails the type check here until it is copied, and `rules.test.ts`
 * checks that no two states a replay returns share an object or array.
 */
function copyState(s: State): State {
	return {
		players: s.players.map((p) => ({
			seat: p.seat,
			stack: p.stack,
			bet: p.bet,
			contributed: p.contributed,
			folded: p.folded,
			allIn: p.allIn,
		})),
		pots: s.pots.map((p) => ({ amount: p.amount, eligible: [...p.eligible] })),
		street: s.street,
		board: [...s.board],
		toAct: s.toAct,
		buttonSeat: s.buttonSeat,
		bb: s.bb,
		currentBet: s.currentBet,
		minRaise: s.minRaise,
		actedAt: { ...s.actedAt },
		pending: [...s.pending],
	};
}
function clockwise(seats: number[], after: number): number[] {
	return [...seats]
		.sort((a, b) => a - b)
		.filter((n) => n > after)
		.concat([...seats].sort((a, b) => a - b).filter((n) => n <= after));
}
// A folded all-in player's stake closes a pot, as PokerStars writes it, even
// when the same players can win the next pot, but only while two or more
// players are left in the hand. Once one player is left, every pot goes to
// them and PokerStars writes a single pot. A stake of 0 means it all went in
// as dead money, which then stays a pot of its own.
function closesAt(players: PlayerState[], level: number): boolean {
	return (
		players.filter((p) => !p.folded).length > 1 &&
		players.some((p) => p.folded && p.allIn && p.contributed === level)
	);
}
function pots(players: PlayerState[], open: boolean): Pot[] {
	const levels = [
		...new Set(players.map((p) => p.contributed).filter((n) => n > 0)),
	].sort((a, b) => a - b);
	// Once the betting is over, chips that folded players put in above the
	// most any player still in put in are dead money, for the one player still
	// in with chips behind, who could have matched them (#47). `settle` in
	// `run` has already given back what was above that player's whole stack,
	// or above every player still in when all of them are all in.
	const top = Math.max(
		0,
		...players.filter((p) => !p.folded).map((p) => p.contributed),
	);
	let previous = 0;
	const result: Pot[] = [];
	for (const level of levels) {
		const contributors = players.filter((p) => p.contributed >= level);
		const eligible = players
			.filter(
				(p) =>
					!p.folded &&
					(p.contributed >= level || ((open || level > top) && !p.allIn)),
			)
			.map((p) => p.seat);
		const amount = (level - previous) * contributors.length;
		const last = result.at(-1);
		if (
			last &&
			!closesAt(players, previous) &&
			last.eligible.join() === eligible.join()
		)
			last.amount += amount;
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
		: [{ type: "check" }, { type: "fold" }];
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
	// The first recorded BB is the positional blind; subsequent BB posts or explicit extraBb posts are
	// extra live cash-game posts. Dead portions are separate "dead" actions.
	const firstAction = record.actions.findIndex((a) => a.type !== "post");
	const posts = record.actions
		.slice(0, firstAction < 0 ? record.actions.length : firstAction)
		.filter((a) => a.type === "post");
	const bbPost = posts.find((a) => a.kind === "bb");
	const straddles = posts.filter((a) => a.kind === "straddle");
	const straddlePost = straddles[0];
	// A blind can be absent when a preceding ante consumed the entire stack.
	const seats = clockwise(
		players.map((p) => p.seat),
		record.buttonSeat,
	);
	// Clockwise from the button (even an empty one), the first two dealt-in
	// seats are SB and BB; heads-up the button is SB and the other seat BB.
	// Without an SB post (dead SB), the BB is the first dealt-in seat, or the
	// second only when an ante took the first seat's whole stack so it
	// could not post. Heads-up still uses the non-button BB. Extra live/dead
	// posts belong to other seats, not to a blind or straddle poster.
	//
	// Straddles follow GGPoker, which deals them from any seat, the blinds and
	// the button included, and lets players re-straddle (#42). Any seat may
	// straddle once there is a big blind, except heads-up. A post is the chips
	// it adds, so a seat that straddles again, or straddles on top of its
	// blind, adds the difference. The first straddle brings the seat's bet to
	// the record's `straddle`, or puts the seat all in for less but above the
	// big blind (the seat after the big blind may still go all in for less
	// than that, as before #42). Each later straddle doubles the bet to call,
	// or puts the seat all in for more than the bet to call. Either way the
	// bet to call becomes the doubled level or the straddler's bet, whichever
	// is higher: a re-straddle all in for less than its level still raises
	// the bet to call to the level, as a short big blind leaves it at the big
	// blind. Preflop action starts on the seat after the last straddler, who
	// acts last.
	const sbPost = posts.find((a) => a.kind === "sb");
	const headsUp = players.length === 2;
	const sbSeat = headsUp ? record.buttonSeat : seats[0];
	const inferredBb = clockwise(seats, sbSeat)[0];
	const exhaustedBb = posts.some(
		(a) =>
			a.kind === "ante" &&
			a.seat === inferredBb &&
			a.amount === record.seats.find((p) => p.seat === inferredBb)?.stack,
	);
	const bb = bbPost?.seat ?? (exhaustedBb ? inferredBb : undefined);
	const exhaustedSb = posts.some(
		(a) =>
			a.kind === "ante" &&
			a.seat === seats[0] &&
			a.amount === record.seats.find((p) => p.seat === seats[0])?.stack,
	);
	const seenPosts = new Set<string>();
	const blindSeats = new Set([
		sbPost?.seat,
		bb,
		...straddles.map((a) => a.seat),
	]);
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
	let deadMoney = 0;
	let postsComplete = false;
	// The turn passes clockwise from this seat; it is the last seat to act.
	let lastSeat = record.buttonSeat;
	const acted = new Set<number>();
	const active = () => players.filter((p) => !p.folded && !p.allIn);
	// The uncalled part of the largest bet goes back to the player still in
	// who made it. A folded player's chips are dead money and stay in, for the
	// players still in (#47); only `settle` gives any of them back.
	const refund = () => {
		const sorted = [...players].sort((a, b) => b.bet - a.bet);
		const excess = sorted[0].bet - sorted[1].bet;
		const p = sorted[0];
		if (excess > 0 && !p.folded) {
			p.bet -= excess;
			p.contributed -= excess;
			p.stack += excess;
			p.allIn = false;
		}
		if (active().length <= 1) settle();
	};
	// A player can win from each other player, folded ones included, at most
	// what they could have put in: what they put in plus what they have
	// behind, which is just what they put in once they are all in. While two
	// or more players can bet, the betting goes on until each has matched
	// every bet, so nothing can be above that. Once no more than one can, a
	// folded player's chips above the most any player still in could have put
	// in can be won by nobody, and they go back to the folded player who put
	// them in. In the issue's record, seat 7 with 5 in and 1 behind can win 6
	// of seat 1's folded 10, and seat 1 gets 4 back; with 5 behind or more, it
	// can win all 10. Two extra big blinds that fold to blinds all in for
	// less get back what they put in above the bigger blind. Dead money is not
	// part of a stake and stays in.
	const settle = () => {
		const most = Math.max(
			0,
			...players.filter((p) => !p.folded).map((p) => p.contributed + p.stack),
		);
		for (const p of players) {
			const excess = p.contributed - most;
			if (!p.folded || excess <= 0) continue;
			p.bet = Math.max(0, p.bet - excess);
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
		// With one player left who can bet, the bet to call is the most a
		// player still in has bet: a folded player's bet is no longer a bet, so
		// a player who covers everyone still in has nothing to call, and the
		// betting is over (#47).
		if (active().length === 1) {
			s.currentBet = Math.max(
				...players.filter((p) => !p.folded).map((p) => p.bet),
			);
			s.pending = s.pending.filter((n) =>
				players.some((p) => p.seat === n && p.bet < s.currentBet),
			);
		}
		s.toAct = clockwise(s.pending, after)[0] ?? null;
		if (s.toAct === null) refund();
	};
	const snapshot = () => {
		s.pots = pots(players, !postsComplete || s.toAct !== null);
		if (deadMoney > 0) {
			const eligible = players.filter((p) => !p.folded).map((p) => p.seat);
			if (
				!closesAt(players, 0) &&
				s.pots[0]?.eligible.join() === eligible.join()
			)
				s.pots[0].amount += deadMoney;
			else s.pots.unshift({ amount: deadMoney, eligible });
		}
		states.push(copyState(s));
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
		if (s.toAct !== null || !postsComplete)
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
			if (postsComplete || s.street !== "preflop") fail(i, "Unexpected post");
			const key = `${a.seat}:${a.kind}`;
			if (seenPosts.has(key) && a.kind !== "straddle")
				fail(i, "Duplicate forced post");
			seenPosts.add(key);
			const nominal =
				a.kind === "ante"
					? record.ante
					: a.kind === "sb"
						? record.sb
						: a.kind === "straddle"
							? a === straddlePost
								? (record.straddle ?? 0)
								: 2 * s.currentBet
							: record.bb;
			if (
				a.kind === "ante" &&
				(record.anteType === "none" ||
					(record.anteType === "bb" && a.seat !== bb))
			)
				fail(i, "Incorrect forced post");
			if (
				a.kind === "sb" &&
				posts.some((other) => other !== a && other.kind === "sb")
			)
				fail(i, "Incorrect forced post");
			if (a.kind === "sb" && (a.seat !== sbSeat || !seats.includes(sbSeat)))
				fail(i, "Incorrect small blind position");
			if (
				a === bbPost &&
				(headsUp || sbPost
					? a.seat !== inferredBb
					: a.seat !== (exhaustedSb ? inferredBb : seats[0]))
			)
				fail(i, "Incorrect big blind position");
			if (a.kind === "straddle" && (bb === undefined || headsUp))
				fail(i, "Incorrect straddle position");
			if (
				(a.kind === "extraBb" ||
					a.kind === "dead" ||
					(a.kind === "bb" && a !== bbPost)) &&
				blindSeats.has(a.seat)
			)
				fail(i, "Extra post on forced blind or straddle seat");
			if (
				(a.kind === "extraBb" || (a.kind === "bb" && a !== bbPost)) &&
				p.bet !== 0
			)
				fail(i, "Duplicate live extra blind");
			// A short BB may have either the ante or blind prioritized by the
			// source. Validate the combined debit rather than the textual order.
			const shared =
				record.anteType === "bb" &&
				a.seat === bb &&
				(a.kind === "ante" || a.kind === "bb");
			if (a.kind === "straddle") {
				// A straddle always owes something: before the first one a seat's
				// bet is at most the big blind, below the record's straddle, and
				// no bet is above the bet to call. In a record with no straddle the
				// level is 0, and the post (always more than 0) is refused here.
				const owed = nominal - p.bet;
				// A straddle is a blind raise: it must leave the seat's bet above
				// the bet to call before it, which is the big blind for the first
				// straddle and the bet to call so far for a later one. A seat all in
				// for no more than that raises nothing, so it has no straddle to
				// post. A site has no straddle to offer it: the seat acts in its turn
				// and calls all in for less there, like any short stack. Read as a
				// straddle, such a post is a short call made out of turn: it moves
				// the action past a seat that never raised and sets the price for
				// the table at the straddle level. So it is refused. (Before #47 it
				// could also leave a pot nobody can win; since #47 no record can,
				// so that is no longer a reason.) The one exception is
				// the seat after the big blind, the only seat that could straddle
				// before #42: it may still straddle all in for less than the big
				// blind, as on main. #47 keeps that: the blinds' chips above such a
				// straddle go to the player still in who could have matched them,
				// up to their whole stack, and the rest back to the blinds (see
				// `settle`), so its pots can all be won.
				const mainStraddleSeat =
					a.seat === clockwise(seats, bb as number)[0] &&
					a.seat !== bb &&
					a.seat !== sbPost?.seat;
				if (
					a === straddlePost
						? a.amount !== Math.min(owed, p.stack) ||
							(!mainStraddleSeat && p.bet + a.amount <= record.bb)
						: a.amount > p.stack ||
							(a.amount !== owed && a.amount !== p.stack) ||
							p.bet + a.amount <= s.currentBet
				)
					fail(i, "Incorrect forced post amount");
			} else if (
				a.amount > Math.min(nominal, p.stack) ||
				(!shared &&
					a.amount !== Math.min(nominal, p.stack) &&
					!(a.kind === "dead" && a.amount === Math.min(record.sb, p.stack)))
			)
				fail(i, "Incorrect forced post amount");
			pay(p, a.amount, a.kind !== "ante" && a.kind !== "dead");
			if (
				a.kind === "dead" ||
				(a.kind === "ante" && record.anteType === "bb")
			) {
				p.contributed -= a.amount;
				deadMoney += a.amount;
			}
			if (a.kind === "bb" || a.kind === "extraBb")
				s.currentBet = Math.max(s.currentBet, nominal);
			// A straddle plays as the big blind: the minimum raise is to twice it.
			if (a.kind === "straddle") {
				s.currentBet = Math.max(s.currentBet, nominal, p.bet);
				s.minRaise = s.currentBet;
			}
			postIndex++;
			if (postIndex === posts.length && bb !== undefined) {
				const requiredAntes =
					record.ante > 0
						? record.anteType === "each"
							? players
							: record.anteType === "bb"
								? players.filter((p) => p.seat === bb)
								: []
						: [];
				postsComplete =
					requiredAntes.every(
						(p) =>
							seenPosts.has(`${p.seat}:ante`) ||
							(record.anteType === "bb" && p.allIn),
					) &&
					(!record.straddle || !!straddlePost);
				if (record.anteType === "bb") {
					const starting = record.seats.find((p) => p.seat === bb)?.stack ?? 0;
					const paidAnte =
						posts.find((p) => p.seat === bb && p.kind === "ante")?.amount ?? 0;
					const paidBlind = bbPost?.amount ?? 0;
					const blindFirst = Math.min(starting, record.bb);
					const anteFirst = Math.min(starting, record.ante);
					if (
						!(
							paidBlind === blindFirst &&
							paidAnte === Math.min(record.ante, starting - blindFirst)
						) &&
						!(
							paidAnte === anteFirst &&
							paidBlind === Math.min(record.bb, starting - anteFirst)
						)
					)
						fail(i, "Incorrect forced post amount");
				}
				if (postsComplete) {
					s.currentBet = Math.max(s.currentBet, record.bb);
					s.pending = active().map((p) => p.seat);
					lastSeat = straddles.at(-1)?.seat ?? bb;
					choose(lastSeat);
				}
			}
		} else if (
			// PokerStars writes a tournament player who is sitting out as folding
			// when the turn passes their seat, even when a forced post put them all
			// in. That fold puts no chips in and moves no turn: it only gives up the
			// player's claim to the pots. A fold by any other all-in player, or out
			// of that turn order, is still refused below. So is a fold that leaves
			// a pot nobody can win: another player still in must have put in at
			// least as much as the folder.
			a.type === "fold" &&
			postsComplete &&
			s.street === "preflop" &&
			p.allIn &&
			!p.folded &&
			!acted.has(p.seat) &&
			players.some(
				(o) => o !== p && !o.folded && o.contributed >= p.contributed,
			) &&
			(() => {
				const order = clockwise(
					players.map((o) => o.seat),
					lastSeat,
				);
				const until =
					s.toAct === null ? order.length - 1 : order.indexOf(s.toAct);
				return order.indexOf(p.seat) < until;
			})()
		) {
			p.folded = true;
		} else {
			if (!postsComplete) fail(i, "Missing forced posts");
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
			acted.add(p.seat);
			lastSeat = p.seat;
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
	// A fold puts no chips in, so an amount on one means nothing. `run` refused
	// one on every fold but the all-in sitting-out fold from #40, and `main`
	// accepted it there, so a saved hand may hold one. Only `validate` refuses
	// it, which keeps new records clean, and `replay` (and so the saved-hand
	// pages) still reads a stored one (review of #68, R3). The error goes at
	// the first action that has a problem, as `run`'s do.
	const actions = (record as HandRecord).actions;
	const fold = actions.findIndex((a) => a.type === "fold" && "amount" in a);
	const strayAmount: HandError = {
		path: `actions.${fold}`,
		reason: "A fold cannot have an amount",
	};
	try {
		run(record as HandRecord);
		return fold < 0 ? [] : [strayAmount];
	} catch (e) {
		if (!(e instanceof RuleError)) throw e;
		// `run` names `actions.N`, or `actions.N.seat` for an unknown seat,
		// which it checked before a fold's amount.
		const at = /^actions\.(\d+)(\.seat)?$/.exec(e.detail.path);
		const index = at ? Number(at[1]) : -1;
		return fold >= 0 && (fold < index || (fold === index && !at?.[2]))
			? [strayAmount]
			: [e.detail];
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
