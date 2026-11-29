// #47: `validate` never accepts a record that ends with a pot nobody can
// win, or one that `awardPots` throws on, chips are conserved at every step,
// and a player with the best hand wins from each other player exactly what
// that player put in, up to what the winner could have put in: no more, and
// no less. The fixed records are in `rules.test.ts`; these searches look for
// records nobody thought of. The seeded random search runs with the other
// tests. The exhaustive walk takes about 16 s, so it runs only when asked:
// `pnpm --filter @hand-replayer/engine test:walk`.
import { describe, expect, it } from "vitest";
import { layouts, random, randomRecord, tables, walk } from "../test/records";
import {
	awardPots,
	type HandRecord,
	legalActions,
	replay,
	type State,
	validate,
} from "./index";

const engine = { validate, replay, legalActions };
// The engine has no Node types; vitest runs in Node.
const env = (globalThis as { process?: { env: Record<string, string> } })
	.process?.env;
// What each seat put in, read from the record alone, so that the limit below
// doesn't move with the rule under test: `settle` lowers a folded player's
// `contributed` by what it gives back, so a limit built from the final state
// falls with it and can't see a folded player given too much back (review of
// #68, R1). A post pays its amount; dead posts and the big blind's ante are
// dead money and count for no one. A call pays its amount and a bet or raise
// brings the seat's bet on the street to its amount. When a street's betting
// ends, the uncalled part of the largest bet goes back to the player who made
// it if they are still in, as the rules say; a folded player gets nothing back
// here.
const ledger = (record: HandRecord) => {
	const putIn = new Map(record.seats.map((p) => [p.seat, 0]));
	const folded = new Set<number>();
	let dead = 0;
	let bets = new Map<number, number>();
	const endStreet = () => {
		const sorted = [...bets].sort((a, b) => b[1] - a[1]);
		const [top, second] = [sorted[0], sorted[1]?.[1] ?? 0];
		if (top && top[1] > second && !folded.has(top[0]))
			putIn.set(top[0], (putIn.get(top[0]) ?? 0) - (top[1] - second));
		bets = new Map();
	};
	let street = "preflop";
	for (const a of record.actions) {
		if (a.street !== street) {
			endStreet();
			street = a.street;
		}
		const bet = bets.get(a.seat) ?? 0;
		// `onStreet` is false for an ante, which is put in but is no bet on the street.
		const pay = (n: number, onStreet = true) => {
			putIn.set(a.seat, (putIn.get(a.seat) ?? 0) + n);
			if (onStreet) bets.set(a.seat, bet + n);
		};
		if (a.type === "post") {
			if (a.kind === "dead" || (a.kind === "ante" && record.anteType === "bb"))
				dead += a.amount;
			else pay(a.amount, a.kind !== "ante");
		}
		if (a.type === "call") pay(a.amount);
		if (a.type === "bet" || a.type === "raise") pay(a.amount - bet);
		if (a.type === "fold") folded.add(a.seat);
	}
	endStreet();
	return { putIn, dead };
};
const problems = (record: HandRecord, states: State[]) => {
	const total = record.seats.reduce((n, p) => n + p.stack, 0);
	const found: string[] = [];
	if (
		states.some(
			(s) =>
				s.players.reduce((n, p) => n + p.stack, 0) +
					s.pots.reduce((n, p) => n + p.amount, 0) !==
				total,
		)
	)
		found.push("chips not conserved");
	const s = states[states.length - 1];
	if (s.pots.some((p) => !p.eligible.length)) found.push("pot nobody can win");
	try {
		awardPots(s, { rank: (seat) => seat });
		// Once the betting is over, a player with the best hand wins from each
		// player exactly what that player put in, up to what the winner could
		// have put in (all of their stack but their dead posts), and the dead
		// money: no less, and no more.
		const { putIn, dead } = ledger(record);
		const deadOf = (seat: number) =>
			record.actions.reduce(
				(n, a) =>
					a.type === "post" &&
					a.seat === seat &&
					(a.kind === "dead" || (a.kind === "ante" && record.anteType === "bb"))
						? n + a.amount
						: n,
				0,
			);
		// The betting is over when nobody is to act once the posts are done,
		// that is after a player has acted, or when the flop could be dealt.
		const over =
			s.toAct === null &&
			(record.actions.some((a) => a.type !== "post") ||
				!!record.board.flop ||
				!validate({ ...record, board: { flop: ["2c", "7d", "9h"] } }).length);
		for (const best of s.players.filter((p) => over && !p.folded)) {
			const start = record.seats.find((p) => p.seat === best.seat)?.stack ?? 0;
			const most = start - deadOf(best.seat);
			const won = awardPots(s, {
				rank: (seat) => (seat === best.seat ? 1 : 0),
			})[best.seat];
			const limit =
				dead + [...putIn.values()].reduce((n, c) => n + Math.min(c, most), 0);
			if (won !== limit)
				found.push(`seat ${best.seat} wins ${won}, not its limit ${limit}`);
		}
	} catch (e) {
		found.push(String(e));
	}
	return found;
};

describe("every accepted record ends with pots that can be awarded (#47)", () => {
	it("no random record ends with a pot nobody can win", () => {
		// 2 to 6 seats, several stacks, antes of each kind, extra and dead
		// posts, straddles and all-in folds, every prefix of each record.
		// Such records are rare: on main this seed finds 2 in about 2,850.
		const rand = random(1);
		let records = 0;
		const failures: HandRecord[] = [];
		for (let i = 0; i < 3_000; i++) {
			const record = randomRecord(engine, rand);
			if (!record) continue;
			for (let k = 0; k <= record.actions.length; k++) {
				const prefix = { ...record, actions: record.actions.slice(0, k) };
				if (validate(prefix).length) continue;
				records++;
				if (problems(prefix, replay(prefix)).length) failures.push(prefix);
			}
		}
		expect(failures.slice(0, 3)).toEqual([]);
		expect(records).toBeGreaterThan(2_000);
	}, 60_000);

	// The walk covers small tables, every forced-post layout the engine
	// accepts on them (extra live and dead posts, short blinds, antes,
	// straddles and re-straddles from any seat) and every order of play before
	// the flop, all-in folds (#40) included. On main it finds 56 records that
	// end with a pot nobody can win, every one with an extra big blind.
	it.runIf(!!env?.HAND_REPLAYER_WALK)(
		"no record in a walk over small hands ends with a pot nobody can win",
		() => {
			let records = 0;
			const failures: HandRecord[] = [];
			const budget = { records: 400_000, deadline: Date.now() + 110_000 };
			for (const table of tables([1, 3, 9], [2, 3]))
				for (const posts of layouts(engine, table))
					walk(
						engine,
						table,
						posts,
						(record, states) => {
							records++;
							if (problems(record, states).length) failures.push(record);
						},
						budget,
						"preflop",
					);
			expect(failures.slice(0, 3)).toEqual([]);
			// The walk ran to the end, over every layout, and not a handful of
			// records.
			expect(budget.records).toBeGreaterThan(0);
			expect(Date.now()).toBeLessThan(budget.deadline);
			expect(records).toBeGreaterThan(100_000);
		},
		120_000,
	);
});
