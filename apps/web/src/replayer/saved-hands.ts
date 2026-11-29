import type { Card, HandRecord } from "@hand-replayer/engine";
import { useSyncExternalStore } from "react";
import { handTitle } from "./hand-text";

/**
 * What this browser keeps about the hands it saved, in localStorage, under
 * two keys. There are no accounts: holding a hand's edit token is what makes
 * this the browser that can edit and delete it.
 *
 * - `hand-replayer.editTokens`: `{ [publicId]: editToken }`. This is the
 *   shape the app has always written, and it stays exactly that: a tab still
 *   running an older version of the app reads it, and writes it back whole
 *   keeping only the entries whose value is a string, so anything else put
 *   in it would be lost there, tokens and all.
 * - `hand-replayer.savedHands`: `{ [publicId]: Summary }` (issue #102), the
 *   words the start screen's list shows for each hand, so that drawing the
 *   list asks the server nothing. A summary is only a copy of what the server
 *   has: one that is missing or unreadable is read again with `hands:get`. An
 *   older tab never touches this key. A summary with no token beside it is
 *   left over from a hand an older tab deleted: it is never shown, and it
 *   goes at the next write.
 *
 * The edit tokens never leave this module except to the two calls that need
 * them (`hands:update` and `hands:remove`): no summary, address or log line
 * holds one.
 */
const TOKENS = "hand-replayer.editTokens";
const SUMMARIES = "hand-replayer.savedHands";
const CHANGED = "hand-replayer:edit-tokens";

/** The storage this module needs; the tests give it one of their own. */
export type Store = Pick<Storage, "getItem" | "setItem">;

/** What a row of the start screen's list says about a hand. */
export interface Summary {
	/** What stands for the hand's title: the stakes, or a tournament's name. */
	title: string;
	/** The hero's two cards, when the hand has them. */
	cards?: [Card, Card];
	/** Site, level, blinds, players: no name and no number of the hand. */
	detail: string;
	/** When the hand was last saved (made or edited), in milliseconds. */
	savedAt: number;
	/** When the server last had the hand: a save here, or a `hands:get`. */
	checkedAt: number;
}

/** A hand this browser saved: its address, its key, and its row's words. */
export interface SavedHand {
	publicId: string;
	editToken: string;
	/** Missing for a hand saved before summaries were kept, until it is read. */
	summary?: Summary;
}

/** The longest title kept: a tournament's name is typed by the visitor. */
const MAX_TITLE = 80;
const CARD = /^[2-9TJQKA][shdc]$/;

/** JSON under a key, as an object; `{}` for anything else, and never a throw. */
function objectAt(text: string | null): Record<string, unknown> {
	try {
		const value: unknown = JSON.parse(text ?? "{}");
		if (typeof value !== "object" || value === null || Array.isArray(value))
			return {};
		return value as Record<string, unknown>;
	} catch {
		// The key holds something that isn't JSON.
		return {};
	}
}

function tokensIn(text: string | null): Record<string, string> {
	return Object.fromEntries(
		Object.entries(objectAt(text)).filter(
			(entry): entry is [string, string] => typeof entry[1] === "string",
		),
	);
}

/** A summary as stored, or `undefined` for anything that isn't one. */
function asSummary(value: unknown): Summary | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const { title, cards, detail, savedAt, checkedAt } = value as Record<
		string,
		unknown
	>;
	if (
		typeof title !== "string" ||
		typeof detail !== "string" ||
		typeof savedAt !== "number" ||
		!Number.isFinite(savedAt) ||
		typeof checkedAt !== "number" ||
		!Number.isFinite(checkedAt)
	)
		return undefined;
	const hero =
		Array.isArray(cards) &&
		cards.length === 2 &&
		cards.every((card) => typeof card === "string" && CARD.test(card))
			? (cards as [Card, Card])
			: undefined;
	return {
		title: title.slice(0, MAX_TITLE),
		...(hero && { cards: hero }),
		detail: detail.slice(0, 2 * MAX_TITLE),
		savedAt,
		checkedAt,
	};
}

function summariesIn(text: string | null): Record<string, Summary> {
	return Object.fromEntries(
		Object.entries(objectAt(text)).flatMap(([publicId, value]) => {
			const summary = asSummary(value);
			return summary ? [[publicId, summary] as const] : [];
		}),
	);
}

/**
 * The saved hands in what the two keys hold, newest first: by the last time
 * each was saved, and for hands with no summary yet (so no date) by the order
 * they were saved in, after the dated ones. Whatever the keys hold, this
 * gives a list and throws nothing.
 */
export function savedHandsIn(
	tokens: string | null,
	summaries: string | null,
): SavedHand[] {
	const kept = summariesIn(summaries);
	return Object.entries(tokensIn(tokens))
		.map(([publicId, editToken], position) => ({
			hand: {
				publicId,
				editToken,
				...(kept[publicId] && { summary: kept[publicId] }),
			} as SavedHand,
			position,
		}))
		.sort(
			(a, b) =>
				(b.hand.summary?.savedAt ?? Number.NEGATIVE_INFINITY) -
					(a.hand.summary?.savedAt ?? Number.NEGATIVE_INFINITY) ||
				b.position - a.position,
		)
		.map(({ hand }) => hand);
}

/** What a key holds, or `null` where the browser refuses storage. */
function raw(store: Store, key: string): string | null {
	try {
		return store.getItem(key);
	} catch {
		return null;
	}
}

function write(store: Store, key: string, value: unknown) {
	try {
		store.setItem(key, JSON.stringify(value));
	} catch {
		// Without storage the hand is still saved; this browser just can't
		// list, edit or delete it later.
	}
}

/**
 * The words for a hand's row, from its record: the title, the hero's cards
 * and the replay's own detail line as it is with names hidden. It holds no
 * player's name, no hand number and no tournament number (docs/design/
 * replayer.md, "What a row never shows"). The amounts are written by the
 * engine's formatter, through `handTitle`.
 */
export function summarize(
	record: HandRecord,
): Pick<Summary, "title" | "cards" | "detail"> {
	const hidden = handTitle(record, true);
	const cards = record.seats.find((s) => s.seat === record.heroSeat)?.cards;
	const name = record.tournament?.name.trim().slice(0, MAX_TITLE);
	return {
		title: name || hidden.title,
		...(cards && { cards: [cards[0], cards[1]] }),
		detail: hidden.detail,
	};
}

/**
 * The record version this build of the page reads. The engine exports no
 * constant for it; typing it as the record's version makes the type check
 * fail here when the engine moves on.
 */
const RECORD_VERSION: HandRecord["version"] = 2;
/** Whether the record was saved by a newer version than this page reads. */
export const newer = (record: HandRecord) =>
	typeof record.version === "number" && record.version > RECORD_VERSION;

/** The same functions over a given storage, so the tests can run them. */
export function savedHandsOf(store: Store, changed: () => void = () => {}) {
	const tokens = () => tokensIn(raw(store, TOKENS));

	/** Keeps a hand's summary; summaries left without a token go. */
	const putSummary = (publicId: string, summary: Summary) => {
		const held = tokens();
		const kept = Object.entries(summariesIn(raw(store, SUMMARIES))).filter(
			([id]) => Object.hasOwn(held, id),
		);
		write(store, SUMMARIES, {
			...Object.fromEntries(kept),
			[publicId]: summary,
		});
	};

	const summaryNow = (record: HandRecord, savedAt: number): Summary => ({
		...summarize(record),
		savedAt,
		checkedAt: Date.now(),
	});

	/** Forgets a hand: its token first, then its summary. */
	const forget = (publicId: string) => {
		const { [publicId]: _gone, ...rest } = tokens();
		write(store, TOKENS, rest);
		const { [publicId]: _summary, ...summaries } = summariesIn(
			raw(store, SUMMARIES),
		);
		write(store, SUMMARIES, summaries);
		changed();
	};

	return {
		list: () => savedHandsIn(raw(store, TOKENS), raw(store, SUMMARIES)),
		token: (publicId: string): string | undefined => tokens()[publicId],

		/**
		 * A hand this browser has just saved. The summary is written before
		 * the token, so that another tab, which hears of each write, never has
		 * the hand without its words and never asks the server for them.
		 */
		remember(publicId: string, editToken: string, record: HandRecord) {
			try {
				putSummary(publicId, summaryNow(record, Date.now()));
			} catch {
				// A record the summary can't be made from: the list reads it later.
			}
			write(store, TOKENS, { ...tokens(), [publicId]: editToken });
			changed();
		},

		/** A hand this browser has just saved again, in the editor. */
		edited(publicId: string, record: HandRecord) {
			if (tokens()[publicId] === undefined) return;
			try {
				putSummary(publicId, summaryNow(record, Date.now()));
			} catch {
				return;
			}
			changed();
		},

		forget,

		/**
		 * What the server said about a hand this browser saved: `hands:get`'s
		 * answer. `null` is the server saying there is no such hand, and only
		 * that forgets it. A hand it has gives the summary, dated by the
		 * server. Nothing is kept for a hand whose token isn't here.
		 */
		heard(
			publicId: string,
			hand: { record: HandRecord; updatedAt: number } | null,
		): "gone" | "kept" | "unreadable" | "not held" {
			if (tokens()[publicId] === undefined) return "not held";
			if (hand === null) {
				forget(publicId);
				return "gone";
			}
			// A record from a newer version of the app may not read as this
			// one's does.
			if (newer(hand.record)) return "unreadable";
			try {
				putSummary(publicId, summaryNow(hand.record, hand.updatedAt));
			} catch {
				return "unreadable";
			}
			changed();
			return "kept";
		},
	};
}

const saved = () =>
	savedHandsOf(localStorage, () => window.dispatchEvent(new Event(CHANGED)));

/**
 * `localStorage` itself can throw where the browser refuses storage (reading
 * the property, not only its methods), so every use of it goes through here.
 */
function inStorage<T>(run: (hands: ReturnType<typeof saved>) => T, or: T): T {
	try {
		return run(saved());
	} catch {
		return or;
	}
}

export const rememberHand = (
	publicId: string,
	editToken: string,
	record: HandRecord,
) =>
	inStorage((hands) => hands.remember(publicId, editToken, record), undefined);
export const editedHand = (publicId: string, record: HandRecord) =>
	inStorage((hands) => hands.edited(publicId, record), undefined);
export const forgetHand = (publicId: string) =>
	inStorage((hands) => hands.forget(publicId), undefined);
export const heardOfHand = (
	publicId: string,
	hand: { record: HandRecord; updatedAt: number } | null,
) => inStorage((hands) => hands.heard(publicId, hand), "not held" as const);

function subscribe(changed: () => void) {
	window.addEventListener(CHANGED, changed);
	// Another tab saving, editing or deleting.
	window.addEventListener("storage", changed);
	return () => {
		window.removeEventListener(CHANGED, changed);
		window.removeEventListener("storage", changed);
	};
}

/** This browser's edit token for the hand, if it saved it. */
export function useEditToken(publicId: string): string | undefined {
	return useSyncExternalStore(
		subscribe,
		() => inStorage((hands) => hands.token(publicId), undefined),
		// The server never has the token: the page is drawn without Delete,
		// and the browser adds it.
		() => undefined,
	);
}

// The list as last read, kept while the two keys hold the same text: a
// snapshot has to be the same object until something changes.
let last:
	| { tokens: string | null; summaries: string | null; hands: SavedHand[] }
	| undefined;
const EMPTY: SavedHand[] = [];

function listNow(): SavedHand[] {
	let tokens: string | null;
	let summaries: string | null;
	try {
		tokens = localStorage.getItem(TOKENS);
		summaries = localStorage.getItem(SUMMARIES);
	} catch {
		// Storage is refused: the empty list.
		return EMPTY;
	}
	if (last?.tokens !== tokens || last.summaries !== summaries) {
		const hands = savedHandsIn(tokens, summaries);
		last = { tokens, summaries, hands: hands.length ? hands : EMPTY };
	}
	return last.hands;
}

/**
 * The hands this browser saved, newest first, or `null` while that isn't
 * known: on the server, and in the browser until the page has come alive.
 * A hand saved, edited or deleted in another tab changes it at once.
 */
export function useSavedHands(): SavedHand[] | null {
	return useSyncExternalStore(subscribe, listNow, () => null);
}
