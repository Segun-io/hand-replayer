import type { HandRecord } from "@hand-replayer/engine";
import { expect, test } from "vitest";
import { compile, newDraft, recordToSave } from "./model";
import { sameAsStored, sentKey } from "./own-save";

const sent = () => {
	const record = compile(newDraft()).record;
	if (!record) throw new Error("A new hand is always valid");
	return recordToSave(record);
};

/** The record with its keys written in reverse, at every level. */
const reversed = (value: unknown): unknown =>
	Array.isArray(value)
		? value.map(reversed)
		: typeof value === "object" && value !== null
			? Object.fromEntries(
					Object.entries(value)
						.reverse()
						.map(([k, v]) => [k, reversed(v)]),
				)
			: value;

test("a record comes back the same through JSON, in any key order", () => {
	const record = sent();
	const stored = JSON.parse(JSON.stringify(reversed(record))) as HandRecord;
	expect(JSON.stringify(stored)).not.toBe(JSON.stringify(record));
	expect(sameAsStored(sentKey(record), stored)).toBe(true);
});

test("a key that is undefined is the same as no key, as JSON has it", () => {
	const record = { ...sent(), tableName: undefined } as HandRecord;
	const stored = JSON.parse(JSON.stringify(record)) as HandRecord;
	expect(sameAsStored(sentKey(record), stored)).toBe(true);
});

test("any other value is another record", () => {
	const record = sent();
	const key = sentKey(record);
	const renamed = structuredClone(record);
	renamed.seats[1].name = "Someone";
	expect(sameAsStored(key, renamed)).toBe(false);
	const more = structuredClone(record);
	more.seats[0].stack += 1;
	expect(sameAsStored(key, more)).toBe(false);
	// The backend keeps only the fields it knows: one more is not the same.
	expect(
		sameAsStored(key, { ...record, extra: 1 } as unknown as HandRecord),
	).toBe(false);
	const fewer = { ...record, actions: record.actions.slice(0, -1) };
	expect(sameAsStored(key, fewer)).toBe(false);
});
