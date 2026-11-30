/**
 * How long a save waits for its answer (issue #65). Saving a new hand asks
 * Cloudflare first, and the server gives that call 10 s by itself.
 */
export const SAVE_TIME_LIMIT = 20_000;

/**
 * A new hand's edit token, made by the page (issue #129): 32 random bytes as
 * base64url, as the server makes them when none is sent. `hands:create`
 * gives the hand this token and keeps only its SHA-256, and takes it as the
 * save's key too: the same save sent again with it gets the hand the first
 * one made, not a second copy.
 */
export function newEditToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");
}

/** The browser is offline, so the save wasn't sent: nothing was saved. */
export class SaveNotSent extends Error {
	constructor() {
		super("The browser is offline; the save wasn't sent.");
		this.name = "SaveNotSent";
	}
}

/**
 * No answer came: the time limit ran out, or the connection failed. The save
 * may have reached the server and been saved.
 */
export class SaveUnanswered extends Error {
	constructor() {
		super("No answer came to the save.");
		this.name = "SaveUnanswered";
	}
}

/**
 * Sends a save, unless the browser says it is offline, and waits at most
 * `limit` for the answer. `send` gets a signal that aborts at the limit.
 * Throws `SaveNotSent`, or `SaveUnanswered` at the limit or when the request
 * failed on the way (a fetch's `TypeError`). The server's own refusals, and
 * any other error, are thrown as they are.
 */
export async function sendSave<T>(
	send: (signal: AbortSignal) => Promise<T>,
	limit = SAVE_TIME_LIMIT,
): Promise<T> {
	if (navigator.onLine === false) throw new SaveNotSent();
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const answer = send(controller.signal).catch((error: unknown) => {
		throw error instanceof TypeError || controller.signal.aborted
			? new SaveUnanswered()
			: error;
	});
	// After the limit the answer is no longer waited for. Its failure, if it
	// comes then, is no one's to report, and is handled: the race below holds
	// `answer`, and a promise a race holds is never an unhandled rejection
	// (#98's review, N7).
	try {
		return await Promise.race([
			answer,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					controller.abort();
					reject(new SaveUnanswered());
				}, limit);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}
