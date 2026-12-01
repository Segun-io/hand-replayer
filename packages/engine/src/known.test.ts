import { expect, test } from "vitest";
import type { HandRecord } from "./hand";
import { known } from "./known";
import { parsePokerStars } from "./pokerstars";
import fixture from "./pokerstars/fixtures/cash_2008_no_currency_code.txt?raw";

test("known keeps a record of the engine's own as it is", () => {
	const [record] = parsePokerStars(fixture).hands;
	expect(JSON.stringify(known(record))).toBe(JSON.stringify(record));
});

test("known drops every field the engine's types don't have, at every level", () => {
	const [record] = parsePokerStars(fixture).hands;
	const extra = {
		...record,
		stray: 1,
		seats: record.seats.map((s) => ({ ...s, stray: 1 })),
		actions: record.actions.map((a) =>
			a.type === "post" ? { ...a, stray: 1 } : { ...a, kind: "sb" },
		),
		board: { ...record.board, burn: ["2c"] },
		showdown: record.showdown?.map((s) => ({ ...s, stray: 1 })),
		source: record.source && { ...record.source, stray: 1 },
	} as unknown as HandRecord;
	expect(known(extra)).toEqual(record);
	expect(JSON.stringify(known(extra))).not.toContain("stray");
});

test("known keeps a record's session and its two keys, and drops any other key in it (#167)", () => {
	const [record] = parsePokerStars(fixture).hands;
	const session = { id: "a1B2c3D4e5F6g7H8", name: "Cash, Mon 30 Nov" };
	const withSession: HandRecord = { ...record, session };
	expect(known(withSession)).toEqual(withSession);
	expect(known(withSession).session).toEqual(session);
	const extra = {
		...record,
		session: { ...session, kind: "cash", owner: "someone" },
	} as unknown as HandRecord;
	expect(known(extra).session).toEqual(session);
	expect(Object.keys(known(extra).session ?? {}).sort()).toEqual([
		"id",
		"name",
	]);
	// A record without one gets none.
	expect(known(record)).not.toHaveProperty("session");
});
