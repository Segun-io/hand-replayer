import { formatAmount, type HandRecord } from "@hand-replayer/engine";
import { buildTimeline, type Timeline } from "@hand-replayer/table";
import {
	fixtures,
	foldShows,
	runTwice,
	sidePotShowdown,
} from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import {
	awaitsHands,
	equityRun,
	leavesOutHands,
	NEEDS_TWO_HANDS,
	platesShowEquity,
	seenAt,
	spotAt,
} from "./equity";
import { type LogRow, logRows, namesOf, rowWords } from "./hand-text";
import { type VideoOptions, videoPlan } from "./video/frames";

// What the page works out and says while cards are hidden until they were
// shown (issue #46): equity counts only hands that are face up, and the log
// names hole cards only at the step that shows them.

const shown = (record: HandRecord) => buildTimeline(record);
const all = (record: HandRecord) =>
	buildTimeline(record, { showCards: "known" });
const stepOfKind = (timeline: Timeline, kind: string) =>
	timeline.frames.findIndex((f) => f.kind === kind);
const foldStep = (timeline: Timeline, seat: number) =>
	timeline.frames.findIndex((f) => {
		const action = timeline.record.actions[f.actions[0]];
		return (
			f.kind === "action" && action.type === "fold" && action.seat === seat
		);
	});
/** Every card a spot uses: its hands, its board and the cards out of the deck. */
const cardsUsed = (timeline: Timeline, step: number) => {
	const spot = spotAt(timeline, step);
	return spot ? [...spot.hands.flat(), ...spot.dead] : [];
};

describe("equity with cards hidden until they were shown", () => {
	it("is the same as before with every known hand shown", () => {
		// The spots of every fixture, as `main` worked them out: from the hands
		// the record knows, whatever was shown.
		for (const { record } of fixtures) {
			const timeline = all(record);
			for (const frame of timeline.frames) {
				const state = timeline.states[frame.state];
				const known = state.players.filter((p) => timeline.known[p.seat]);
				const live = known.filter((p) => !p.folded);
				const spot = spotAt(timeline, frame.step);
				if (live.length < 2) expect(spot).toBeNull();
				else {
					expect(spot?.seats).toEqual(live.map((p) => p.seat));
					expect(spot?.hands).toEqual(
						live.map((p) => [...(timeline.known[p.seat] ?? [])]),
					);
				}
			}
		}
	});

	it("has no spot until two hands are face up, then the spot of every known hand", () => {
		const hidden = shown(sidePotShowdown);
		const open = all(sidePotShowdown);
		const showdown = stepOfKind(hidden, "showdown");
		for (let step = 0; step < showdown; step++) {
			expect(spotAt(hidden, step)).toBeNull();
			expect(awaitsHands(hidden, step)).toBe(true);
			expect(leavesOutHands(hidden, step)).toBe(false);
		}
		// With every hand shown there is equity from the deal.
		expect(spotAt(open, 0)?.seats).toEqual([3, 4, 6]);
		// From the step that turns the hands over, the two views are the same.
		for (let step = showdown; step < hidden.frames.length; step++) {
			expect(spotAt(hidden, step)).toEqual(spotAt(open, step));
			expect(spotAt(hidden, step)).not.toBeNull();
			expect(awaitsHands(hidden, step)).toBe(false);
		}
	});

	it("uses no card of a hand that is face down, as a hand or as a card out of the deck", () => {
		for (const { record } of fixtures) {
			const timeline = shown(record);
			for (const frame of timeline.frames) {
				const faceUp = new Set(
					record.seats
						.filter((s) => seenAt(timeline, frame.step, s.seat))
						.flatMap((s) => [...(timeline.known[s.seat] ?? [])]),
				);
				// A run's own board cards are out of the deck for the other run.
				const board = new Set([
					...Object.values(record.board).flat(),
					...Object.values(record.secondBoard ?? {}).flat(),
				]);
				for (const card of cardsUsed(timeline, frame.step))
					expect(faceUp.has(card) || board.has(card)).toBe(true);
			}
		}
	});

	it("counts a folded player's shown cards as out of the deck, from the fold on", () => {
		// The fixture with its last hand shown where it mucked: the hero and the
		// big blind are face up at the showdown, after the small blind folded
		// and showed on the turn.
		const record: HandRecord = {
			...foldShows,
			showdown: [
				{ seat: 2, type: "show", cards: ["As", "Ks"] },
				{ seat: 1, type: "show", cards: ["9h", "9c"] },
				{ seat: 3, type: "show", cards: ["Qd", "Js"] },
			],
		};
		const timeline = shown(record);
		const showdown = stepOfKind(timeline, "showdown");
		expect(foldStep(timeline, 2)).toBeLessThan(showdown);
		expect(spotAt(timeline, showdown - 1)).toBeNull();
		expect(spotAt(timeline, showdown)).toMatchObject({
			seats: [1, 3],
			hands: [
				["9h", "9c"],
				["Qd", "Js"],
			],
			dead: ["As", "Ks"],
		});
		// The same fold without the show: the cards stay face down, and are
		// used for nothing, though the record knows them.
		const quiet = shown({ ...record, showdown: record.showdown?.slice(1) });
		expect(quiet.known[2]).toEqual(["As", "Ks"]);
		expect(spotAt(quiet, showdown)).toMatchObject({ seats: [1, 3], dead: [] });
		// With every known hand shown they are out of the deck either way.
		expect(
			spotAt(all({ ...record, showdown: record.showdown?.slice(1) }), showdown),
		).toMatchObject({ seats: [1, 3], dead: ["As", "Ks"] });
	});

	it("has no equity at all in a hand where no second hand is ever face up", () => {
		// The fixture as it is: one hand folds and shows, the other mucks.
		const timeline = shown(foldShows);
		for (const frame of timeline.frames) {
			expect(spotAt(timeline, frame.step)).toBeNull();
			// A player still in has cards face down at every step, to the end.
			expect(awaitsHands(timeline, frame.step)).toBe(true);
		}
		// With every known hand shown the same hand has equity from the deal.
		expect(spotAt(all(foldShows), 0)?.seats).toEqual([1, 2, 3]);
		expect(NEEDS_TWO_HANDS).toBe(
			"Equity needs two hands face up, and cards stay face down until they were shown.",
		);
	});

	it("says equity counts only the known hands when a hand still in is face down beside two that are up", () => {
		// All in on the turn three ways; one of the three mucks at the end, so
		// it stays face down while the other two are turned over.
		const record: HandRecord = {
			...sidePotShowdown,
			showdown: sidePotShowdown.showdown?.map((e) =>
				e.seat === 6 ? { seat: 6, type: "muck" as const } : e,
			),
			seats: sidePotShowdown.seats.map((s) =>
				s.seat === 6 ? { ...s, cards: ["9c", "9d"] as const } : s,
			),
		};
		const timeline = shown(record);
		const showdown = stepOfKind(timeline, "showdown");
		expect(spotAt(timeline, showdown)?.seats).toEqual([3, 4]);
		expect(cardsUsed(timeline, showdown)).not.toContain("9c");
		expect(leavesOutHands(timeline, showdown)).toBe(true);
		expect(awaitsHands(timeline, showdown)).toBe(false);
		// With every known hand shown, all three count and nothing is left out.
		expect(spotAt(all(record), showdown)?.seats).toEqual([3, 4, 6]);
		expect(leavesOutHands(all(record), showdown)).toBe(false);
	});

	it("doesn't wait for hands when nobody else is in", () => {
		// Before the flop every seat is in and face down; once only the hero is
		// left there is nothing to wait for.
		const record: HandRecord = {
			...foldShows,
			actions: [
				...foldShows.actions.slice(0, 4),
				{ seat: 2, street: "preflop", type: "fold" },
				{ seat: 3, street: "preflop", type: "fold" },
			],
			board: {},
			showdown: [],
			rake: 0,
		};
		const timeline = shown(record);
		expect(awaitsHands(timeline, 0)).toBe(true);
		expect(awaitsHands(timeline, timeline.frames.length - 1)).toBe(false);
	});
});

describe("the plates of a hand run twice", () => {
	it("carry equity on every step but the one that pays the second run", () => {
		const timeline = all(runTwice);
		const last = timeline.frames.length - 1;
		expect(timeline.frames[last]).toMatchObject({ kind: "award", run: 2 });
		expect(
			timeline.frames.map((f) => platesShowEquity(timeline, f.step)),
		).toEqual(timeline.frames.map((f) => f.step !== last));
		// The page's table of players still has the figures there, with its line.
		expect(spotAt(timeline, last)).not.toBeNull();
		expect(equityRun(timeline, last)).toBe(2);
	});

	it("carry it on every step of a hand with one board", () => {
		const timeline = all(sidePotShowdown);
		expect(
			timeline.frames.every((f) => platesShowEquity(timeline, f.step)),
		).toBe(true);
	});
});

describe("the log's hole cards", () => {
	const rowsOf = (timeline: Timeline, anonymize = false) =>
		logRows(timeline, namesOf(timeline, anonymize), (n) =>
			formatAmount(n, timeline.record),
		);
	const named = (row: LogRow) => [
		...row.cards,
		...(row.hands ?? []).flatMap((h) => h.cards),
	];

	it("says a fold that shows, with the cards, on the fold's row", () => {
		const timeline = shown(foldShows);
		const rows = rowsOf(timeline);
		const fold = rows[foldStep(timeline, 2)];
		expect(fold).toMatchObject({
			kind: "action",
			text: "Okafor folds and shows",
			cards: ["As", "Ks"],
		});
		expect(rowWords(fold)).toBe("Okafor folds and shows A♠︎ K♠︎");
		// A fold that shows nothing says only that, also when the record knows
		// the cards (the mucked hand's are known; this player's are not).
		expect(rows[foldStep(timeline, 5)]).toMatchObject({
			text: "Maro folds",
			cards: [],
		});
	});

	it("lists who shows and who mucks on the showdown's row", () => {
		const timeline = shown(foldShows);
		const row = rowsOf(timeline)[stepOfKind(timeline, "showdown")];
		expect(row.text).toBe("Showdown");
		// The folded player's show is on the fold's row, not here; the mucked
		// hand is named without the cards the record has for it.
		expect(row.hands).toEqual([
			{ text: "Brannigan shows", cards: ["9h", "9c"] },
			{ text: "Lindqvist mucks", cards: [] },
		]);
		expect(rowWords(row)).toBe(
			"Showdown: Brannigan shows 9♥︎ 9♣︎, Lindqvist mucks",
		);
		expect(rowsOf(timeline, true)[row.step].hands?.map((h) => h.text)).toEqual([
			"Hero shows",
			"Villain BB mucks",
		]);
	});

	it("names a hand's cards on no row before the step that shows it", () => {
		for (const { record } of fixtures) {
			const timeline = shown(record);
			const rows = rowsOf(timeline);
			for (const seat of record.seats) {
				const cards = timeline.known[seat.seat];
				if (!cards) continue;
				const at = timeline.shownAt[seat.seat];
				for (const row of rows) {
					const names = cards.some((c) => named(row).includes(c));
					// Board cards are never hole cards, so a row names a hand's
					// cards only on the step the record shows them.
					expect(names).toBe(row.step === at);
				}
			}
		}
	});

	it("is the same rows whichever cards the table has face up", () => {
		for (const { record } of fixtures)
			expect(rowsOf(shown(record))).toEqual(rowsOf(all(record)));
	});

	it("puts an all-in's shows on the step that turns the hands over, and a later muck on its own", () => {
		const record: HandRecord = {
			...sidePotShowdown,
			showdown: sidePotShowdown.showdown?.map((e) =>
				e.seat === 6 ? { seat: 6, type: "muck" as const } : e,
			),
		};
		const timeline = shown(record);
		const rows = rowsOf(timeline).filter((row) => row.kind === "showdown");
		expect(rows.map((row) => row.hands?.map((h) => h.text))).toEqual([
			["Ines_R shows", "NightOwl88 shows"],
			["Okonkwo mucks"],
		]);
		// Cards are still to come between the two.
		expect(rows[1].step).toBeGreaterThan(rows[0].step + 1);
	});
});

describe("a video with cards hidden until they were shown", () => {
	const options: VideoOptions = {
		ratio: "9:16",
		speed: 1,
		units: "chips",
		theme: "dark",
		notes: true,
		stats: true,
	};

	it("is as long as the video with every hand shown, frame for frame", () => {
		for (const { record } of fixtures) {
			const a = videoPlan(shown(record), options, namesOf(shown(record), true));
			const b = videoPlan(all(record), options, namesOf(all(record), true));
			expect(a.duration).toBe(b.duration);
			expect(a.frameCount).toBe(b.frameCount);
		}
	});

	it("says equity counts only the known hands on the steps of its own view", () => {
		// Hidden: equity starts at the all-in, where every player left is face
		// up, so the line never shows. Shown: it shows before the flop, while
		// players the record doesn't know are still in.
		const equity = (timeline: Timeline) =>
			timeline.frames.map((f) =>
				spotAt(timeline, f.step) ? { 3: 0.4, 4: 0.3, 6: 0.3 } : undefined,
			);
		const hidden = shown(sidePotShowdown);
		const open = all(sidePotShowdown);
		expect(
			videoPlan(hidden, options, namesOf(hidden, true), equity(hidden))
				.captions,
		).toEqual([]);
		expect(
			videoPlan(open, options, namesOf(open, true), equity(open)).captions,
		).toHaveLength(1);
	});
});
