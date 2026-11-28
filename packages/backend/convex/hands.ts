import { type HandRecord, migrate, validate } from "@hand-replayer/engine";
import { positionNames } from "@hand-replayer/table/positions";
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
 * is the hand's address, and an edit token, which is returned once and kept
 * only as a SHA-256. Every argument here comes from anyone on the internet.
 */

/** The largest record kept, as UTF-8 JSON, raw text included. */
export const MAX_RECORD_BYTES = 256 * 1024;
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

function reject(code: "too_large" | "invalid", message: string): never {
	throw new ConvexError({ code, message });
}

/**
 * Checks a record from a client and returns it at the engine's current
 * version, or throws. The work is bounded before the engine runs: the record
 * is measured as JSON first, and its actions are counted before it is
 * replayed.
 */
export function checkRecord(input: unknown): HandRecord {
	let json: string | undefined;
	try {
		json = JSON.stringify(input);
	} catch {
		json = undefined;
	}
	if (json === undefined) reject("invalid", "The hand is not a JSON object.");
	if (new TextEncoder().encode(json).length > MAX_RECORD_BYTES)
		reject(
			"too_large",
			`The hand is larger than ${MAX_RECORD_BYTES / 1024} KB, so it can't be saved.`,
		);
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
		reject(
			"invalid",
			`The hand is not a valid record: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	const errors = validate(record);
	if (errors.length)
		reject(
			"invalid",
			`The hand is not a valid record: ${errors
				.slice(0, 5)
				.map((e) => `${e.path}: ${e.reason}`)
				.join("; ")}`,
		);
	return record;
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
 * Saves a hand. Returns its public id and its edit token; the token is not
 * kept and can't be got again. An action, so that the id and the token come
 * from the platform's real random source rather than a mutation's seeded one.
 */
export const create = action({
	args: { record: v.any() },
	handler: async (
		ctx,
		{ record },
	): Promise<{ publicId: string; editToken: string }> => {
		// Checked here too, so a bad record costs no write and no id.
		checkRecord(record);
		const editToken = randomEditToken();
		const editTokenHash = await sha256(editToken);
		// 62^16 ids: a clash is all but impossible, but costs only a retry.
		for (let attempt = 0; attempt < 3; attempt++) {
			const publicId = randomPublicId();
			const saved = await ctx.runMutation(internal.hands.insert, {
				publicId,
				editTokenHash,
				record,
			});
			if (saved) return { publicId, editToken };
		}
		throw new ConvexError({
			code: "unavailable",
			message: "Couldn't save the hand. Try again.",
		});
	},
});

export const insert = internalMutation({
	args: { publicId: v.string(), editTokenHash: v.string(), record: v.any() },
	handler: async (ctx, { publicId, editTokenHash, record }) => {
		const checked = checkRecord(record);
		if (await byPublicId(ctx, publicId)) return false;
		const now = Date.now();
		await ctx.db.insert("hands", {
			publicId,
			editTokenHash,
			record: checked,
			...queryFields(checked),
			createdAt: now,
			updatedAt: now,
		});
		return true;
	},
});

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

export const update = mutation({
	args: { publicId: v.string(), editToken: v.string(), record: v.any() },
	handler: async (ctx, { publicId, editToken, record }) => {
		const hand = await owned(ctx, publicId, editToken);
		const checked = checkRecord(record);
		await ctx.db.patch(hand._id, {
			record: checked,
			...queryFields(checked),
			updatedAt: Date.now(),
		});
		return null;
	},
});

/** Deletes the hand for good; its link then says "not found". */
export const remove = mutation({
	args: { publicId: v.string(), editToken: v.string() },
	handler: async (ctx, { publicId, editToken }) => {
		const hand = await owned(ctx, publicId, editToken);
		await ctx.db.delete(hand._id);
		return null;
	},
});
