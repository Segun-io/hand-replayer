import type { Card, HandRecord } from "@hand-replayer/engine";
import { useSyncExternalStore } from "react";
import { handTitle } from "./hand-text";
import {
	CHANGED,
	entriesAt,
	isPublicId,
	SUMMARIES,
	subscribe,
	TOKENS,
	tokensIn,
} from "./saved-storage";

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
 *   goes at the next write. A summary may also hold `content`, a one-way
 *   hash of the record as this browser saved it (`contentOf`; issue #164),
 *   which lets the replay see that a hand about to be saved was saved here
 *   before. An older tab keeps a summary's known fields only, so a summary
 *   it writes back loses `content`, and that hand is simply not matched.
 *
 * How the two keys are read is in `saved-storage.ts`, which is all the start
 * screen loads for a browser that holds no hand.
 *
 * The edit tokens never leave this module except to the two calls that need
 * them (`hands:update` and `hands:remove`): no summary, address or log line
 * holds one.
 *
 * What the keys hold is whatever the browser has: it may have been written
 * by hand, by an extension or by another version of the app. So both are
 * read as lists of entries into `Map`s, never as objects to look a key up
 * on (an object answers `constructor` and `__proto__` for every key of that
 * name), and whatever they hold, reading gives a list and throws nothing:
 * an entry that isn't a hand's is left out, a summary that isn't one is
 * dropped, and the hands beside them are listed.
 */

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
	/**
	 * The record's content key (`contentOf`) when this browser saved it, so
	 * that saving the same record again can offer this hand's link. Missing
	 * for a hand saved before it was kept, or edited since: never matched.
	 */
	content?: string;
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
/** The form of a content key: a SHA-256, in hex. */
const CONTENT = /^[0-9a-f]{64}$/;

/**
 * The record as one text: JSON with every object's keys sorted, so the same
 * record gives the same text whatever order its keys were set in.
 */
function canonical(value: unknown): string {
	const sorted = (x: unknown): unknown =>
		Array.isArray(x)
			? x.map(sorted)
			: typeof x === "object" && x !== null
				? Object.fromEntries(
						Object.keys(x)
							.sort()
							.map((k) => [k, sorted((x as Record<string, unknown>)[k])]),
					)
				: x;
	return JSON.stringify(sorted(value));
}

/**
 * The content key of a record: the SHA-256 of the whole record as this
 * browser sends it, in its canonical text, in hex (issue #164). Two records
 * have the same key when they are the same record: a hand history pasted
 * again gives the record it gave before, so its key finds the hand saved
 * from it. It is not the engine's `fingerprint`, which the record's own
 * documentation rules out for finding the same hand twice (two records of
 * one hand can share a fingerprint, or not), and which covers only the hand
 * as played. A one-way hash, so a summary holds no hand or tournament
 * number and no name in a form anyone can read. `undefined` where the
 * browser has no `crypto.subtle` (a page not served over HTTPS or from this
 * machine): the hand is saved all the same, with no key, and never matched.
 */
export async function contentOf(
	record: HandRecord,
): Promise<string | undefined> {
	try {
		const digest = await crypto.subtle.digest(
			"SHA-256",
			new TextEncoder().encode(canonical(record)),
		);
		return [...new Uint8Array(digest)]
			.map((byte) => byte.toString(16).padStart(2, "0"))
			.join("");
	} catch {
		return undefined;
	}
}

/** A number that is a time: one a `Date` can hold (ECMAScript's limit). */
export const isTime = (value: unknown): value is number =>
	typeof value === "number" && Math.abs(value) <= 8.64e15;

/**
 * A summary as stored, or `undefined` for anything that isn't one: the one
 * door a row's words come through from storage. What it lets through can be
 * drawn as it is: a title with something in it, a time that is a date, two
 * different cards or none. A hand whose summary isn't one is listed without
 * it, and read from the server again.
 */
function asSummary(value: unknown): Summary | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const { title, cards, detail, savedAt, checkedAt, content } = value as Record<
		string,
		unknown
	>;
	if (
		typeof title !== "string" ||
		// The title as it is kept, so one cut to its length is never blank.
		title.slice(0, MAX_TITLE).trim() === "" ||
		typeof detail !== "string" ||
		!isTime(savedAt) ||
		!isTime(checkedAt)
	)
		return undefined;
	const hero =
		Array.isArray(cards) &&
		cards.length === 2 &&
		cards.every((card) => typeof card === "string" && CARD.test(card)) &&
		cards[0] !== cards[1]
			? (cards as [Card, Card])
			: undefined;
	return {
		title: title.slice(0, MAX_TITLE),
		...(hero && { cards: hero }),
		detail: detail.slice(0, 2 * MAX_TITLE),
		savedAt,
		checkedAt,
		...(typeof content === "string" && CONTENT.test(content) && { content }),
	};
}

/** The summaries under their key that are summaries, each under a public id. */
function summariesIn(text: string | null): Map<string, Summary> {
	return new Map(
		entriesAt(text).flatMap(([publicId, value]) => {
			const summary = isPublicId(publicId) ? asSummary(value) : undefined;
			return summary ? [[publicId, summary] as const] : [];
		}),
	);
}

/**
 * The saved hands in what the two keys hold, newest first: by the last time
 * each was saved, and for hands with no summary yet (so no date) by the order
 * they were saved in, after the dated ones. Whatever the keys hold, this
 * gives a list and throws nothing, and what isn't a hand's entry is left
 * out: the hands beside it are listed all the same.
 */
export function savedHandsIn(
	tokens: string | null,
	summaries: string | null,
): SavedHand[] {
	const kept = summariesIn(summaries);
	return [...tokensIn(tokens)]
		.filter(([publicId]) => isPublicId(publicId))
		.map(([publicId, editToken], position) => {
			const summary = kept.get(publicId);
			return {
				hand: { publicId, editToken, ...(summary && { summary }) } as SavedHand,
				position,
			};
		})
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

/**
 * Writes a map back under its key, as the JSON object it is read from.
 * `Object.fromEntries` defines each entry as the object's own, so a key named
 * `__proto__` is stored as a key and sets nothing.
 */
function write(store: Store, key: string, entries: Map<string, unknown>) {
	try {
		store.setItem(key, JSON.stringify(Object.fromEntries(entries)));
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
	/** This browser's token for the hand, if it holds one. */
	const token = (publicId: string): string | undefined =>
		isPublicId(publicId) ? tokens().get(publicId) : undefined;

	/** Keeps a hand's summary; summaries left without a token go. */
	const putSummary = (publicId: string, summary: Summary) => {
		const held = tokens();
		const kept = new Map(
			[...summariesIn(raw(store, SUMMARIES))].filter(([id]) => held.has(id)),
		);
		kept.set(publicId, summary);
		write(store, SUMMARIES, kept);
	};

	const summaryNow = (
		record: HandRecord,
		savedAt: number,
		content?: string,
	): Summary => ({
		...summarize(record),
		savedAt,
		checkedAt: Date.now(),
		...(content && { content }),
	});

	/** Forgets a hand: its token first, then its summary. */
	const forget = (publicId: string) => {
		const held = tokens();
		held.delete(publicId);
		write(store, TOKENS, held);
		const summaries = summariesIn(raw(store, SUMMARIES));
		summaries.delete(publicId);
		write(store, SUMMARIES, summaries);
		changed();
	};

	return {
		list: () => savedHandsIn(raw(store, TOKENS), raw(store, SUMMARIES)),
		token,

		/**
		 * The hand this browser saved last with this content key (`contentOf`),
		 * if it still holds its token: the record about to be saved was saved
		 * here before, as that hand.
		 */
		savedBefore(content: string): string | undefined {
			return savedHandsIn(raw(store, TOKENS), raw(store, SUMMARIES)).find(
				(hand) => hand.summary?.content === content,
			)?.publicId;
		},

		/**
		 * A hand this browser has just saved. The summary is written before
		 * the token, so that another tab, which hears of each write, never has
		 * the hand without its words and never asks the server for them.
		 * `content` is the record's content key, when the browser could make it.
		 */
		remember(
			publicId: string,
			editToken: string,
			record: HandRecord,
			content?: string,
		) {
			try {
				putSummary(publicId, summaryNow(record, Date.now(), content));
			} catch {
				// A record the summary can't be made from: the list reads it later.
			}
			write(store, TOKENS, tokens().set(publicId, editToken));
			changed();
		},

		/**
		 * A hand this browser has just saved again, in the editor. Its content
		 * key goes: the record is no longer the one it was saved as.
		 */
		edited(publicId: string, record: HandRecord) {
			if (token(publicId) === undefined) return;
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
		 * server. It keeps the content key it had only when `content`, the key
		 * of the record the server gave (`contentOf`), is that same key: a
		 * record edited since, in this browser or another, is no longer the
		 * one saved, and is never matched (issue #164). Nothing is kept for a
		 * hand whose token isn't here.
		 */
		heard(
			publicId: string,
			hand: { record: HandRecord; updatedAt: number } | null,
			content?: string,
		): "gone" | "kept" | "unreadable" | "not held" {
			if (token(publicId) === undefined) return "not held";
			if (hand === null) {
				forget(publicId);
				return "gone";
			}
			// A record from a newer version of the app may not read as this
			// one's does.
			if (newer(hand.record)) return "unreadable";
			const had = summariesIn(raw(store, SUMMARIES)).get(publicId)?.content;
			const kept = had !== undefined && had === content ? had : undefined;
			try {
				putSummary(publicId, summaryNow(hand.record, hand.updatedAt, kept));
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
	content?: string,
) =>
	inStorage(
		(hands) => hands.remember(publicId, editToken, record, content),
		undefined,
	);
/** The hand this browser saved last with this content key, if any. */
export const savedBefore = (content: string) =>
	inStorage((hands) => hands.savedBefore(content), undefined);
export const editedHand = (publicId: string, record: HandRecord) =>
	inStorage((hands) => hands.edited(publicId, record), undefined);
export const forgetHand = (publicId: string) =>
	inStorage((hands) => hands.forget(publicId), undefined);
export const heardOfHand = (
	publicId: string,
	hand: { record: HandRecord; updatedAt: number } | null,
	content?: string,
) =>
	inStorage(
		(hands) => hands.heard(publicId, hand, content),
		"not held" as const,
	);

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
