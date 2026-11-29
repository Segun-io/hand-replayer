import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { HandRecord } from "./hand";
import { known } from "./known";
import { parsePokerStars } from "./pokerstars";

const fixture = new URL(
	"./pokerstars/fixtures/cash_2008_no_currency_code.txt",
	import.meta.url,
);

test("known keeps a record of the engine's own as it is", () => {
	const [record] = parsePokerStars(readFileSync(fixture, "utf8")).hands;
	expect(JSON.stringify(known(record))).toBe(JSON.stringify(record));
});

test("known drops every field the engine's types don't have, at every level", () => {
	const [record] = parsePokerStars(readFileSync(fixture, "utf8")).hands;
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
