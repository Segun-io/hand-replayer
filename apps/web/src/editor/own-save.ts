import { type HandRecord, known, migrate } from "@hand-replayer/engine";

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
 * after `migrate()`, holding only the fields the engine's types know
 * (`known()`, which the engine holds for both), so the same is done here. A
 * hand stored before the backend dropped other fields may still carry some
 * (`draftFromRecord` keeps its actions, board, showdown entries and source as
 * they are, and `compile` sends them back); they are dropped on both sides,
 * so its save compares equal too (issue #95).
 */
export function sentKey(record: HandRecord): string {
	return canonical(asStored(record));
}

/** The record as the backend stores it (see `sentKey`). */
export function asStored(record: HandRecord): HandRecord {
	return known(migrate(JSON.parse(JSON.stringify(record))));
}

/** Whether a record from `hands:get` is the one sent, given its `sentKey`. */
export function sameAsStored(key: string, stored: HandRecord): boolean {
	return canonical(stored) === key;
}
