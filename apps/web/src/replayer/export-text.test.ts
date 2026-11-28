import { readdirSync, readFileSync } from "node:fs";
import {
	type ExportFormat,
	type HandRecord,
	namesBuyIn,
	parseGGPoker,
	parsePokerStars,
} from "@hand-replayer/engine";
import { buildTimeline } from "@hand-replayer/table";
import { describe, expect, test } from "vitest";
import { exportText, fileName, withHiddenNames } from "./export-text";

const root = new URL("../../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const dir = (path: string) =>
	readdirSync(new URL(path, root))
		.filter((name) => name.endsWith(".txt"))
		.map((name) => `${path}/${name}`);
const parserOf = (text: string) =>
	/^Poker Hand #/m.test(text) ? parseGGPoker : parsePokerStars;

/** Every hand the repo has as text, imported. */
const hands: { name: string; record: HandRecord }[] = [
	...dir("docs/research/gtow"),
	...dir("docs/research/samples"),
	...dir("packages/engine/src/pokerstars/fixtures"),
	...dir("packages/engine/src/ggpoker/fixtures"),
].flatMap((path) => {
	const text = read(path);
	return parserOf(text)(text).hands.map((record, i) => ({
		name: `${path} #${i + 1}`,
		record,
	}));
});
const FORMATS = ["pokerstars", "ggpoker"] as const;
const PARSERS = { pokerstars: parsePokerStars, ggpoker: parseGGPoker };
const PLAYED_AT = "2026-11-28T12:00:00.000Z";

const back = (text: string, format: ExportFormat) => {
	const { hands, errors } = PARSERS[format](text);
	expect(errors).toEqual([]);
	expect(hands).toHaveLength(1);
	return hands[0];
};

/** A record read back, apart from what hiding names changes. */
const unhidden = (h: HandRecord) => {
	const { source: _s, tableName: _t, ...rest } = h;
	return {
		...rest,
		seats: h.seats.map(({ name: _n, ...s }) => s),
		tournament: h.tournament && { ...h.tournament, id: "", name: "" },
	};
};

describe("withHiddenNames", () => {
	test("the repo has hands of both sites, cash and tournament", () => {
		expect(hands.length).toBeGreaterThan(30);
	});

	for (const { name, record } of hands)
		for (const format of FORMATS)
			test(`${name} as ${format}: nothing identifying is left, and it reads back`, () => {
				const plain = exportText(record, format, PLAYED_AT);
				const hidden = exportText(
					withHiddenNames(buildTimeline(record)),
					format,
					PLAYED_AT,
				);
				// Hiding names never makes a hand the exporter takes refused.
				expect("text" in hidden).toBe("text" in plain);
				if (!("text" in hidden) || !("text" in plain)) return;
				const text = hidden.text;
				const replaced = withHiddenNames(buildTimeline(record)).seats.map(
					(s) => s.name,
				);
				for (const seat of record.seats)
					if (!replaced.includes(seat.name))
						expect(text, seat.name).not.toContain(seat.name);
				const source = record.source;
				if (source?.originalHandId)
					expect(text).not.toContain(source.originalHandId);
				const t = record.tournament;
				if (t?.id) expect(text).not.toContain(`#${t.id},`);
				if (t?.name && !namesBuyIn(t.name)) expect(text).not.toContain(t.name);
				// The table is made up: only a name the exporters make up anyway stays.
				const table = record.tableName;
				if (table && table !== "Replayer" && table !== "1")
					expect(text.split("\n")[1]).not.toContain(`'${table}'`);

				// It reads back as the same hand apart from what was hidden.
				const hiddenBack = back(text, format);
				expect(unhidden(hiddenBack)).toEqual(
					unhidden(back(plain.text, format)),
				);
				expect(hiddenBack.source?.playedAt).toBe(
					back(plain.text, format).source?.playedAt,
				);
				// The hero is still the hero, in both formats.
				const hero = hiddenBack.seats.find(
					(s) => s.seat === hiddenBack.heroSeat,
				);
				if (record.heroSeat !== undefined) {
					expect(hero?.name).toBe("Hero");
					const cards = record.seats.find(
						(s) => s.seat === record.heroSeat,
					)?.cards;
					if (cards)
						expect(text).toContain(`Dealt to Hero [${cards.join(" ")}]`);
				}
			});

	test("a same-site hand keeps its number, table and tournament until names are hidden", () => {
		const gg = parseGGPoker(read("docs/research/gtow/ggpoker_mtt_8max.txt"))
			.hands[0];
		const plain = exportText(gg, "ggpoker", PLAYED_AT);
		const hidden = exportText(
			withHiddenNames(buildTimeline(gg)),
			"ggpoker",
			PLAYED_AT,
		);
		if (!("text" in plain) || !("text" in hidden)) throw new Error("No text");
		const id = gg.source?.originalHandId ?? "";
		expect(plain.text).toContain(`#${id}:`);
		expect(plain.text).toContain("Tournament #99900003, Replayer Spike $5.50");
		expect(plain.text).toContain("Table '7' ");
		expect(hidden.text).not.toContain(id);
		expect(hidden.text).not.toContain("99900003");
		expect(hidden.text).not.toContain("Replayer Spike");
		expect(hidden.text).not.toContain("Table '7' ");
		// The time stays to the second.
		expect(hidden.text.split("\n")[0]).toContain("2026/11/27 20:14:36");
	});

	test("a PokerStars header drops the zone the history was saved in", () => {
		const ps = parsePokerStars(read("docs/research/samples/pokerstars_mtt.txt"))
			.hands[0];
		const plain = exportText(ps, "pokerstars", PLAYED_AT);
		const hidden = exportText(
			withHiddenNames(buildTimeline(ps)),
			"pokerstars",
			PLAYED_AT,
		);
		if (!("text" in plain) || !("text" in hidden)) throw new Error("No text");
		expect(plain.text.split("\n")[0]).toContain(
			"2016/07/29 23:25:05 MSK [2016/07/29 16:25:05 ET]",
		);
		const header = hidden.text.split("\n")[0];
		expect(header).not.toContain("MSK");
		expect(header).toContain(
			"2016/07/29 20:25:05 UTC [2016/07/29 16:25:05 ET]",
		);
		expect(header).not.toContain("1618015625");
		expect(hidden.text.split("\n")[1]).not.toContain("1618015625");
	});
});

describe("exportText and fileName", () => {
	test("a refusal is a message, never a throw", () => {
		const record = hands[0].record;
		const result = exportText(
			{ ...record, actions: record.actions.slice(0, 2) },
			"pokerstars",
			PLAYED_AT,
		);
		expect(result).toEqual({ error: expect.stringMatching(/\S/) });
		const undated = { ...record, source: undefined };
		expect(exportText(undated, "pokerstars", "not a time")).toEqual({
			error: 'Invalid playedAt "not a time"',
		});
	});

	test("the file is named for the hand number the text has", () => {
		expect(
			fileName("PokerStars Hand #999000000001:  Hold'em", "pokerstars"),
		).toBe("hand-999000000001-pokerstars.txt");
		expect(fileName("Poker Hand #TM9990000003: Tournament", "ggpoker")).toBe(
			"hand-TM9990000003-ggpoker.txt",
		);
		expect(fileName("", "ggpoker")).toBe("hand-ggpoker.txt");
	});
});
