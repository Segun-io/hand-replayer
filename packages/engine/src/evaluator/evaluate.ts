import { type CardCode, type CardText, parseCards, RANKS } from "./cards";

/**
 * Hand categories, weakest first. The index is the category's strength, so
 * `HAND_CATEGORIES[value >> 20]` names the category of an evaluated hand.
 */
export const HAND_CATEGORIES = [
	"High Card",
	"Pair",
	"Two Pair",
	"Three of a Kind",
	"Straight",
	"Flush",
	"Full House",
	"Four of a Kind",
	"Straight Flush",
] as const;

export type HandCategory = (typeof HAND_CATEGORIES)[number];

export interface HandValue {
	/** Strength of the best five cards. Higher beats lower, equal is a split. */
	value: number;
	category: HandCategory;
	/** Showdown text, for example "Two Pair, Kings and Fives". */
	name: string;
}

// A value is `category << 20` followed by five 4-bit ranks (0 = deuce .. 12 = ace),
// most significant first: the ranks that make the hand, then the kickers.
const HIGH_CARD = 0;
const PAIR = 1;
const TWO_PAIR = 2;
const TRIPS = 3;
const STRAIGHT = 4;
const FLUSH = 5;
const FULL_HOUSE = 6;
const QUADS = 7;
const STRAIGHT_FLUSH = 8;

const MASKS = 1 << 13;
const WHEEL = 0b1000000001111; // A 5 4 3 2

/** Bits set in a 13-bit rank mask. */
const POPCOUNT = new Uint8Array(MASKS);
/** Top rank of the best straight in a rank mask, or -1. */
const STRAIGHT_TOP = new Int8Array(MASKS);
/** The five highest ranks of a mask, packed as nibbles 16..0. */
const TOP_FIVE = new Int32Array(MASKS);

function highBit(mask: number): number {
	return 31 - Math.clz32(mask);
}

/** Packs the `count` highest ranks of `mask` into nibbles, starting at `shift`. */
function packTop(mask: number, count: number, shift: number): number {
	let out = 0;
	let rest = mask;
	for (let i = 0; i < count && rest !== 0; i++) {
		const bit = highBit(rest);
		out |= bit << shift;
		shift -= 4;
		rest &= ~(1 << bit);
	}
	return out;
}

for (let mask = 0; mask < MASKS; mask++) {
	let bits = 0;
	for (let r = 0; r < 13; r++) if (mask & (1 << r)) bits++;
	POPCOUNT[mask] = bits;
	let top = -1;
	for (let high = 12; high >= 4; high--) {
		const run = 0b11111 << (high - 4);
		if ((mask & run) === run) {
			top = high;
			break;
		}
	}
	if (top < 0 && (mask & WHEEL) === WHEEL) top = 3;
	STRAIGHT_TOP[mask] = top;
	TOP_FIVE[mask] = packTop(mask, 5, 16);
}

/**
 * Evaluates up to 7 distinct cards given as one 13-bit rank mask per suit.
 * This is the hot path for equity enumeration.
 */
export function evaluateSuitMasks(
	s0: number,
	s1: number,
	s2: number,
	s3: number,
): number {
	for (const mask of [s0, s1, s2, s3]) {
		if (!Number.isInteger(mask) || mask < 0 || mask >= MASKS) {
			throw new Error(`Invalid suit mask ${mask}`);
		}
	}
	// With 7 or fewer cards a flush rules out quads and a full house, so it can
	// be decided first.
	let flush = 0;
	if (POPCOUNT[s0] >= 5) flush = s0;
	else if (POPCOUNT[s1] >= 5) flush = s1;
	else if (POPCOUNT[s2] >= 5) flush = s2;
	else if (POPCOUNT[s3] >= 5) flush = s3;
	if (flush !== 0) {
		const top = STRAIGHT_TOP[flush];
		if (top >= 0) return (STRAIGHT_FLUSH << 20) | (top << 16);
		return (FLUSH << 20) | TOP_FIVE[flush];
	}

	const any = s0 | s1 | s2 | s3;
	const atLeastTwo =
		(s0 & s1) | (s0 & s2) | (s0 & s3) | (s1 & s2) | (s1 & s3) | (s2 & s3);
	if (atLeastTwo === 0) {
		const top = STRAIGHT_TOP[any];
		if (top >= 0) return (STRAIGHT << 20) | (top << 16);
		return TOP_FIVE[any];
	}

	const quads = s0 & s1 & s2 & s3;
	if (quads !== 0) {
		const rank = highBit(quads);
		return (QUADS << 20) | (rank << 16) | (highBit(any & ~(1 << rank)) << 12);
	}

	const atLeastThree =
		(s0 & s1 & s2) | (s0 & s1 & s3) | (s0 & s2 & s3) | (s1 & s2 & s3);
	const pairs = atLeastTwo & ~atLeastThree;
	if (atLeastThree !== 0) {
		const trip = highBit(atLeastThree);
		const rest = (atLeastThree & ~(1 << trip)) | pairs;
		if (rest !== 0) {
			return (FULL_HOUSE << 20) | (trip << 16) | (highBit(rest) << 12);
		}
	}

	const top = STRAIGHT_TOP[any];
	if (top >= 0) return (STRAIGHT << 20) | (top << 16);

	if (atLeastThree !== 0) {
		const trip = highBit(atLeastThree);
		return (TRIPS << 20) | (trip << 16) | packTop(any & ~(1 << trip), 2, 12);
	}

	const high = highBit(pairs);
	const restPairs = pairs & ~(1 << high);
	if (restPairs !== 0) {
		const low = highBit(restPairs);
		const kickers = any & ~(1 << high) & ~(1 << low);
		return (
			(TWO_PAIR << 20) | (high << 16) | (low << 12) | (highBit(kickers) << 8)
		);
	}
	return (PAIR << 20) | (high << 16) | packTop(any & ~(1 << high), 3, 12);
}

/** Evaluates 5 to 7 distinct card codes. */
export function evaluateCodes(codes: readonly CardCode[]): number {
	if (codes.length < 5 || codes.length > 7) {
		throw new Error(`Expected 5 to 7 cards, got ${codes.length}`);
	}
	const suits = [0, 0, 0, 0];
	for (const code of codes) {
		if (!Number.isInteger(code) || code < 0 || code > 51) {
			throw new Error(`Invalid card code ${code}`);
		}
		const bit = 1 << (code >> 2);
		if (suits[code & 3] & bit) throw new Error("Duplicate card");
		suits[code & 3] |= bit;
	}
	return evaluateSuitMasks(suits[0], suits[1], suits[2], suits[3]);
}

const RANK_NAMES = [
	"Two",
	"Three",
	"Four",
	"Five",
	"Six",
	"Seven",
	"Eight",
	"Nine",
	"Ten",
	"Jack",
	"Queen",
	"King",
	"Ace",
];
const RANK_PLURALS = [
	"Twos",
	"Threes",
	"Fours",
	"Fives",
	"Sixes",
	"Sevens",
	"Eights",
	"Nines",
	"Tens",
	"Jacks",
	"Queens",
	"Kings",
	"Aces",
];

/** Showdown text for an evaluated value, for example "Full House, Kings full of Fives". */
export function describeValue(value: number): string {
	const category = value >> 20;
	const first = (value >> 16) & 15;
	const second = (value >> 12) & 15;
	switch (category) {
		case HIGH_CARD:
			return `High Card, ${RANK_NAMES[first]}`;
		case PAIR:
			return `Pair of ${RANK_PLURALS[first]}`;
		case TWO_PAIR:
			return `Two Pair, ${RANK_PLURALS[first]} and ${RANK_PLURALS[second]}`;
		case TRIPS:
			return `Three of a Kind, ${RANK_PLURALS[first]}`;
		case STRAIGHT:
			return `Straight, ${RANK_NAMES[first]} High`;
		case FLUSH:
			return `Flush, ${RANK_NAMES[first]} High`;
		case FULL_HOUSE:
			return `Full House, ${RANK_PLURALS[first]} full of ${RANK_PLURALS[second]}`;
		case QUADS:
			return `Four of a Kind, ${RANK_PLURALS[first]}`;
		case STRAIGHT_FLUSH:
			return first === RANKS.length - 1
				? "Royal Flush"
				: `Straight Flush, ${RANK_NAMES[first]} High`;
		default:
			throw new Error(`Invalid hand value ${value}`);
	}
}

/**
 * Ranks the best five of 5 to 7 cards, for example `evaluate(["As", "Kd", ...])`.
 * Compare two hands by their `value`.
 */
export function evaluate(cards: readonly CardText[]): HandValue {
	const value = evaluateCodes(parseCards(cards));
	return {
		value,
		category: HAND_CATEGORIES[value >> 20],
		name: describeValue(value),
	};
}
