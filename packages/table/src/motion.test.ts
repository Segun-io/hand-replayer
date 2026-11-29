import { readFileSync } from "node:fs";
import type { HandRecord } from "@hand-replayer/engine";
import { describe, expect, it } from "vitest";
import { crowdedHand, typicalHand } from "../test/hands";
import { fixtures, foldShows, foldShowsLate } from "./fixtures";
import {
	buildTimeline,
	DURATIONS,
	type Frame,
	INSTANT,
	playLength,
	realTimeAt,
	type Scene,
	type ShowCards,
	sceneAt,
	type Timeline,
	type Timing,
	timingAt,
} from "./timeline";

// The table's motion (issue #108): quick moves, and holds that set the pace.
// The figures are the brief's, `docs/design/table.md` under "Motion".

const SPEEDS = [0.5, 1, 2, 4];
const VIEWS: ShowCards[] = ["shown", "known"];
const HANDS: [string, HandRecord][] = [
	["typical", typicalHand],
	...fixtures.map(({ id, record }): [string, HandRecord] => [id, record]),
	["crowded, all in before the flop", crowdedHand(9, "preflop", true)],
	["crowded, all in on the turn", crowdedHand(6, "turn", false)],
];
const timelines = HANDS.flatMap(([id, record]) =>
	VIEWS.map(
		(showCards) =>
			[`${id}, ${showCards}`, buildTimeline(record, { showCards })] as const,
	),
);
const tweenOf = (f: Frame) => f.settled - f.start;
const holdOf = (f: Frame) => f.end - f.settled;
const seatOf = (scene: Scene, seat: number) => {
	const found = scene.seats.find((s) => s.seat === seat);
	if (!found) throw new Error(`No seat ${seat}`);
	return found;
};
const actionOf = (timeline: Timeline, frame: Frame) =>
	timeline.record.actions[frame.actions[0]];

describe("the brief's motion table", () => {
	/** The row of the brief's table that gives each of `DURATIONS`. */
	const ROWS: Record<string, Timing> = {
		Deal: "deal",
		"Blinds and antes": "posts",
		Fold: "fold",
		"Check, call, bet, raise, all-in": "action",
		"Fold that shows": "show",
		Street: "street",
		Showdown: "showdown",
		Award: "award",
	};
	const brief = readFileSync(
		new URL("../../../docs/design/table.md", import.meta.url),
		"utf8",
	);
	const motion = brief.slice(
		brief.indexOf("\n## Motion\n"),
		brief.indexOf("\n## Components and their states\n"),
	);
	/** The cells of the first table under "Motion", a row at a time. */
	const lines = motion.split("\n");
	const head = lines.findIndex((line) => line.startsWith("| Step |"));
	const rows = lines
		.slice(head)
		.filter((_, i, all) => all.slice(0, i + 1).every((l) => l.startsWith("|")))
		.map((line) =>
			line
				.split("|")
				.slice(1, -1)
				.map((cell) => cell.trim()),
		);
	const ms = (cell: string) => Number(/^(\d+)ms/.exec(cell)?.[1]);

	it("gives a tween, an easing and a hold for every kind of step, and `DURATIONS` has the same", () => {
		const [header, , ...steps] = rows;
		expect(header.slice(0, 5)).toEqual([
			"Step",
			"What moves",
			"Tween",
			"Easing",
			"Hold",
		]);
		expect(steps.map((cells) => cells[0])).toEqual(Object.keys(ROWS));
		expect(Object.values(ROWS).sort()).toEqual(Object.keys(DURATIONS).sort());
		for (const [step, moves, tween, easing, hold] of steps) {
			expect(moves.length, step).toBeGreaterThan(20);
			expect(easing, step).toMatch(/In and out|Out|Steady turn/);
			expect({ step, tween: ms(tween), hold: ms(hold) }).toEqual({
				step,
				...DURATIONS[ROWS[step]],
			});
		}
	});

	it("says what was before: the old tween and hold of each kind", () => {
		const before = Object.fromEntries(
			rows.slice(2).map((cells) => [ROWS[cells[0]], cells[6]]),
		);
		expect(before).toEqual({
			deal: "700 + 500ms",
			posts: "500 + 700ms",
			fold: "350 + 750ms",
			action: "350 + 750ms",
			show: "350 + 750ms",
			street: "900 + 800ms",
			showdown: "600 + 1200ms",
			award: "900 + 1800ms",
		});
	});

	it("names 100ms as its instant, which is `INSTANT`, under the 150ms the issue allows", () => {
		expect(motion).toContain("is over in **100ms**");
		expect(INSTANT).toBe(100);
		expect(INSTANT).toBeLessThan(150);
		expect(
			(["posts", "fold", "action"] as const).map((k) => DURATIONS[k].tween),
		).toEqual([INSTANT, INSTANT, INSTANT]);
	});

	it("gives the ordinary hand's length at each speed, which is how long it plays", () => {
		const typical = buildTimeline(typicalHand);
		expect(typical.frames).toHaveLength(22);
		expect(playLength(typical, 1)).toBe(20100);
		expect(motion).toContain(
			"plays in **20.1 s** at 1×, where it took 28.5 s. Of that, 4.8 s is motion and 15.3 s",
		);
		expect(typical.frames.reduce((n, f) => n + tweenOf(f), 0)).toBe(4800);
		expect(typical.frames.reduce((n, f) => n + holdOf(f), 0)).toBe(15300);
		const table = Object.fromEntries(
			lines
				.filter((line) => /^\| (0\.5|1|2|4)× \|/.test(line))
				.map((line) => {
					const cells = line.split("|").map((cell) => cell.trim());
					return [cells[1], cells.slice(2, 7)];
				}),
		);
		expect(table).toEqual({
			"0.5×": ["200ms", "1.2 s", "1.6 s", "2.6 s", "40.2 s"],
			"1×": ["100ms", "0.6 s", "0.8 s", "1.3 s", "20.1 s"],
			"2×": ["50ms", "0.3 s", "0.4 s", "0.65 s", "10.05 s"],
			"4×": ["25ms", "0.15 s", "0.2 s", "0.33 s", "5.03 s"],
		});
		const all = (k: Timing) => DURATIONS[k].tween + DURATIONS[k].hold;
		// The table's seconds are the lengths, rounded to a hundredth.
		const seconds = (cell: string, ms: number) =>
			expect(Math.abs(Number.parseFloat(cell) - ms / 1000), cell).toBeLessThan(
				0.0051,
			);
		for (const speed of SPEEDS) {
			const [move, fold, action, street, hand] = table[`${speed}×`];
			expect(move).toBe(`${INSTANT / speed}ms`);
			seconds(fold, all("fold") / speed);
			seconds(action, all("action") / speed);
			seconds(street, all("street") / speed);
			seconds(hand, playLength(typical, speed));
		}
	});
});

describe("a step's times", () => {
	it("are its timing's tween and hold, one step after another", () => {
		for (const [id, timeline] of timelines) {
			let clock = 0;
			for (const frame of timeline.frames) {
				const timing = timingAt(timeline, frame.step);
				expect([
					id,
					frame.step,
					timing,
					frame.start,
					tweenOf(frame),
					holdOf(frame),
				]).toEqual([
					id,
					frame.step,
					timing,
					clock,
					DURATIONS[timing].tween,
					DURATIONS[timing].hold,
				]);
				clock = frame.end;
			}
			expect(timeline.duration).toBe(clock);
		}
	});

	it("go by the kind of step, with a fold apart from the other actions", () => {
		const typical = buildTimeline(typicalHand);
		expect(typical.frames.map((f) => timingAt(typical, f.step))).toEqual([
			"deal",
			"posts",
			"fold",
			"fold",
			"action",
			"fold",
			"fold",
			"action",
			"street",
			...Array(3).fill("action"),
			"street",
			...Array(3).fill("action"),
			"street",
			...Array(3).fill("action"),
			"showdown",
			"award",
		]);
		// Every step that isn't an action is timed by its kind.
		for (const [, timeline] of timelines)
			for (const frame of timeline.frames) {
				const timing = timingAt(timeline, frame.step);
				if (frame.kind !== "action") expect(timing).toBe(frame.kind);
				else if (timing !== "show")
					expect(timing).toBe(
						actionOf(timeline, frame).type === "fold" ? "fold" : "action",
					);
			}
	});

	it("give a fold that shows its cards the time to turn them, in both views of the cards", () => {
		const shown = buildTimeline(foldShows);
		const fold = shown.frames.find(
			(f) => f.kind === "action" && shown.shownAt[2] === f.step,
		);
		if (!fold) throw new Error("No fold that shows");
		expect(actionOf(shown, fold)).toMatchObject({ seat: 2, type: "fold" });
		expect(timingAt(shown, fold.step)).toBe("show");
		expect([tweenOf(fold), holdOf(fold)]).toEqual([300, 700]);
		expect(fold.tweens).toContainEqual(
			expect.objectContaining({ type: "flip", seat: 2 }),
		);
		// Half way through, the cards are half turned and half muted.
		expect(
			seatOf(sceneAt(shown, fold.start + 150), 2).cards.map((c) => [
				c.face,
				c.muted,
			]),
		).toEqual([
			[0.5, 0.5],
			[0.5, 0.5],
		]);
		// With every known hand face up the cards leave instead, on the same
		// clock: the times follow the record, not the view.
		const known = buildTimeline(foldShows, { showCards: "known" });
		expect(known.frames.map((f) => [f.start, f.settled, f.end])).toEqual(
			shown.frames.map((f) => [f.start, f.settled, f.end]),
		);
		expect(timingAt(known, fold.step)).toBe("show");
		// The same fold in a hand from GGPoker, where the cards are shown after
		// the betting, is a fold like any other.
		const late = buildTimeline(foldShowsLate);
		expect(timingAt(late, fold.step)).toBe("fold");
		expect(tweenOf(late.frames[fold.step])).toBe(INSTANT);
	});

	it("are the same whichever way up the cards are", () => {
		for (const [, record] of HANDS) {
			const [shown, known] = VIEWS.map((showCards) =>
				buildTimeline(record, { showCards }),
			);
			expect(known.frames.map((f) => [f.start, f.settled, f.end])).toEqual(
				shown.frames.map((f) => [f.start, f.settled, f.end]),
			);
		}
	});
});

describe("a fold, a betting action and the blinds land at once", () => {
	const instant = timelines.flatMap(([id, timeline]) =>
		timeline.frames
			.filter((f) =>
				["posts", "fold", "action"].includes(timingAt(timeline, f.step)),
			)
			.map((frame) => [id, timeline, frame] as const),
	);

	it("settle within the brief's instant, with nothing left in flight", () => {
		expect(instant.length).toBeGreaterThan(300);
		for (const [id, timeline, frame] of instant) {
			expect([id, frame.step, tweenOf(frame)]).toEqual([
				id,
				frame.step,
				INSTANT,
			]);
			const landed = sceneAt(timeline, frame.start + INSTANT);
			expect(landed).toMatchObject({
				step: frame.step,
				progress: 1,
				flights: [],
			});
			expect(landed).toEqual(sceneAt(timeline, frame.settled));
		}
	});

	it("say who acted and what they did from the step's first moment", () => {
		for (const [id, timeline, frame] of instant) {
			if (frame.kind !== "action") continue;
			const { seat, type } = actionOf(timeline, frame);
			const first = seatOf(sceneAt(timeline, frame.start + 1), seat);
			const still = seatOf(sceneAt(timeline, frame.settled), seat);
			// The tag, the plate and the stack are the settled step's already.
			expect([id, frame.step, first.tag]).toEqual([id, frame.step, still.tag]);
			expect(first.tag).toMatchObject({ fresh: true });
			expect(first.folded).toBe(type === "fold");
			expect(first.stack).toBe(still.stack);
		}
	});

	it("takes a fold's cards off the table in the instant, a fifth of the way to the middle at most", () => {
		let folds = 0;
		for (const [, timeline, frame] of instant) {
			const muck = frame.tweens.find((tw) => tw.type === "muck");
			if (muck?.type !== "muck") continue;
			folds++;
			expect(timingAt(timeline, frame.step)).toBe("fold");
			let travel = 0;
			let alpha = 1;
			for (let t = frame.start + 1; t < frame.settled; t += 3) {
				const cards = seatOf(sceneAt(timeline, t), muck.seat).cards;
				expect(cards).toHaveLength(2);
				// On their way out, never back: further and fainter every time.
				expect(cards[0].travel).toBeGreaterThanOrEqual(travel);
				expect(cards[0].alpha).toBeLessThanOrEqual(alpha);
				[{ travel, alpha }] = cards;
			}
			expect(travel).toBeGreaterThan(0.19);
			expect(travel).toBeLessThanOrEqual(0.2);
			expect(seatOf(sceneAt(timeline, frame.settled), muck.seat).cards).toEqual(
				[],
			);
		}
		expect(folds).toBeGreaterThan(60);
	});

	it("leaves a hand mucked at the showdown the showdown's time, and its way to the middle", () => {
		const timeline = buildTimeline(foldShows);
		const showdown = timeline.frames.find(
			(f) => f.kind === "showdown" && f.tweens.some((tw) => tw.type === "muck"),
		);
		const muck = showdown?.tweens.find((tw) => tw.type === "muck");
		if (!showdown || muck?.type !== "muck") throw new Error("No muck");
		expect(tweenOf(showdown)).toBe(400);
		const last = seatOf(sceneAt(timeline, showdown.settled - 1), muck.seat)
			.cards[0];
		expect(last.travel).toBeGreaterThan(0.59);
		expect(last.travel).toBeLessThanOrEqual(0.6);
	});
});

describe("nothing bounces or goes past its mark", () => {
	it("moves every card, chip and row from its start to its end once, never past either", () => {
		/** Whatever went outside 0 to 1, or back the way it came. */
		const wrong: string[] = [];
		for (const [id, timeline] of timelines)
			for (const frame of timeline.frames) {
				const at = `${id}, step ${frame.step}`;
				const unit = (n: number, what: string) => {
					if (!(n >= 0 && n <= 1)) wrong.push(`${at}: ${what} is ${n}`);
				};
				/** The last value of each thing that moves, by a name for it. */
				const last = new Map<string, number>();
				/** `value` has not gone back since the moment before. */
				const onward = (key: string, value: number, falls = false) => {
					const before = last.get(key);
					// Sums of floats: a move that stands still may differ by a hair.
					if (
						before !== undefined &&
						(falls ? before - value : value - before) < -1e-12
					)
						wrong.push(`${at}: ${key} went back, ${before} to ${value}`);
					last.set(key, value);
				};
				for (let i = 0; i <= 25; i++) {
					const scene = sceneAt(
						timeline,
						frame.start + (tweenOf(frame) * i) / 25,
					);
					for (const seat of scene.seats) {
						const tween = frame.tweens.find(
							(tw) =>
								(tw.type === "dealHole" ||
									tw.type === "flip" ||
									tw.type === "muck") &&
								tw.seat === seat.seat,
						);
						for (const card of seat.cards) {
							unit(card.face, "face");
							unit(card.alpha, "alpha");
							unit(card.travel, "travel");
							if (card.muted !== undefined) unit(card.muted, "muted");
						}
						const [card] = seat.cards;
						if (!card || !tween || scene.progress === 0) continue;
						const key = `${tween.type} ${seat.seat}`;
						if (tween.type === "flip") onward(`${key} face`, card.face);
						if (tween.type === "muck") onward(`${key} travel`, card.travel);
						if (tween.type === "dealHole") {
							onward(`${key} travel`, card.travel, true);
							onward(`${key} alpha`, card.alpha);
						}
					}
					for (const [name, cards] of [
						["board", scene.board],
						["second board", scene.runs?.board ?? []],
					] as const)
						for (const card of cards) {
							unit(card.alpha, `${name} alpha`);
							unit(card.drop, `${name} drop`);
							onward(`${name} ${card.card} drop`, card.drop, true);
						}
					for (const flight of scene.flights) {
						unit(flight.progress, "flight");
						onward(
							`flight ${JSON.stringify([flight.from, flight.to])}`,
							flight.progress,
						);
					}
					if (scene.runs) {
						unit(scene.runs.fork, "fork");
						onward("fork", scene.runs.fork);
					}
				}
			}
		expect(wrong).toEqual([]);
		// And it looked at moves of every kind.
		const kinds = new Set(
			timelines.flatMap(([, t]) =>
				t.frames.flatMap((f) => f.tweens.map((tw) => tw.type)),
			),
		);
		expect([...kinds].sort()).toEqual([
			"chips",
			"dealBoard",
			"dealHole",
			"flip",
			"fork",
			"muck",
		]);
	});
});

describe("the pace", () => {
	it("is a fifth to a third quicker than it was for every fixture", () => {
		// The lengths at 1× before the motion changed, from `main` at df95546,
		// without the notes' reading time.
		const before: Record<string, number> = {
			typical: 28500,
			"side-pot": 27400,
			"heads-up": 18400,
			"nine-handed": 31800,
			"final-table": 28500,
			"no-winner": 22500,
			"fold-shows": 29600,
			"fold-shows-late": 29600,
			"run-twice": 30200,
			"run-twice-preflop": 31900,
		};
		const now = Object.fromEntries(
			HANDS.filter(([id]) => id in before).map(([id, record]) => [
				id,
				buildTimeline(record).duration,
			]),
		);
		expect(now).toEqual({
			typical: 20100,
			"side-pot": 19500,
			"heads-up": 13100,
			"nine-handed": 21900,
			"final-table": 19900,
			"no-winner": 16300,
			"fold-shows": 21700,
			"fold-shows-late": 21300,
			"run-twice": 21500,
			"run-twice-preflop": 22400,
		});
		for (const [id, was] of Object.entries(before)) {
			expect(now[id] / was, id).toBeGreaterThan(0.66);
			expect(now[id] / was, id).toBeLessThan(0.8);
		}
	});

	it("keeps every tag on screen for 150ms or more at 4×, and 600ms at 1×", () => {
		const shortest = (speed: number) => {
			let least = Number.POSITIVE_INFINITY;
			for (const [, timeline] of timelines)
				for (const frame of timeline.frames) {
					if (frame.kind !== "action" || frame.read) continue;
					const { seat } = actionOf(timeline, frame);
					// The tag is up from the step's first moment to its last.
					for (const t of [frame.start + 1, frame.end - 1])
						expect(seatOf(sceneAt(timeline, t), seat).tag).toMatchObject({
							fresh: true,
						});
					least = Math.min(
						least,
						realTimeAt(timeline, frame.end, speed) -
							realTimeAt(timeline, frame.start, speed),
					);
				}
			return least;
		};
		expect(SPEEDS.map(shortest)).toEqual([1200, 600, 300, 150]);
	});
});
