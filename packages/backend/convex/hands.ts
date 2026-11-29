import type {
	Action,
	Board,
	Deduction,
	HandRecord,
	Seat,
} from "@hand-replayer/engine";
import { migrate, validate } from "@hand-replayer/engine";
import { positionNames } from "@hand-replayer/table/positions";
import type { RegisteredAction } from "convex/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
	action,
	internalMutation,
	type MutationCtx,
	mutation,
	query,
} from "./_generated/server";

/**
 * Saved hands, without accounts. `create` gives the saver a public id, which
 * is the hand's address, and an edit token, which is kept only as a SHA-256:
 * made here and returned once, or made by the page and sent with the save
 * (issue #129). Every argument here comes from anyone on the internet.
 */

// The guard. Anyone on the internet can save, so these three numbers bound
// what they can store. The owner set them on issue #51; change them there
// first. They count only what this app stores as record JSON: they are not
// Convex's own storage or billing, which also counts each document's other
// fields, and prices each index as another copy of the table.

/**
 * The largest record kept: 64 KiB of UTF-8 JSON, raw text included, measured
 * both as sent and as stored (after `migrate()`, which can make an older
 * record larger). The issue said 256 KB; the largest real hand in the repo
 * is 4.9 KB, so 64 KiB leaves room for any real hand.
 */
export const MAX_RECORD_BYTES = 64 * 1024;
/**
 * Saves (creates and updates, valid or not) across the whole deployment in
 * one clock hour (UTC). Past it, saving waits for the next hour; links still
 * work.
 */
export const MAX_SAVES_PER_HOUR = 300;
/**
 * All saved records together: 200 MiB (209,715,200 bytes) of UTF-8 JSON.
 * It doesn't clear by itself; only deleting hands gives bytes back.
 */
export const MAX_TOTAL_BYTES = 200 * 1024 * 1024;

const HOUR = 60 * 60 * 1000;
/** How many schema or rule errors a message names. */
const ERRORS_SHOWN = 5;
/**
 * The most actions a saved hand may have. A real hand of No-Limit Hold'em has
 * a few dozen; this bounds the engine's replay of a record that is under the
 * size limit but made of nothing else.
 */
export const MAX_ACTIONS = 1000;
const PUBLIC_ID_LENGTH = 16;
const PUBLIC_ID = /^[0-9A-Za-z]{16}$/;
/** An edit token is 32 random bytes as base64url: 43 characters. */
const EDIT_TOKEN = /^[0-9A-Za-z_-]{43}$/;
const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** What `update` and `remove` say for an unknown id and a wrong token alike. */
const NO_SUCH_HAND = "No saved hand has that id and edit token.";

type Failure = {
	code: "too_large" | "invalid" | "busy" | "full" | "token_used";
	message: string;
};

/** What `create` and `update` say once this hour's saves are used up. */
export const BUSY: Failure = {
	code: "busy",
	message:
		"Saving is paused because many hands were saved this hour. It starts again within the hour.",
};
/**
 * What they say once the total is reached. Waiting doesn't help: it lasts
 * until hands are deleted, so the message doesn't say to try again.
 */
export const FULL: Failure = {
	code: "full",
	message:
		"Saving is paused because the space for saved hands is full. Hands already saved, and their links, still work.",
};

class Rejected extends Error {
	constructor(readonly failure: Failure) {
		super(failure.message);
	}
}

function reject(code: Failure["code"], message: string): never {
	throw new Rejected({ code, message });
}

/** At most a few problems, each cut to 80 characters: the message stays small. */
function problems(messages: string[]) {
	return messages
		.slice(0, ERRORS_SHOWN)
		.map((m) => (m.length > 80 ? `${m.slice(0, 79)}…` : m))
		.join("; ");
}

const bytesOf = (json: string) => new TextEncoder().encode(json).length;

const TOO_LARGE = `The hand is larger than ${MAX_RECORD_BYTES / 1024} KiB, so it can't be saved.`;

/**
 * Checks a record from a client and returns it at the engine's current
 * version, holding only the fields the engine knows, with its size as
 * stored, or throws `Rejected`. The work is bounded before the engine runs:
 * the record is measured as JSON first, and its actions are counted before
 * it is replayed. `migrate()` is linear and reads only a few lines of the raw
 * text, but can make a version 1 record several times larger, so the record
 * is measured again as it will be stored. Untrusted input reaches this only
 * inside a mutation, whose time limit bounds it.
 */
export function checkRecord(input: unknown): {
	record: HandRecord;
	bytes: number;
} {
	let json: string | undefined;
	try {
		json = JSON.stringify(input);
	} catch {
		json = undefined;
	}
	if (json === undefined) reject("invalid", "The hand is not a JSON object.");
	if (bytesOf(json) > MAX_RECORD_BYTES) reject("too_large", TOO_LARGE);
	// The JSON's own copy: only plain JSON is kept, whatever else came in.
	const value: unknown = JSON.parse(json);
	const actions =
		typeof value === "object" && value !== null && "actions" in value
			? value.actions
			: undefined;
	if (Array.isArray(actions) && actions.length > MAX_ACTIONS)
		reject("invalid", `The hand has more than ${MAX_ACTIONS} actions.`);
	let record: HandRecord;
	try {
		record = migrate(value);
	} catch (error) {
		// `migrate` names every schema error, which can run to megabytes.
		const message = error instanceof Error ? error.message : String(error);
		reject(
			"invalid",
			`The hand is not a valid record: ${problems(message.split("; "))}`,
		);
	}
	const errors = validate(record);
	if (errors.length)
		reject(
			"invalid",
			`The hand is not a valid record: ${problems(errors.map((e) => `${e.path}: ${e.reason}`))}`,
		);
	const kept = known(record);
	const bytes = bytesOf(JSON.stringify(kept));
	if (bytes > MAX_RECORD_BYTES) reject("too_large", TOO_LARGE);
	return { record: kept, bytes };
}

/**
 * Every key of a type, as an object with one entry per key. Listing them this
 * way makes the type check fail when the engine adds a field, so a new field
 * is never dropped without anyone noticing.
 */
type Keys<T> = { [K in T extends unknown ? keyof T : never]-?: true };
type Showdown = NonNullable<HandRecord["showdown"]>[number];

const RECORD_KEYS: Keys<HandRecord> = {
	version: true,
	schemaVersion: true,
	game: true,
	tableSize: true,
	sb: true,
	bb: true,
	ante: true,
	anteType: true,
	straddle: true,
	currency: true,
	seats: true,
	buttonSeat: true,
	heroSeat: true,
	actions: true,
	board: true,
	secondBoard: true,
	showdown: true,
	rake: true,
	deductions: true,
	tableName: true,
	tournament: true,
	source: true,
	notes: true,
};
const SEAT_KEYS: Keys<Seat> = {
	seat: true,
	name: true,
	stack: true,
	cards: true,
};
const ACTION_KEYS = {
	post: { seat: true, street: true, type: true, kind: true, amount: true },
	bet: { seat: true, street: true, type: true, amount: true },
	raise: { seat: true, street: true, type: true, amount: true },
	call: { seat: true, street: true, type: true, amount: true },
	fold: { seat: true, street: true, type: true },
	check: { seat: true, street: true, type: true },
} as const satisfies {
	[K in Action["type"]]: Keys<Extract<Action, { type: K }>>;
};
const BOARD_KEYS: Keys<Board> = { flop: true, turn: true, river: true };
const SHOWDOWN_KEYS: Keys<Showdown> = { seat: true, type: true, cards: true };
const DEDUCTION_KEYS: Keys<Deduction> = { kind: true, amount: true };
const TOURNAMENT_KEYS: Keys<NonNullable<HandRecord["tournament"]>> = {
	id: true,
	name: true,
	buyIn: true,
	level: true,
	playersLeft: true,
	payouts: true,
};
const SOURCE_KEYS: Keys<NonNullable<HandRecord["source"]>> = {
	site: true,
	originalHandId: true,
	playedAt: true,
	headerTime: true,
	fingerprint: true,
	rawText: true,
};

function pick<T>(value: T, keys: Keys<T>): T {
	return Object.fromEntries(
		Object.entries(value as object).filter(([key]) => Object.hasOwn(keys, key)),
	) as T;
}
function pickAction(action: Action): Action {
	switch (action.type) {
		case "post":
			return pick(action, ACTION_KEYS.post);
		case "bet":
			return pick(action, ACTION_KEYS.bet);
		case "raise":
			return pick(action, ACTION_KEYS.raise);
		case "call":
			return pick(action, ACTION_KEYS.call);
		case "fold":
			return pick(action, ACTION_KEYS.fold);
		case "check":
			return pick(action, ACTION_KEYS.check);
		default:
			return unreachable(action);
	}
}
function unreachable(value: never): never {
	throw new Error(`Unknown action: ${String(value)}`);
}
const maybe = <T>(value: T | undefined, keys: Keys<T>) =>
	value === undefined ? undefined : pick(value, keys);

/** The record with only the fields the engine's schema knows. */
function known(record: HandRecord): HandRecord {
	const kept = {
		...pick(record, RECORD_KEYS),
		seats: record.seats.map((s) => pick(s, SEAT_KEYS)),
		actions: record.actions.map(pickAction),
		board: pick(record.board, BOARD_KEYS),
		secondBoard: maybe(record.secondBoard, BOARD_KEYS),
		showdown: record.showdown?.map((s) => pick(s, SHOWDOWN_KEYS)),
		deductions: record.deductions?.map((d) => pick(d, DEDUCTION_KEYS)),
		tournament: maybe(record.tournament, TOURNAMENT_KEYS),
		source: maybe(record.source, SOURCE_KEYS),
	};
	// Fields the record didn't have stay absent rather than `undefined`.
	return Object.fromEntries(
		Object.entries(kept).filter(([, value]) => value !== undefined),
	) as unknown as HandRecord;
}

/** The fields copied out of the record, so hands can be found by them. */
function queryFields(record: HandRecord) {
	return {
		site: record.source?.site,
		game: record.game,
		stakes: `${record.sb}/${record.bb}`,
		bb: record.bb,
		tableSize: record.tableSize,
		tournamentId: record.tournament?.id,
		playedAt: record.source?.playedAt,
		heroPosition:
			record.heroSeat === undefined
				? undefined
				: positionNames(record)[record.heroSeat],
	};
}

function randomPublicId(): string {
	let id = "";
	while (id.length < PUBLIC_ID_LENGTH) {
		for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
			// 248 is 4 × 62: bytes above it are dropped, so every character is
			// equally likely.
			if (byte < 248 && id.length < PUBLIC_ID_LENGTH) id += BASE62[byte % 62];
		}
	}
	return id;
}

function randomEditToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");
}

export async function sha256(text: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(text),
	);
	return Array.from(new Uint8Array(digest), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
}

/** Compares two hashes in time that does not depend on where they differ. */
function sameHash(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let difference = 0;
	for (let i = 0; i < a.length; i++)
		difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return difference === 0;
}

/**
 * What `create` says when the edit token it was sent already belongs to a
 * hand with another record. The page makes a token for each dialog it opens
 * and saves one record from it, so only a call made some other way gets
 * this; the first hand stays as it was.
 */
export const TOKEN_USED: Failure = {
	code: "token_used",
	message:
		"This save's edit token already belongs to another hand, so the hand wasn't saved. Close the dialog and save again.",
};

/** What `create` says for an edit token that isn't 32 bytes as base64url. */
export const BAD_EDIT_TOKEN = {
	code: "invalid",
	message: "The edit token isn't one this app makes, so the hand wasn't saved.",
} as const;

/** Whether two JSON values are the same, whatever the order of their keys. */
function sameValue(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
	if (Array.isArray(a) !== Array.isArray(b)) return false;
	const keys = Object.keys(a);
	return (
		keys.length === Object.keys(b).length &&
		keys.every(
			(key) =>
				Object.hasOwn(b, key) &&
				sameValue(
					(a as Record<string, unknown>)[key],
					(b as Record<string, unknown>)[key],
				),
		)
	);
}

function byPublicId(ctx: MutationCtx, publicId: string) {
	return ctx.db
		.query("hands")
		.withIndex("by_publicId", (q) => q.eq("publicId", publicId))
		.unique();
}

/** The hand that the id and token unlock, or the same error for any miss. */
async function owned(
	ctx: MutationCtx,
	publicId: string,
	editToken: string,
): Promise<Doc<"hands">> {
	// The hash is worked out whatever the id, so a bad id and a bad token
	// take the same path.
	const hash = await sha256(editToken);
	const hand =
		PUBLIC_ID.test(publicId) && EDIT_TOKEN.test(editToken)
			? await byPublicId(ctx, publicId)
			: null;
	if (!hand || !sameHash(hand.editTokenHash, hash))
		throw new ConvexError({ code: "not_found", message: NO_SUCH_HAND });
	return hand;
}

/**
 * The guard's counts, in one document, changed in the same mutation as the
 * hands they count so they can't drift. Every save writes it, so saves are
 * serialized on it; that is cheap because the hourly ceiling caps those
 * writes at a few hundred an hour, and once it is reached a save only reads
 * the document and fails, which conflicts with nothing.
 */
async function usageOf(ctx: MutationCtx) {
	const now = Date.now();
	const hourStart = now - (now % HOUR);
	const doc = await ctx.db.query("usage").unique();
	const usage = {
		bytes: doc?.bytes ?? 0,
		savesThisHour: doc && doc.hourStart === hourStart ? doc.savesThisHour : 0,
		hourStart,
	};
	const write = async () => {
		if (doc) await ctx.db.replace(doc._id, usage);
		else await ctx.db.insert("usage", usage);
	};
	return { usage, write };
}

/**
 * Counts a save against the hour and checks the record. Throws `BUSY` with
 * nothing written when the hour is used up. Otherwise the count is written
 * whatever the record turns out to be, so a stream of bad records is
 * bounded by the hour like good ones; the caller then returns the failure
 * instead of throwing, which would undo the count. That holds only for a
 * record rejected within the mutation's time limit: one that ran past it
 * would be killed with its count. The checks are linear in a record of at
 * most 64 KiB and take a few milliseconds (measured on PR #50), well inside
 * it.
 */
async function admit(ctx: MutationCtx, record: unknown, freedBytes: number) {
	const counter = await usageOf(ctx);
	const { usage } = counter;
	if (usage.savesThisHour >= MAX_SAVES_PER_HOUR) throw new ConvexError(BUSY);
	usage.savesThisHour += 1;
	let checked: ReturnType<typeof checkRecord>;
	try {
		checked = checkRecord(record);
	} catch (error) {
		if (!(error instanceof Rejected)) throw error;
		await counter.write();
		return { ok: false as const, failure: error.failure };
	}
	const { bytes } = checked;
	if (usage.bytes - freedBytes + bytes > MAX_TOTAL_BYTES) {
		await counter.write();
		return { ok: false as const, failure: FULL };
	}
	usage.bytes += bytes - freedBytes;
	return {
		ok: true as const,
		checked: checked.record,
		bytes,
		write: counter.write,
	};
}

// The check that a save comes from a person in a browser: Cloudflare
// Turnstile. The page's widget gives a token; `create` asks Cloudflare
// whether it is good before it does anything else, so a request without a
// good token costs no save attempt against the hour.

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
/** Cloudflare's documented longest token. */
export const MAX_TURNSTILE_TOKEN_LENGTH = 2048;
/** How long `create` waits for Cloudflare before refusing the save. */
export const SITEVERIFY_TIMEOUT_MS = 10_000;

/** What `create` says for a missing, invalid, expired or reused token. */
export const UNVERIFIED = {
	code: "unverified",
	message:
		"The check that you're a person didn't pass, so the hand wasn't saved. Complete the check again, then save.",
} as const;
/**
 * What it says when the check couldn't be made: Cloudflare didn't answer in
 * time or answered with something other than a verdict. The save is refused
 * (it fails closed).
 */
export const CHECK_UNAVAILABLE = {
	code: "check_unavailable",
	message:
		"Couldn't check that you're a person, so the hand wasn't saved. Try again in a moment.",
} as const;
/**
 * What it says when this deployment's own setup is at fault: it has no
 * secret, or Cloudflare doesn't know the one it has. Waiting doesn't fix
 * that, so it is told apart from `CHECK_UNAVAILABLE`, for the owner more than
 * the visitor. It tells a caller only that nothing can be saved, which any
 * failed save tells them too.
 */
export const CHECK_MISCONFIGURED = {
	code: "check_misconfigured",
	message:
		"The check that you're a person isn't working on this site, so the hand wasn't saved. Try again later.",
} as const;

/** Cloudflare's error codes that say this deployment's secret is wrong. */
const SECRET_ERRORS = new Set(["missing-input-secret", "invalid-input-secret"]);
/** Cloudflare's error codes that are about the request, not the visitor. */
const SERVER_SIDE_ERRORS = new Set([
	...SECRET_ERRORS,
	"bad-request",
	"internal-error",
]);
/**
 * What an error code from Cloudflare looks like. Only codes of this shape are
 * logged, so a reply can't put anything else, a secret say, into the log.
 */
const ERROR_CODE = /^[a-z-]{1,40}$/;

/**
 * Asks Cloudflare whether a Turnstile token is good, and throws
 * `UNVERIFIED`, `CHECK_UNAVAILABLE` or `CHECK_MISCONFIGURED` if it isn't.
 * Only `success === true` in a 2xx answer passes. The secret is read here
 * and nowhere else; it goes only into the request body to Cloudflare. Neither
 * it nor the token is logged, and Cloudflare's answer never reaches the
 * client: only the fixed refusals do. Cloudflare answers a request it
 * refuses (a wrong secret) with HTTP 400 and its error codes, so the body is
 * read whatever the status, and the codes are logged. No `remoteip` is sent,
 * because Convex functions don't see the caller's address. A token is single
 * use, so the page gets a fresh one for every attempt.
 */
async function verifyPerson(token: unknown): Promise<void> {
	if (
		typeof token !== "string" ||
		token.length === 0 ||
		token.length > MAX_TURNSTILE_TOKEN_LENGTH
	)
		throw new ConvexError(UNVERIFIED);
	const secret = process.env.TURNSTILE_SECRET_KEY;
	if (!secret) {
		console.error("Saving is refused: TURNSTILE_SECRET_KEY is not set.");
		throw new ConvexError(CHECK_MISCONFIGURED);
	}
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), SITEVERIFY_TIMEOUT_MS);
	let status: number;
	let body: string;
	try {
		const response = await fetch(SITEVERIFY, {
			method: "POST",
			body: new URLSearchParams({ secret, response: token }),
			signal: controller.signal,
		});
		status = response.status;
		body = await response.text();
	} catch (error) {
		// The error is ours or the network's, and holds neither the secret nor
		// the token; it is logged by name only, to be sure.
		const reason = error instanceof Error ? error.name : "unknown";
		console.warn(
			`Turnstile siteverify couldn't be reached (${reason}); save refused.`,
		);
		throw new ConvexError(CHECK_UNAVAILABLE);
	} finally {
		clearTimeout(timer);
	}
	let outcome: unknown;
	try {
		outcome = JSON.parse(body);
	} catch {
		outcome = null;
	}
	const verdict =
		typeof outcome === "object" && outcome !== null
			? (outcome as { success?: unknown; "error-codes"?: unknown })
			: null;
	const ok = status >= 200 && status < 300;
	if (ok && verdict?.success === true) return;
	const codes = Array.isArray(verdict?.["error-codes"])
		? (verdict["error-codes"] as unknown[]).filter(
				(c): c is string => typeof c === "string" && ERROR_CODE.test(c),
			)
		: [];
	const said = `HTTP ${status}${codes.length > 0 ? `, ${codes.join(", ")}` : ""}`;
	if (codes.some((code) => SECRET_ERRORS.has(code))) {
		console.error(
			`Turnstile siteverify refused this deployment's secret (${said}); save refused. Check the secret in the Convex environment.`,
		);
		throw new ConvexError(CHECK_MISCONFIGURED);
	}
	if (
		!ok ||
		verdict?.success !== false ||
		codes.some((code) => SERVER_SIDE_ERRORS.has(code))
	) {
		console.warn(
			`Turnstile siteverify gave no verdict (${said}); save refused.`,
		);
		throw new ConvexError(CHECK_UNAVAILABLE);
	}
	throw new ConvexError(UNVERIFIED);
}

/**
 * Saves a hand. Returns its public id and its edit token; the token is not
 * kept and can't be got again. `turnstileToken` is the token of the page's
 * Turnstile widget, checked with Cloudflare first (`verifyPerson`).
 *
 * `editToken`, when sent, is the token the hand gets: 32 random bytes the
 * page made, as base64url, like the ones made here (issue #129). It is also
 * the save's key. A call sent again with the same token and the same record
 * gets the hand the first call made, with nothing more stored or counted, so
 * a page whose answer was lost can save again without making a second copy.
 * The same token with another record is refused (`TOKEN_USED`) and the first
 * hand stays. The token is found by its SHA-256, the only form it is kept
 * in, so the server still can't give a token back, and a retry tells nothing
 * to anyone who doesn't already hold the token, which edits the hand anyway.
 * A call without it (a web app built before it) gets a token made here, as
 * before.
 *
 * An action, so that it can call Cloudflare, and so that the id and the
 * token come from a random source Convex documents no determinism for. The
 * docs describe a mutation's randomness as seeded, with the seed an implicit
 * argument, so that a mutation can be replayed; they promise nothing about
 * that seed being secret. An edit token is a secret, so one that isn't sent
 * is made here. The action does no other work: the record is checked only
 * inside `insert`, whose time limit bounds whatever the engine does with it.
 */
export const create: RegisteredAction<
	"public",
	// What a caller must send, as the client's type says: a save without a
	// token doesn't compile (issue #65). The validator below takes any value,
	// so that a call made some other way, without the token or with one of
	// another shape, is refused as `unverified` like any bad token.
	{ record: unknown; turnstileToken: string; editToken?: string },
	Promise<{ publicId: string; editToken: string }>
> = action({
	args: {
		record: v.any(),
		turnstileToken: v.optional(v.any()),
		editToken: v.optional(v.string()),
	},
	handler: async (
		ctx,
		{ record, turnstileToken, editToken: sent },
	): Promise<{ publicId: string; editToken: string }> => {
		// First, before the record is looked at or the attempt is counted.
		await verifyPerson(turnstileToken);
		if (sent !== undefined && !EDIT_TOKEN.test(sent))
			throw new ConvexError(BAD_EDIT_TOKEN);
		const editToken = sent ?? randomEditToken();
		const editTokenHash = await sha256(editToken);
		// 62^16 ids: a clash is all but impossible, but costs only a retry.
		for (let attempt = 0; attempt < 3; attempt++) {
			const publicId = randomPublicId();
			const result = await ctx.runMutation(internal.hands.insert, {
				publicId,
				editTokenHash,
				record,
			});
			if (result.ok) return { publicId: result.publicId, editToken };
			if (result.failure) throw new ConvexError(result.failure);
		}
		throw new ConvexError({
			code: "unavailable",
			message: "Couldn't save the hand. Try again.",
		});
	},
});

/**
 * Stores a hand under an id, and returns the id it is stored under. Returns
 * `{ ok: false }` with no `failure` when the id is taken, so `create` tries
 * another. When a hand already has this token, the call is that save sent
 * again (`create`): it gets that hand's id if the record is the same, and
 * `TOKEN_USED` if not, before anything is counted or written.
 */
export const insert = internalMutation({
	args: { publicId: v.string(), editTokenHash: v.string(), record: v.any() },
	handler: async (
		ctx,
		{ publicId, editTokenHash, record },
	): Promise<
		{ ok: true; publicId: string } | { ok: false; failure?: Failure }
	> => {
		const earlier = await ctx.db
			.query("hands")
			.withIndex("by_editTokenHash", (q) =>
				q.eq("editTokenHash", editTokenHash),
			)
			.first();
		if (earlier) return sameSave(earlier, record);
		if (await byPublicId(ctx, publicId)) return { ok: false };
		const admitted = await admit(ctx, record, 0);
		if (!admitted.ok) return admitted;
		const { checked, bytes } = admitted;
		const now = Date.now();
		await ctx.db.insert("hands", {
			publicId,
			editTokenHash,
			record: checked,
			bytes,
			...queryFields(checked),
			createdAt: now,
			updatedAt: now,
		});
		await admitted.write();
		return { ok: true, publicId };
	},
});

/**
 * A save sent again with the token of a hand it made: that hand, if the
 * record is the one stored, checked as a new save's would be; `TOKEN_USED`
 * if it is any other, or no valid record at all. Neither is counted against
 * the hour or writes anything: the hand was counted when it was stored, and
 * every call still needs a passed person check.
 */
function sameSave(
	hand: Doc<"hands">,
	record: unknown,
): { ok: true; publicId: string } | { ok: false; failure: Failure } {
	let checked: HandRecord | undefined;
	try {
		checked = checkRecord(record).record;
	} catch (error) {
		if (!(error instanceof Rejected)) throw error;
	}
	// Brought to the engine's version, as the record sent now is.
	const stored = known(migrate(hand.record));
	return checked && sameValue(checked, stored)
		? { ok: true, publicId: hand.publicId }
		: { ok: false, failure: TOKEN_USED };
}

/**
 * A saved hand, or `null`. An id that was never used, one that was deleted
 * and one that isn't an id at all all give `null`. The token's hash is never
 * part of the answer.
 */
export const get = query({
	args: { publicId: v.string() },
	handler: async (ctx, { publicId }) => {
		if (!PUBLIC_ID.test(publicId)) return null;
		const hand = await ctx.db
			.query("hands")
			.withIndex("by_publicId", (q) => q.eq("publicId", publicId))
			.unique();
		if (!hand) return null;
		return {
			publicId: hand.publicId,
			// Saved at whatever version the engine was then; brought up to now.
			record: migrate(hand.record),
			createdAt: hand.createdAt,
			updatedAt: hand.updatedAt,
		};
	},
});

/**
 * The application's own saved-record byte count and its ceiling. This is
 * intentionally a numbers-only public status query; it never reads hands.
 */
export const storageCapacity = query({
	args: {},
	returns: v.object({
		bytes: v.number(),
		ceiling: v.number(),
		percentage: v.number(),
	}),
	handler: async (ctx) => {
		const usage = await ctx.db.query("usage").unique();
		const bytes = usage?.bytes ?? 0;
		return {
			bytes,
			ceiling: MAX_TOTAL_BYTES,
			percentage: (bytes / MAX_TOTAL_BYTES) * 100,
		};
	},
});

/**
 * What `update` says when the hand was saved again since the caller opened
 * it: the `updatedAt` it sent is not the one stored. Nothing is saved and
 * nothing is counted. It carries the `updatedAt` now stored, so the caller
 * can choose to save over that version on purpose. It is checked only after
 * the edit token, so it tells nothing to anyone without the token.
 */
export const STALE = {
	code: "stale",
	message:
		"This hand was saved again somewhere else while you were editing it, so your changes weren't saved.",
} as const;

/**
 * Replaces a saved hand's record. An action over `replace`, like `create`,
 * so that a bad record still counts against the hour.
 *
 * `updatedAt` is the one the editor opened the hand with. When it is given
 * and the stored one differs, the update is refused with `STALE`. A caller
 * that sends none (a web app built before it) saves over whatever is there,
 * as before.
 */
export const update = action({
	args: {
		publicId: v.string(),
		editToken: v.string(),
		record: v.any(),
		updatedAt: v.optional(v.number()),
	},
	handler: async (ctx, args): Promise<null> => {
		const failure = await ctx.runMutation(internal.hands.replace, args);
		if (failure) throw new ConvexError(failure);
		return null;
	},
});

export const replace = internalMutation({
	args: {
		publicId: v.string(),
		editToken: v.string(),
		record: v.any(),
		updatedAt: v.optional(v.number()),
	},
	handler: async (
		ctx,
		{ publicId, editToken, record, updatedAt },
	): Promise<Failure | (typeof STALE & { updatedAt: number }) | null> => {
		// The token first: without it every call is the same `not_found`.
		const hand = await owned(ctx, publicId, editToken);
		// Returned, not thrown, like the other refusals; before `admit`, so it
		// writes nothing, not even the hour's count (as `not_found` and `busy`).
		if (updatedAt !== undefined && updatedAt !== hand.updatedAt)
			return { ...STALE, updatedAt: hand.updatedAt };
		const admitted = await admit(ctx, record, hand.bytes);
		if (!admitted.ok) return admitted.failure;
		const { checked, bytes } = admitted;
		await ctx.db.patch(hand._id, {
			record: checked,
			bytes,
			...queryFields(checked),
			// Always later than the last save, even within one millisecond, so
			// two saves never share an `updatedAt` and a stale one is always seen.
			updatedAt: Math.max(Date.now(), hand.updatedAt + 1),
		});
		await admitted.write();
		return null;
	},
});

/** Deletes the hand for good; its link then says "not found". */
export const remove = mutation({
	args: { publicId: v.string(), editToken: v.string() },
	handler: async (ctx, { publicId, editToken }) => {
		const hand = await owned(ctx, publicId, editToken);
		await ctx.db.delete(hand._id);
		// Not counted against the hour: it frees space, and needs a hand's
		// token, so it can happen once per save at most.
		const { usage, write } = await usageOf(ctx);
		usage.bytes = Math.max(0, usage.bytes - hand.bytes);
		await write();
		return null;
	},
});
