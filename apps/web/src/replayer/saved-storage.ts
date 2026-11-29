import { useSyncExternalStore } from "react";

/**
 * How the browser's two keys for saved hands are read (`saved-hands.ts` says
 * what they hold): their names, what counts as a hand's entry, and whether
 * this browser holds any hand at all. It imports nothing but React, so the
 * start screen can ask that last question without loading the list, the
 * delete dialog or anything else a browser with no saved hands never uses
 * (`SavedHands` in `saved-section.tsx`).
 */
export const TOKENS = "hand-replayer.editTokens";
export const SUMMARIES = "hand-replayer.savedHands";
/** The page's own event for a change it made to either key. */
export const CHANGED = "hand-replayer:edit-tokens";

/**
 * The form of a public id: 16 letters and digits, the only kind the server
 * makes and the only kind it answers for (`PUBLIC_ID` in the backend's
 * `hands.ts`). A key of any other form under either storage key is junk: no
 * hand is listed for it and no token is given for it.
 */
const PUBLIC_ID = /^[0-9A-Za-z]{16}$/;
export const isPublicId = (key: string) => PUBLIC_ID.test(key);

/**
 * The entries of the JSON object under a key; none for anything else, and
 * never a throw. Entries, never the object: what the browser stored is read
 * by its own keys alone, so a key named like something every object has
 * (`__proto__`, `constructor`, `toString`) is a key like any other, and is
 * never looked up on an object that would answer with its prototype's.
 */
export function entriesAt(text: string | null): [string, unknown][] {
	try {
		const value: unknown = JSON.parse(text ?? "{}");
		if (typeof value !== "object" || value === null || Array.isArray(value))
			return [];
		return Object.entries(value);
	} catch {
		// The key holds something that isn't JSON.
		return [];
	}
}

/**
 * Every entry under the tokens' key whose value is a string, in the order
 * stored: what an older tab keeps too. All of them are written back,
 * whatever their key, so no write here drops an entry an older tab would
 * keep; only the ones under a public id are hands (`isPublicId`).
 */
export function tokensIn(text: string | null): Map<string, string> {
	return new Map(
		entriesAt(text).filter(
			(entry): entry is [string, string] => typeof entry[1] === "string",
		),
	);
}

/** Hears of every change to what the two keys hold, here or in another tab. */
export function subscribe(changed: () => void) {
	window.addEventListener(CHANGED, changed);
	// Another tab saving, editing or deleting.
	window.addEventListener("storage", changed);
	return () => {
		window.removeEventListener(CHANGED, changed);
		window.removeEventListener("storage", changed);
	};
}

/** Whether the tokens' key holds a hand: what makes the list not empty. */
function holdsHands(): boolean {
	try {
		for (const publicId of tokensIn(localStorage.getItem(TOKENS)).keys())
			if (isPublicId(publicId)) return true;
	} catch {
		// Storage is refused: no hands.
	}
	return false;
}

/**
 * Whether this browser holds a saved hand, or `null` while that isn't known:
 * on the server, and in the browser until the page has come alive. A hand
 * saved or deleted in another tab changes it at once.
 */
export function useHoldsHands(): boolean | null {
	return useSyncExternalStore(subscribe, holdsHands, () => null);
}
