import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
	type HandRecord,
	parseGGPoker,
	parsePokerStars,
} from "@hand-replayer/engine";
import { describe, expect, it } from "vitest";
import { crowdedHand } from "../test/hands";
import { fixtures } from "./fixtures";
import {
	buildTimeline,
	type ShowCards,
	sceneAt,
	type Timeline,
} from "./timeline";

/**
 * What every step of a hand shows once it stands still, pinned.
 *
 * `settled.pins.json` was written from the timeline as it was before the
 * table's motion was changed (issue #108, from `main` at df95546), and holds a
 * digest of every settled step of every hand below, in both views of the hole
 * cards. The `francs` fixture came later (issue #117), and its pins were
 * added then, with every other pin left as it was. A change to how the table moves (a tween, a hold, an easing) must
 * leave every digest as it is: only the way from one step to the next is
 * motion, and where a step ends up is the hand.
 *
 * A digest covers the step itself (its kind, street, engine state, actions,
 * run, note and reading time, and what moves into it, without the moments of
 * the moves) and the whole scene at the step's `settled` time: every seat's
 * stack, bet, cards, tag and turn, the board, the pots and the note. The
 * first digest of a hand covers what the timeline says about the whole hand:
 * how it ended, who is paid what, and when each hand was shown.
 *
 * A change that means to alter what a settled step shows rewrites the pins,
 * with `UPDATE_SETTLED_PINS=1 pnpm --filter @hand-replayer/table test settled`,
 * and says so.
 */
const PINS = new URL("./settled.pins.json", import.meta.url);
const VIEWS: ShowCards[] = ["shown", "known"];

const repo = (path: string) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

/** Every hand of a hand-history file in the repo, read by its site's parser. */
const fromText = (path: string): [string, HandRecord][] => {
	const text = repo(path);
	const site = /pokerstars/i.test(path) ? parsePokerStars : parseGGPoker;
	const name = path.replace(/^.*\/(\w+)\/(?:fixtures\/)?/, "$1/");
	return site(text).hands.map((record, i) => [`${name}#${i + 1}`, record]);
};

const HANDS: Record<string, HandRecord> = Object.fromEntries([
	// The table's own fixtures, which the dev route and the screenshots draw.
	...fixtures.map(({ id, record }): [string, HandRecord] => [id, record]),
	// The most a table holds, for every number of seats.
	...[2, 3, 4, 5, 6, 7, 8, 9].flatMap((seats): [string, HandRecord][] => [
		[`crowded-${seats}-preflop-twice`, crowdedHand(seats, "preflop", true)],
		[`crowded-${seats}-flop`, crowdedHand(seats, "flop", false)],
		[`crowded-${seats}-turn-twice`, crowdedHand(seats, "turn", true)],
	]),
	// The sample hands the page's tests paste, and the parsers' own.
	...[
		"docs/research/samples/pokerstars_mtt.txt",
		"docs/research/samples/pokerstars_cash.txt",
		"docs/research/samples/ggpoker_cash.txt",
		"docs/research/samples/ggpoker_mtt_synthetic.txt",
		"docs/research/gtow/pokerstars_cash_6max_3bet.txt",
		"docs/research/gtow/pokerstars_mtt_8max_bbante_allin.txt",
		"docs/research/gtow/ggpoker_mtt_8max.txt",
		"packages/engine/src/pokerstars/fixtures/ante_allin_sitting_out_folds.txt",
		"packages/engine/src/pokerstars/fixtures/bb_allin_after_ante_folds.txt",
		"packages/engine/src/pokerstars/fixtures/cash_9max_hero_folds_turn.txt",
		"packages/engine/src/pokerstars/fixtures/cash_2008_no_currency_code.txt",
		"packages/engine/src/pokerstars/fixtures/cash_heads_up_trailing_spaces.txt",
		"packages/engine/src/pokerstars/fixtures/dead_blind_sitting_out.txt",
		"packages/engine/src/pokerstars/fixtures/ends_preflop.txt",
		"packages/engine/src/pokerstars/fixtures/game_header_three_allins_side_pots.txt",
		"packages/engine/src/pokerstars/fixtures/heads_up.txt",
		"packages/engine/src/pokerstars/fixtures/sb_allin_sitting_out_all_fold.txt",
		"packages/engine/src/pokerstars/fixtures/short_bb_allin_raise_over_call.txt",
		"packages/engine/src/pokerstars/fixtures/side_pots_3way_allin.txt",
		"packages/engine/src/pokerstars/fixtures/split_pot.txt",
		"packages/engine/src/pokerstars/fixtures/uncalled_bet.txt",
		"packages/engine/src/ggpoker/fixtures/ev_cashout.txt",
		"packages/engine/src/ggpoker/fixtures/mtt_2020_total_pot_no_parts.txt",
		"packages/engine/src/ggpoker/fixtures/mtt_bb_ante.txt",
		"packages/engine/src/ggpoker/fixtures/multiway_allin.txt",
		"packages/engine/src/ggpoker/fixtures/restraddle.txt",
		"packages/engine/src/ggpoker/fixtures/run_it_twice.txt",
		"packages/engine/src/ggpoker/fixtures/side_pot_rake.txt",
		"packages/engine/src/ggpoker/fixtures/straddle.txt",
		"packages/engine/src/ggpoker/fixtures/straddle_big_blind.txt",
		"packages/engine/src/ggpoker/fixtures/straddle_button.txt",
		"packages/engine/src/ggpoker/fixtures/straddle_cutoff.txt",
	].flatMap(fromText),
]);

/** JSON with every object's keys in order, so only content changes it. */
const stable = (value: unknown) =>
	JSON.stringify(value, (_, v) =>
		v && typeof v === "object" && !Array.isArray(v)
			? Object.fromEntries(
					Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
				)
			: v,
	);
const digest = (value: unknown) =>
	createHash("sha256").update(stable(value)).digest("hex").slice(0, 10);

/**
 * The sizes of the whole hand, less the to-act figures (`HandAmounts.turn`):
 * they came later (issue #161), the engine's `stats()` works them out and
 * `turn.test.ts` checks them, and they show on a step only in the callout.
 */
const amountsOf = ({ turn: _, ...amounts }: Timeline["amounts"]) => amounts;

/** What the timeline says of the whole hand, then of each step standing still. */
const settledParts = (timeline: Timeline): unknown[] => [
	{
		outcome: timeline.outcome,
		runs: timeline.runs,
		amounts: amountsOf(timeline.amounts),
		shownAt: timeline.shownAt,
		faceUpFrom: timeline.faceUpFrom,
		positions: timeline.positions,
		steps: timeline.frames.length,
	},
	...timeline.frames.map(
		({ start: _s, settled, end: _e, tweens, ...step }) => ({
			step,
			// What moves into the step, without when: the moments are motion.
			moves: tweens.map(({ begin: _b, finish: _f, ...move }) => move),
			scene: (({ amounts, ...scene }) => ({
				...scene,
				amounts: amountsOf(amounts),
			}))(sceneAt(timeline, settled)),
		}),
	),
];

const digests = (record: HandRecord) =>
	Object.fromEntries(
		VIEWS.map((showCards) => [
			showCards,
			settledParts(buildTimeline(record, { showCards })).map(digest).join(" "),
		]),
	);

if (process.env.UPDATE_SETTLED_PINS)
	writeFileSync(
		PINS,
		`${JSON.stringify(
			Object.fromEntries(
				Object.entries(HANDS).map(([id, record]) => [id, digests(record)]),
			),
			null,
			"\t",
		)}\n`,
	);

const pins: Record<string, Record<ShowCards, string>> = JSON.parse(
	readFileSync(PINS, "utf8"),
);

describe("every settled step is the one pinned before the motion changed", () => {
	it("has a pin for each hand, and a hand for each pin", () => {
		expect(Object.keys(pins)).toEqual(Object.keys(HANDS));
		// 10 fixtures, 24 crowded hands and the hands of 32 files.
		expect(Object.keys(HANDS).length).toBeGreaterThanOrEqual(66);
	});

	it.each(Object.keys(HANDS))("%s", (id) => {
		const now = digests(HANDS[id]);
		for (const view of VIEWS) {
			const was = pins[id][view].split(" ");
			const is = now[view].split(" ");
			// The hand has the steps it had.
			expect(is.length, `${id}, ${view}: steps`).toBe(was.length);
			// Which parts differ: 0 is the whole hand, n is step n - 1 settled.
			expect(
				is.flatMap((d, i) => (d === was[i] ? [] : [i])),
				`${id}, ${view}: the hand (0) or the settled steps (n is step n - 1) that changed`,
			).toEqual([]);
		}
	});

	it("is a scene with nothing in flight, and the same to the end of its hold", () => {
		for (const { record } of fixtures) {
			const timeline = buildTimeline(record);
			for (const frame of timeline.frames) {
				const still = sceneAt(timeline, frame.settled);
				expect(still).toMatchObject({ progress: 1, flights: [] });
				expect({
					...sceneAt(timeline, frame.end - 1),
					noteRead: still.noteRead,
				}).toEqual(still);
			}
		}
	});
});
