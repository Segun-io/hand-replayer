import type { HandRecord } from "./hand";
import { type PlayerState, type Pot, replay, type State } from "./rules";

export interface StackStat {
	seat: number;
	/** Chips behind, in minor units. */
	chips: number;
	bb: number;
	/** Tournament M-ratio; null in cash games. */
	m: number | null;
}
export interface PairStat {
	seats: [number, number];
	amount: number;
}
export interface FacingStat {
	/** Chips the actor must put in to call (capped at their stack). */
	toCall: number;
	/** Equity needed to call, as a percentage: call ÷ (pot + call) × 100. */
	potOdds: number;
	/**
	 * Chips added by the bet or raise being faced, as a percentage of the pot
	 * before that action. Null when the amount faced is only a forced blind.
	 */
	betPct: number | null;
}
export interface Stats {
	stacks: StackStat[];
	pot: { total: number; main: number; side: number[] };
	/** Effective stack for the player to act, or null when nobody is to act. */
	effectiveStack: number | null;
	/** Effective stack for every pair of players still in the hand. */
	effectiveStacks: PairStat[];
	/** SPR at the start of the current street, or null before it can be known. */
	spr: number | null;
	/** Set when the player to act faces a bet. */
	facing: FacingStat | null;
}

/**
 * Chips a player can still commit on this street: chips behind plus chips
 * already in front this street. At the start of a street this is the stack.
 */
const depth = (p: PlayerState) => p.stack + p.bet;
const total = (pots: Pot[]) => pots.reduce((n, p) => n + p.amount, 0);

/** Antes paid per orbit: every dealt-in player's ante, or one BB ante. */
export function antesPerOrbit(record: HandRecord): number {
	if (record.anteType === "each") return record.ante * record.seats.length;
	if (record.anteType === "bb") return record.ante;
	return 0;
}

function streetStart(state: State, states: State[]): State | undefined {
	// Preflop "starts" once the forced posts are in and someone may act.
	// Each later street starts at the snapshot that deals its cards.
	return state.street === "preflop"
		? states.find((s) => s.street === "preflop" && s.toAct !== null)
		: states.find((s) => s.street === state.street);
}

function stepIndex(state: State, states: State[]): number {
	const byRef = states.indexOf(state);
	if (byRef >= 0) return byRef;
	const key = JSON.stringify(state);
	const i = states.findIndex((s) => JSON.stringify(s) === key);
	if (i < 0) throw new Error("State is not a step of this hand");
	return i;
}

/**
 * Figures the replayer shows at one step. `states` defaults to
 * `replay(record)`; pass it to avoid replaying again for every step.
 */
export function stats(
	state: State,
	record: HandRecord,
	states: State[] = replay(record),
): Stats {
	const index = stepIndex(state, states);
	const live = state.players.filter((p) => !p.folded);
	const orbit = record.sb + record.bb + antesPerOrbit(record);
	const stacks = state.players.map((p) => ({
		seat: p.seat,
		chips: p.stack,
		bb: p.stack / record.bb,
		m: record.tournament ? p.stack / orbit : null,
	}));

	const effectiveStacks: PairStat[] = [];
	for (const [i, a] of live.entries())
		for (const b of live.slice(i + 1))
			effectiveStacks.push({
				seats: [a.seat, b.seat],
				amount: Math.min(depth(a), depth(b)),
			});

	const actor = state.players.find((p) => p.seat === state.toAct);
	const opponents = live.filter((p) => p.seat !== actor?.seat);
	const effectiveStack =
		actor && opponents.length
			? Math.min(depth(actor), Math.max(...opponents.map(depth)))
			: null;

	// SPR uses the deepest pairwise effective stack, which is the second
	// largest stack among players still in when the street began.
	const start = streetStart(state, states);
	let spr: number | null = null;
	if (start && states.indexOf(start) <= index) {
		const deep = start.players
			.filter((p) => !p.folded)
			.map(depth)
			.sort((a, b) => b - a);
		const pot = total(start.pots);
		if (deep.length >= 2 && pot > 0) spr = deep[1] / pot;
	}

	let facing: FacingStat | null = null;
	const pot = total(state.pots);
	if (actor) {
		const toCall = Math.min(state.currentBet - actor.bet, actor.stack);
		if (toCall > 0) {
			// Walk back to the step whose action raised the bet to its current
			// level. A voluntary action had someone to act before it.
			let j = index;
			while (
				j > 0 &&
				states[j - 1].street === state.street &&
				states[j - 1].currentBet === state.currentBet
			)
				j--;
			const before = states[j - 1];
			const voluntary =
				before !== undefined &&
				before.street === state.street &&
				before.toAct !== null;
			const potBefore = before ? total(before.pots) : 0;
			const added = total(states[j].pots) - potBefore;
			facing = {
				toCall,
				potOdds: (toCall / (pot + toCall)) * 100,
				betPct: voluntary && potBefore > 0 ? (added / potBefore) * 100 : null,
			};
		}
	}

	return {
		stacks,
		pot: {
			total: pot,
			main: state.pots[0]?.amount ?? 0,
			side: state.pots.slice(1).map((p) => p.amount),
		},
		effectiveStack,
		effectiveStacks,
		spr,
		facing,
	};
}

const symbols: Record<string, string> = {
	USD: "$",
	EUR: "€",
	GBP: "£",
	CAD: "C$",
	AUD: "A$",
};

/**
 * Formats an amount in minor units. In "bb" units it divides by the big
 * blind (`12.5 BB`). Otherwise it shows chips (`1,250`) or, for a currency,
 * major units with two decimals (`$3.40`, or `3.40 INR` without a symbol).
 */
export function formatAmount(
	amount: number,
	record: Pick<HandRecord, "currency" | "bb">,
	unit: "chips" | "bb" = "chips",
): string {
	const number = (n: number, digits: [number, number]) =>
		n.toLocaleString("en-US", {
			minimumFractionDigits: digits[0],
			maximumFractionDigits: digits[1],
		});
	if (unit === "bb") return `${number(amount / record.bb, [0, 2])} BB`;
	if (record.currency.toLowerCase() === "chips") return number(amount, [0, 0]);
	const sign = amount < 0 ? "-" : "";
	const value = number(Math.abs(amount) / 100, [2, 2]);
	const symbol = symbols[record.currency.toUpperCase()];
	return symbol
		? `${sign}${symbol}${value}`
		: `${sign}${value} ${record.currency}`;
}
