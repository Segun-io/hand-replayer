import type { HandRecord } from "./hand";
import type { PlayerState, Pot, State } from "./rules";

export interface StackStat {
	seat: number;
	/** Chips behind, in minor units. */
	chips: number;
	bb: number;
	/**
	 * Tournament M-ratio for the stack at the start of the hand, so it is the
	 * same at every step: stack ÷ (sb + bb + antes per orbit). Null in cash games.
	 */
	m: number | null;
}
export interface PairStat {
	seats: [number, number];
	amount: number;
}
export interface FacingStat {
	/** Chips the actor must put in to call (capped at their stack). */
	toCall: number;
	/**
	 * Equity needed to call, as a percentage: call ÷ (pot the caller can win
	 * + call) × 100. Each opponent counts only up to what the caller will
	 * have in after calling.
	 */
	potOdds: number;
	/**
	 * Size of the bet or raise being faced, as a percentage. A bet: bet ÷ pot
	 * before it. A raise: amount raised above the call ÷ pot after the raiser
	 * calls, so a pot-sized raise is 100%. Null when the amount faced is only
	 * a forced blind.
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

/**
 * Figures the replayer shows at step `index` of `states`, the array that
 * `replay(record)` returns. Replay once, then call this for each step.
 */
export function stats(
	states: State[],
	index: number,
	record: HandRecord,
): Stats {
	const state = states[index];
	if (!state) throw new RangeError(`No step ${index} in this hand`);
	const live = state.players.filter((p) => !p.folded);
	const orbit = record.sb + record.bb + antesPerOrbit(record);
	// M is quoted for the stack a player starts the hand with.
	const startStack = (seat: number) =>
		states[0].players.find((p) => p.seat === seat)?.stack ?? 0;
	const stacks = state.players.map((p) => ({
		seat: p.seat,
		chips: p.stack,
		bb: p.stack / record.bb,
		m: record.tournament ? startStack(p.seat) / orbit : null,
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
			// The caller can win from each opponent at most what the caller
			// will have in after calling; chips above that are not at stake.
			const cap = actor.contributed + toCall;
			const winnable =
				pot -
				state.players
					.filter((p) => p.seat !== actor.seat)
					.reduce((n, p) => n + Math.max(0, p.contributed - cap), 0);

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
			const raiser = before?.players.find((p) => p.seat === before.toAct);
			let betPct: number | null = null;
			if (
				raiser &&
				before.street === state.street &&
				states[j].currentBet > before.currentBet
			) {
				// Amount raised above the call ÷ the pot once the raiser has
				// called. For a plain bet the call is 0: bet ÷ pot before it.
				const potCalled = total(before.pots) + before.currentBet - raiser.bet;
				const raisedBy = states[j].currentBet - before.currentBet;
				if (potCalled > 0) betPct = (raisedBy / potCalled) * 100;
			}
			facing = {
				toCall,
				potOdds: (toCall / (winnable + toCall)) * 100,
				betPct,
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

/**
 * The signs written before an amount in these currencies. Every other dollar
 * says whose it is (`C$`, `A$`, `MX$`), so none reads as US dollars beside
 * them. Each is plain ASCII or a sign the table's bundled font has (`€`,
 * `£`): the rupee sign `₹` is not in it, so rupees are written with their
 * code, as any currency not listed here is (`3.40 INR`).
 */
const symbols: Record<string, string> = {
	USD: "$",
	EUR: "€",
	GBP: "£",
	CAD: "C$",
	AUD: "A$",
	MXN: "MX$",
	BRL: "R$",
};

/**
 * The currencies a cash game can be played in here, in the order the editor
 * offers them: the three it offered first, then the others by name. Each is
 * an ISO 4217 code with two decimals, as every amount is held: currencies
 * with no minor unit (yen, won) are left out, since `formatAmount` would
 * write them with decimals they don't have.
 */
export const CASH_CURRENCIES: readonly { code: string; name: string }[] = [
	{ code: "USD", name: "US dollars" },
	{ code: "EUR", name: "Euros" },
	{ code: "GBP", name: "Pounds" },
	{ code: "AUD", name: "Australian dollars" },
	{ code: "BRL", name: "Brazilian reais" },
	{ code: "CAD", name: "Canadian dollars" },
	{ code: "INR", name: "Indian rupees" },
	{ code: "MXN", name: "Mexican pesos" },
	{ code: "CHF", name: "Swiss francs" },
];

/**
 * How a currency is marked beside its amounts: the sign written before them
 * (`MX$`), or else the code written after them (`CHF`).
 */
export function currencyMark(currency: string): {
	text: string;
	before: boolean;
} {
	const symbol = symbols[currency.toUpperCase()];
	return symbol
		? { text: symbol, before: true }
		: { text: currency, before: false };
}

/**
 * Formats an amount in minor units. In "bb" units it divides by the big
 * blind (`12.5 BB`). Otherwise it shows chips (`1,250`) or, for a currency,
 * major units with two decimals (`$3.40`, `MX$3.40`, or `3.40 INR` for a
 * currency written with its code).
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
	if (unit === "bb") {
		const text = number(amount / record.bb, [0, 2]);
		return `${text === "-0" ? "0" : text} BB`;
	}
	if (record.currency.toLowerCase() === "chips") return number(amount, [0, 0]);
	const sign = amount < 0 ? "-" : "";
	const value = number(Math.abs(amount) / 100, [2, 2]);
	const mark = currencyMark(record.currency);
	return mark.before
		? `${sign}${mark.text}${value}`
		: `${sign}${value} ${mark.text}`;
}

/**
 * Formats a ratio from `stats` for display: `"percent"` for `potOdds` and
 * `betPct` (`33.3%`), `"ratio"` for SPR and M (`8.1`). Rounds to one decimal
 * and shows `–` for null.
 */
export function formatRatio(
	value: number | null,
	kind: "percent" | "ratio" = "ratio",
): string {
	if (value === null || !Number.isFinite(value)) return "–";
	const text = value.toLocaleString("en-US", { maximumFractionDigits: 1 });
	return `${text === "-0" ? "0" : text}${kind === "percent" ? "%" : ""}`;
}
