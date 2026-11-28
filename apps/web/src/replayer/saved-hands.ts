import { useSyncExternalStore } from "react";

/**
 * The edit tokens of the hands saved in this browser, as
 * `{ [publicId]: editToken }` in localStorage. Holding a hand's token is what
 * makes this the browser that can delete it; there are no accounts.
 */
const KEY = "hand-replayer.editTokens";
const CHANGED = "hand-replayer:edit-tokens";

function readAll(): Record<string, string> {
	try {
		const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
		if (typeof value !== "object" || value === null || Array.isArray(value))
			return {};
		return Object.fromEntries(
			Object.entries(value).filter(
				(entry): entry is [string, string] => typeof entry[1] === "string",
			),
		);
	} catch {
		// Storage can be blocked, full or hold something else under the key.
		return {};
	}
}

function writeAll(tokens: Record<string, string>) {
	try {
		localStorage.setItem(KEY, JSON.stringify(tokens));
	} catch {
		// Without storage the hand is still saved; this browser just can't
		// delete it later.
	}
	window.dispatchEvent(new Event(CHANGED));
}

export function rememberToken(publicId: string, editToken: string) {
	writeAll({ ...readAll(), [publicId]: editToken });
}

export function forgetToken(publicId: string) {
	const { [publicId]: _gone, ...rest } = readAll();
	writeAll(rest);
}

function subscribe(changed: () => void) {
	window.addEventListener(CHANGED, changed);
	// Another tab saving or deleting.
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
		() => readAll()[publicId],
		// The server never has the token: the page is drawn without Delete,
		// and the browser adds it.
		() => undefined,
	);
}
