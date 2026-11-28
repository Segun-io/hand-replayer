// #47: `validate` never accepts a record that ends with a pot nobody can
// win, or one that `awardPots` throws on. These searches are slow next to the
// other rules tests, so they have a file of their own and run beside them.
import { describe, expect, it } from "vitest";
import { layouts, random, randomRecord, tables, walk } from "../test/records";
import {
	awardPots,
	type HandRecord,
	legalActions,
	replay,
	validate,
} from "./index";

describe("every accepted record ends with pots that can be awarded (#47)", () => {
	// Every record the engine accepts ends with pots that can all be awarded,
	// chips conserved. The walk covers small tables, every forced-post layout
	// the engine accepts on them (extra live and dead posts, short blinds,
	// antes, straddles and re-straddles from any seat) and every order of play
	// before the flop, all-in folds (#40) included. On main it finds 56 records
	// that end with a pot nobody can win, every one with an extra big blind.
	const engine = { validate, replay, legalActions };
	const winnable = (record: HandRecord, states: ReturnType<typeof replay>) => {
		const s = states[states.length - 1];
		const chips =
			s.players.reduce((n, p) => n + p.stack, 0) +
			s.pots.reduce((n, p) => n + p.amount, 0);
		const problems: string[] = [];
		if (s.pots.some((p) => !p.eligible.length))
			problems.push("pot nobody can win");
		if (chips !== record.seats.reduce((n, p) => n + p.stack, 0))
			problems.push("chips not conserved");
		try {
			awardPots(s, { rank: (seat) => seat });
		} catch (e) {
			problems.push(String(e));
		}
		return problems;
	};
	it("no record in a walk over small hands ends with a pot nobody can win", () => {
		let records = 0;
		const failures: HandRecord[] = [];
		const budget = { records: 400_000, deadline: Number.POSITIVE_INFINITY };
		for (const table of tables([1, 3, 9], [2, 3]))
			for (const posts of layouts(engine, table))
				walk(
					engine,
					table,
					posts,
					(record, states) => {
						records++;
						if (winnable(record, states).length) failures.push(record);
					},
					budget,
					"preflop",
				);
		expect(failures.slice(0, 3)).toEqual([]);
		// The walk ran to the end, over every layout, and not a handful of records.
		expect(budget.records).toBeGreaterThan(0);
		expect(records).toBeGreaterThan(100_000);
	}, 120_000);
	it("no random record ends with a pot nobody can win", () => {
		const rand = random(47);
		let records = 0;
		const failures: HandRecord[] = [];
		for (let i = 0; i < 10_000; i++) {
			const record = randomRecord(engine, rand);
			if (!record) continue;
			for (let k = 0; k <= record.actions.length; k++) {
				const prefix = { ...record, actions: record.actions.slice(0, k) };
				if (validate(prefix).length) continue;
				records++;
				if (winnable(prefix, replay(prefix)).length) failures.push(prefix);
			}
		}
		expect(failures.slice(0, 3)).toEqual([]);
		expect(records).toBeGreaterThan(5_000);
	}, 120_000);
});
