/**
 * Minimal card encoding for the evaluator and equity code.
 *
 * Cards are written as two-character strings, rank then suit: "As", "Td", "2c".
 * Internally a card is an integer code `rank * 4 + suit`, where rank 0 is a deuce
 * and rank 12 an ace, and suit is the index in SUITS.
 */

export const RANKS = "23456789TJQKA";
export const SUITS = "cdhs";

/** A card in text form, for example "As" or "Td". */
export type CardText = string;

/** Integer code of a card, 0..51. */
export type CardCode = number;

export function parseCard(text: CardText): CardCode {
	if (typeof text !== "string" || text.length !== 2) {
		throw new Error(`Invalid card "${text}"`);
	}
	const rank = RANKS.indexOf(text[0].toUpperCase());
	const suit = SUITS.indexOf(text[1].toLowerCase());
	if (rank < 0 || suit < 0) {
		throw new Error(`Invalid card "${text}"`);
	}
	return rank * 4 + suit;
}

export function formatCard(code: CardCode): CardText {
	if (!Number.isInteger(code) || code < 0 || code > 51) {
		throw new Error(`Invalid card code ${code}`);
	}
	return RANKS[code >> 2] + SUITS[code & 3];
}

/** Parses a list of cards and throws if any card appears twice. */
export function parseCards(texts: readonly CardText[]): CardCode[] {
	const codes = texts.map(parseCard);
	const seen = new Set<number>();
	for (let i = 0; i < codes.length; i++) {
		if (seen.has(codes[i])) {
			throw new Error(`Duplicate card "${texts[i]}"`);
		}
		seen.add(codes[i]);
	}
	return codes;
}
