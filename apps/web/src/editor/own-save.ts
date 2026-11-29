import { type HandRecord, migrate } from "@hand-replayer/engine";

/**
 * A record as text that is the same for two records exactly when they hold
 * the same values: the keys in order, and nothing for a key that is
 * `undefined` (which JSON, and so the backend, never keeps).
 */
function canonical(value: unknown): string {
	if (Array.isArray(value))
		return `[${value.map((v) => (v === undefined ? "null" : canonical(v))).join(",")}]`;
	if (typeof value === "object" && value !== null)
		return `{${Object.keys(value)
			.sort()
			.filter((k) => (value as Record<string, unknown>)[k] !== undefined)
			.map(
				(k) =>
					`${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`,
			)
			.join(",")}}`;
	return JSON.stringify(value);
}

/**
 * What `hands:get` gives back for a record this page sent with a save, as
 * `sameAsStored` compares it. The backend stores what the record is as JSON,
 * after `migrate()`, so the same is done here. It then keeps only the fields
 * the engine's types know (`known()` in `packages/backend/convex/hands.ts`),
 * which is not done here. The records the editor builds itself have no other
 * fields, but one opened from a hand stored before the backend did that may:
 * `draftFromRecord` keeps its actions, board, showdown entries and source as
 * they are, and `compile` sends them back. Such a save never compares equal,
 * and if its answer is lost it is taken for someone else's, as before #77
 * ("Save anyway" gets out of it). Nothing worse can come of a miss.
 */
export function sentKey(record: HandRecord): string {
	return canonical(asStored(record));
}

/** The record as the backend stores it, but for `known()` (see `sentKey`). */
export function asStored(record: HandRecord): HandRecord {
	return migrate(JSON.parse(JSON.stringify(record)));
}

/** Whether a record from `hands:get` is the one sent, given its `sentKey`. */
export function sameAsStored(key: string, stored: HandRecord): boolean {
	return canonical(stored) === key;
}
