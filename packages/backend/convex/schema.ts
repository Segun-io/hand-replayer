import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
	/**
	 * Saved hands. Anyone with a hand's `publicId` can read it; only whoever
	 * holds its edit token can change or delete it. The token itself is never
	 * stored, only its SHA-256.
	 */
	hands: defineTable({
		/** Random, 16 characters of base62. The hand's address: `/h/<publicId>`. */
		publicId: v.string(),
		/** SHA-256 of the edit token, as 64 hex digits. Never returned. */
		editTokenHash: v.string(),
		/**
		 * The hand record at the engine's version when it was saved, checked
		 * with the engine's validator. Read it through `migrate()`.
		 */
		record: v.any(),
		// Copied out of the record so that hands can be found by them later.
		site: v.optional(v.string()),
		game: v.string(),
		/** "sb/bb" in the record's minor units, as in "50/100". */
		stakes: v.string(),
		bb: v.number(),
		tableSize: v.number(),
		tournamentId: v.optional(v.string()),
		playedAt: v.optional(v.string()),
		heroPosition: v.optional(v.string()),
		/** Who owns the hand, once there are accounts. Empty for now. */
		ownerId: v.optional(v.string()),
		createdAt: v.number(),
		updatedAt: v.number(),
	})
		.index("by_publicId", ["publicId"])
		.index("by_tournamentId", ["tournamentId"]),
});
