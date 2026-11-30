import { readFileSync } from "node:fs";
import {
	awardPots,
	type HandRecord,
	parseGGPoker,
	payout,
	rankShowdown,
	replay,
	validate,
} from "@hand-replayer/engine";
import { describe, expect, it } from "vitest";
import { typicalHand } from "../test/hands";
import {
	finalTable,
	fixtures,
	foldShows,
	foldShowsLate,
	headsUpCash,
	nineHanded,
	runTwice,
	runTwicePreflop,
	sidePotShowdown,
} from "./fixtures";
import {
	advance,
	boardAt,
	buildTimeline,
	DURATIONS,
	HAND_OFF,
	handOffAt,
	holdLength,
	type Played,
	playLength,
	readingTime,
	realTimeAt,
	type Scene,
	sceneAt,
	showsLate,
	stepAt,
	type Timeline,
	timelineTimeAt,
	timingAt,
	withoutNotes,
} from "./timeline";
import { turnAt, turnStats } from "./turn";

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
const chipsInPlay = (record: HandRecord) =>
	sum(record.seats.map((s) => s.stack));
/** Every chip the scene shows, wherever it is. */
const chipsShown = (scene: Scene) =>
	sum(scene.seats.map((s) => s.stack + s.bet)) +
	scene.potChips +
	sum(scene.flights.map((f) => f.amount));
const seatOf = (scene: Scene, seat: number) => {
	const found = scene.seats.find((s) => s.seat === seat);
	if (!found) throw new Error(`No seat ${seat}`);
	return found;
};

describe("fixtures", () => {
	it.each(fixtures)("$id is a valid hand", ({ record }) => {
		expect(validate(record)).toEqual([]);
	});
});

describe("buildTimeline", () => {
	const timeline = buildTimeline(sidePotShowdown);
	const kinds = timeline.frames.map((f) => f.kind);

	it("gives one frame per step, in the order the hand is told", () => {
		expect(kinds).toEqual([
			"deal",
			"posts",
			...Array(6).fill("action"),
			"street",
			...Array(4).fill("action"),
			"street",
			...Array(4).fill("action"),
			"showdown",
			"street",
			"award",
		]);
		expect(timeline.frames.map((f) => f.step)).toEqual(kinds.map((_, i) => i));
	});

	it("groups every blind and ante into the posts step", () => {
		expect(timeline.frames[1].actions).toEqual([0, 1, 2]);
		expect(timeline.frames[2].actions).toEqual([3]);
	});

	it("runs frames back to back, each with a tween and a hold", () => {
		let clock = 0;
		for (const frame of timeline.frames) {
			expect(frame.start).toBe(clock);
			expect(frame.settled).toBeGreaterThan(frame.start);
			expect(frame.end).toBeGreaterThan(frame.settled);
			clock = frame.end;
		}
		expect(timeline.duration).toBe(clock);
	});

	it("shows hands before the board runs out when everyone is all in", () => {
		const showdown = kinds.indexOf("showdown");
		// The step is on the street the hands were shown on, not the last one.
		expect(timeline.frames[showdown].street).toBe("turn");
		expect(timeline.frames[showdown + 1]).toMatchObject({
			kind: "street",
			street: "river",
		});
		const scene = sceneAt(timeline, timeline.frames[showdown].settled);
		expect(scene.board).toHaveLength(4);
		expect(seatOf(scene, 3).cards.map((c) => [c.card, c.face])).toEqual([
			["Ad", 1],
			["Ac", 1],
		]);
		// The bets stay in front of the players until the river is dealt.
		expect(seatOf(scene, 3).bet).toBe(49600);
	});

	it("carries the note of an action on its frame", () => {
		const frame = timeline.frames.find((f) => f.actions.includes(15));
		expect(frame?.note).toMatch(/^The turn gives me a set/);
		expect(timeline.frames[0].note).toBeNull();
		expect(sceneAt(timeline, 0).hasNotes).toBe(true);
		expect(sceneAt(buildTimeline(headsUpCash), 0).hasNotes).toBe(false);
	});

	it("matches the engine's stacks, bets and pots at every settled step", () => {
		for (const { record } of fixtures) {
			const tl = buildTimeline(record);
			expect(tl.states).toEqual(replay(record));
			for (const frame of tl.frames) {
				if (frame.kind === "award") continue;
				// The second run of a hand run twice is dealt after the engine's
				// last state, once the first run's share of the pot has been paid.
				if (frame.run === 2) continue;
				const scene = sceneAt(tl, frame.settled);
				const engine = tl.states[frame.state];
				expect(scene.seats.map((s) => [s.seat, s.stack])).toEqual(
					engine.players.map((p) => [p.seat, p.stack]),
				);
				expect(scene.potTotal).toBe(sum(engine.pots.map((p) => p.amount)));
				expect(scene.board.map((c) => c.card)).toEqual(engine.board);
				// A showdown at the end of the betting has swept the bets in.
				if (frame.kind === "showdown") continue;
				expect(scene.seats.map((s) => s.bet)).toEqual(
					engine.players.map((p) => p.bet),
				);
				expect(scene.pots).toEqual(frame.kind === "deal" ? [] : engine.pots);
				expect(scene.seats.find((s) => s.toAct)?.seat ?? null).toBe(
					engine.toAct,
				);
			}
			// Every engine state is shown by a step, in order.
			expect([...new Set(tl.frames.map((f) => f.state))]).toEqual(
				tl.states
					.map((_, i) => i)
					.filter((i) => i === 0 || i >= tl.frames[1].state),
			);
		}
	});

	it("awards the main pot and the side pot to different winners", () => {
		const scene = sceneAt(timeline, timeline.duration);
		expect(scene.kind).toBe("award");
		expect(seatOf(scene, 6)).toMatchObject({
			stack: 41400,
			tag: { label: "Wins", amount: 41400, tone: "win" },
		});
		expect(seatOf(scene, 4)).toMatchObject({
			stack: 84200,
			tag: { label: "Wins", amount: 84200 },
		});
		expect(seatOf(scene, 3)).toMatchObject({ stack: 5800 });
		expect(scene.potTotal).toBe(0);
		expect(scene.pots).toEqual([]);
	});

	it("lists main and side pots once a player is all in for less", () => {
		const frame = timeline.frames.find((f) => f.actions.includes(16));
		const scene = sceneAt(timeline, frame?.settled ?? 0);
		expect(scene.pots).toEqual([
			{ amount: 41400, eligible: [3, 4, 6] },
			{ amount: 84200, eligible: [3, 4] },
		]);
	});
});

describe("a hand that ends without a showdown", () => {
	const timeline = buildTimeline(headsUpCash);

	it("returns the uncalled bet, then pushes the pot less the rake", () => {
		const fold = timeline.frames.find((f) => f.actions.includes(10));
		expect(fold?.tweens).toContainEqual(
			expect.objectContaining({
				type: "chips",
				from: { at: "bet", seat: 1 },
				to: { at: "stack", seat: 1 },
				amount: 6500,
			}),
		);
		expect(timeline.frames.at(-1)?.kind).toBe("award");
		expect(timeline.frames.some((f) => f.kind === "showdown")).toBe(false);
		const end = sceneAt(timeline, timeline.duration);
		expect(seatOf(end, 1)).toMatchObject({
			stack: 24350 - 5200 + 10400 - 300,
			tag: { label: "Wins", amount: 10100 },
		});
		// The loser's cards are gone; the winner never has to show.
		expect(seatOf(end, 2).cards).toEqual([]);
		expect(seatOf(end, 1).cards).toHaveLength(2);
	});
});

describe("a hand that is not finished", () => {
	it("stops at the last action, with no showdown or award", () => {
		const record = {
			...sidePotShowdown,
			actions: sidePotShowdown.actions.slice(0, 11),
			// The editor has only entered the flop so far.
			board: { flop: sidePotShowdown.board.flop },
			showdown: undefined,
			notes: undefined,
		};
		const timeline = buildTimeline(record);
		expect(timeline.frames.at(-1)).toMatchObject({
			kind: "action",
			actions: [10],
		});
		const scene = sceneAt(timeline, timeline.duration);
		expect(scene.seats.find((s) => s.toAct)?.seat).toBe(4);
		expect(scene.board).toHaveLength(3);
	});

	it("shows the dealt table when there are no actions yet", () => {
		const timeline = buildTimeline({
			...sidePotShowdown,
			actions: [],
			board: {},
			notes: {},
		});
		expect(timeline.frames.map((f) => f.kind)).toEqual(["deal"]);
		const scene = sceneAt(timeline, timeline.duration);
		expect(scene.potTotal).toBe(0);
		expect(scene.seats.map((s) => s.stack)).toEqual(
			sidePotShowdown.seats.map((s) => s.stack),
		);
	});
});

/**
 * Heads-up, checked down to the river on a board with four hearts. Seat 1 is
 * the hero and the button; 400 is in the pot.
 */
const checkedDown = (
	parts: Pick<HandRecord, "seats"> & Partial<HandRecord>,
): HandRecord => ({
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 2,
	sb: 100,
	bb: 200,
	ante: 0,
	anteType: "none",
	currency: "chips",
	buttonSeat: 1,
	heroSeat: 1,
	actions: [
		{ seat: 1, street: "preflop", type: "post", kind: "sb", amount: 100 },
		{ seat: 2, street: "preflop", type: "post", kind: "bb", amount: 200 },
		{ seat: 1, street: "preflop", type: "call", amount: 100 },
		{ seat: 2, street: "preflop", type: "check" },
		...(["flop", "turn", "river"] as const).flatMap((street) => [
			{ seat: 2, street, type: "check" as const },
			{ seat: 1, street, type: "check" as const },
		]),
	],
	board: { flop: ["Ah", "Kh", "Qh"], turn: "Jh", river: "9s" },
	rake: 0,
	...parts,
});
const hero = { seat: 1, name: "Hero", stack: 10000 };
const villain = { seat: 2, name: "Villain", stack: 10000 };

describe("who wins at showdown", () => {
	it("gives the pot to the player left when the hero mucks cards the record knows", () => {
		// The reviewer's record: the hero's 2c3d would beat a hand nobody has
		// seen, if hands the record happens to know were compared.
		const timeline = buildTimeline(
			checkedDown({
				seats: [{ ...hero, cards: ["2c", "3d"] }, villain],
				showdown: [{ seat: 1, type: "muck" }],
			}),
		);
		const end = sceneAt(timeline, timeline.duration);
		expect(end.kind).toBe("award");
		expect(seatOf(end, 2)).toMatchObject({
			stack: 10200,
			tag: { label: "Wins", amount: 400 },
		});
		expect(timeline.outcome).toEqual({
			kind: "awarded",
			awards: { 1: 0, 2: 400 },
		});
		expect(seatOf(end, 1)).toMatchObject({
			stack: 9800,
			cards: [],
			tag: { label: "Muck" },
		});
		// The winner never showed, so their cards stay face down.
		expect(seatOf(end, 2).cards.map((c) => [c.card, c.face])).toEqual([
			[null, 0],
			[null, 0],
		]);
	});

	it("names no winner when nobody's cards are known", () => {
		const timeline = buildTimeline(
			checkedDown({ seats: [hero, villain], heroSeat: undefined }),
		);
		expect(timeline.outcome).toEqual({ kind: "undecided" });
		expect(timeline.frames.at(-1)?.kind).toBe("showdown");
		const end = sceneAt(timeline, timeline.duration);
		expect(end.undecided).toBe(true);
		expect(end.seats.map((s) => [s.stack, s.tag?.label])).toEqual([
			[9800, "Check"],
			[9800, "Check"],
		]);
		expect(end.potTotal).toBe(400);
		// Only the last step says so; the steps before it are an ordinary hand.
		expect(
			sceneAt(timeline, timeline.frames.at(-2)?.settled ?? 0).undecided,
		).toBe(false);
	});

	it("names no winner when only some of the hands left are known", () => {
		// The editor's usual record: the hero's cards and nothing about the rest.
		const timeline = buildTimeline(
			checkedDown({ seats: [{ ...hero, cards: ["2c", "3d"] }, villain] }),
		);
		expect(timeline.frames.some((f) => f.kind === "award")).toBe(false);
		const end = sceneAt(timeline, timeline.duration);
		expect(end.seats.some((s) => s.tag?.label === "Wins")).toBe(false);
		expect(end.undecided).toBe(true);
		expect(timeline.outcome).toEqual({ kind: "undecided" });
	});

	it("names no winner when everyone in a pot mucked", () => {
		const timeline = buildTimeline(
			checkedDown({
				seats: [hero, villain],
				showdown: [
					{ seat: 1, type: "muck" },
					{ seat: 2, type: "muck" },
				],
			}),
		);
		expect(timeline.outcome).toEqual({ kind: "undecided" });
	});

	it("compares the hands when every player left has known cards", () => {
		const timeline = buildTimeline(
			checkedDown({
				seats: [
					{ ...hero, cards: ["2c", "3d"] },
					{ ...villain, cards: ["Th", "4s"] },
				],
			}),
		);
		expect(timeline.outcome).toEqual({
			kind: "awarded",
			awards: { 1: 0, 2: 400 },
		});
	});

	it("leaves a pot it cannot settle unawarded, and with it the whole hand", () => {
		// Seat 6 shows and seat 4 shows, but seat 3's aces were never seen: the
		// side pot between 3 and 4 can't be settled, so no pot is pushed.
		const timeline = buildTimeline({
			...sidePotShowdown,
			showdown: sidePotShowdown.showdown?.filter((e) => e.seat !== 3),
		});
		expect(timeline.outcome).toEqual({ kind: "undecided" });
		expect(timeline.frames.some((f) => f.kind === "award")).toBe(false);
		expect(sceneAt(timeline, timeline.duration)).toMatchObject({
			undecided: true,
			potTotal: 125600,
		});
	});

	it("mucks after the board has run out when the hands were shown all in", () => {
		// Seat 3 is all in with the others on the turn and mucks the aces once
		// the river is out, so the muck comes after the last street.
		const timeline = buildTimeline({
			...sidePotShowdown,
			showdown: sidePotShowdown.showdown?.map((e) =>
				e.seat === 3 ? { seat: 3, type: "muck" as const } : e,
			),
		});
		expect(timeline.frames.slice(-4).map((f) => [f.kind, f.street])).toEqual([
			["showdown", "turn"],
			["street", "river"],
			["showdown", "river"],
			["award", "river"],
		]);
		const early = timeline.frames.at(-4);
		expect(
			seatOf(sceneAt(timeline, early?.settled ?? 0), 3).cards,
		).toHaveLength(2);
		const end = sceneAt(timeline, timeline.duration);
		expect(seatOf(end, 3)).toMatchObject({ cards: [], tag: { label: "Muck" } });
		// The side pot goes to the only player left in it.
		expect(seatOf(end, 4).tag).toMatchObject({ label: "Wins", amount: 84200 });
		expect(seatOf(end, 6).tag).toMatchObject({ label: "Wins", amount: 41400 });
	});

	it("says how each kind of hand ended", () => {
		expect(buildTimeline(sidePotShowdown).outcome).toEqual({
			kind: "awarded",
			awards: { 1: 0, 2: 0, 3: 0, 4: 84200, 5: 0, 6: 41400 },
		});
		expect(buildTimeline(headsUpCash).outcome).toMatchObject({
			kind: "awarded",
			awards: { 1: 10100, 2: 0 },
		});
		expect(
			buildTimeline({ ...sidePotShowdown, actions: [], board: {}, notes: {} })
				.outcome,
		).toEqual({ kind: "unfinished" });
		expect(sceneAt(buildTimeline(sidePotShowdown), 1e9).undecided).toBe(false);
	});
});

describe("hole cards", () => {
	it("shows only the hero's hand until showdown by default", () => {
		const timeline = buildTimeline(sidePotShowdown);
		const scene = sceneAt(timeline, timeline.frames[0].settled);
		expect(seatOf(scene, 4).cards.map((c) => c.face)).toEqual([1, 1]);
		expect(seatOf(scene, 3).cards.map((c) => c.face)).toEqual([0, 0]);
		// A hand the record never learns stays a null card, face down.
		expect(seatOf(scene, 1).cards.map((c) => c.card)).toEqual([null, null]);
	});

	it("shows every known hand from the deal when asked", () => {
		const timeline = buildTimeline(sidePotShowdown, { showCards: "known" });
		const scene = sceneAt(timeline, timeline.frames[0].settled);
		expect(seatOf(scene, 3).cards.map((c) => c.face)).toEqual([1, 1]);
		expect(seatOf(scene, 1).cards.map((c) => c.face)).toEqual([0, 0]);
	});

	it("removes a player's cards when they fold", () => {
		const timeline = buildTimeline(sidePotShowdown);
		const fold = timeline.frames[2];
		expect(seatOf(sceneAt(timeline, fold.start), 1).cards).toHaveLength(2);
		const during = seatOf(
			sceneAt(timeline, (fold.start + fold.settled) / 2),
			1,
		);
		expect(during.cards[0].alpha).toBeLessThan(1);
		expect(during.cards[0].travel).toBeGreaterThan(0);
		expect(seatOf(sceneAt(timeline, fold.settled), 1)).toMatchObject({
			cards: [],
			folded: true,
			tag: { label: "Fold", tone: "muted", fresh: true },
		});
	});
});

describe("cards hidden until they were shown", () => {
	const faces = (timeline: Timeline, step: number, seat: number) =>
		seatOf(sceneAt(timeline, timeline.frames[step].settled), seat).cards.map(
			(c) => c.face,
		);
	const shown = buildTimeline(foldShows);
	const known = buildTimeline(foldShows, { showCards: "known" });
	const foldStep = shown.frames.findIndex((f) => {
		const action = foldShows.actions[f.actions[0]];
		return f.kind === "action" && action.seat === 2 && action.type === "fold";
	});
	const showdown = shown.frames.findIndex((f) => f.kind === "showdown");
	const last = shown.frames.length - 1;

	it("is the default", () => {
		expect(buildTimeline(foldShows, { showCards: "shown" })).toEqual(shown);
	});

	it("turns the cards of a player who folds and shows at the fold, and keeps them", () => {
		expect(foldShows.actions[shown.frames[foldStep].actions[0]]).toEqual({
			seat: 2,
			street: "turn",
			type: "fold",
		});
		for (let step = 0; step < foldStep; step++)
			expect(faces(shown, step, 2)).toEqual([0, 0]);
		// The cards flip over the fold's own tween, where a fold's cards leave.
		expect(shown.frames[foldStep].tweens).toContainEqual({
			type: "flip",
			seat: 2,
			begin: 0,
			finish: 1,
		});
		expect(shown.frames[foldStep].tweens.some((tw) => tw.type === "muck")).toBe(
			false,
		);
		const frame = shown.frames[foldStep];
		const during = seatOf(sceneAt(shown, (frame.start + frame.settled) / 2), 2);
		expect(during.cards.map((c) => c.card)).toEqual(["As", "Ks"]);
		expect(during.cards[0].face).toBeGreaterThan(0);
		expect(during.cards[0].face).toBeLessThan(1);
		// From the fold to the end of the hand: face up on a folded seat.
		for (let step = foldStep; step <= last; step++) {
			const seat = seatOf(sceneAt(shown, shown.frames[step].settled), 2);
			expect(seat.folded).toBe(true);
			expect(seat.cards.map((c) => [c.card, c.face])).toEqual([
				["As", 1],
				["Ks", 1],
			]);
		}
		expect(
			seatOf(sceneAt(shown, shown.frames[foldStep].settled), 2).tag,
		).toMatchObject({ label: "Fold", fresh: true });
	});

	it("never turns a mucked hand the record knows, and a hand never known", () => {
		// Seat 3 mucks at the showdown with cards the record has; seat 5 folds
		// before the flop and is never known.
		expect(shown.known[3]).toEqual(["Qd", "Js"]);
		for (let step = 0; step < showdown; step++)
			expect(faces(shown, step, 3)).toEqual([0, 0]);
		const muck = shown.frames[showdown];
		expect(muck.tweens).toContainEqual({
			type: "muck",
			seat: 3,
			begin: 0.4,
			finish: 1,
		});
		// It leaves face down: no moment of the muck shows a face.
		for (const q of [0, 0.25, 0.5, 0.75, 0.99]) {
			const t = muck.start + (muck.settled - muck.start) * q;
			for (const c of seatOf(sceneAt(shown, t), 3).cards)
				expect(c.face).toBe(0);
		}
		expect(faces(shown, showdown, 3)).toEqual([]);
		expect(faces(shown, last, 3)).toEqual([]);
		expect(faces(shown, 0, 5)).toEqual([0, 0]);
		expect(shown.faceUpFrom).toEqual({ 1: 0, 2: foldStep, 3: null, 5: null });
	});

	it("says at which step the record shows each hand, the same in both views", () => {
		expect(shown.shownAt).toEqual({ 1: showdown, 2: foldStep });
		expect(known.shownAt).toEqual(shown.shownAt);
		expect(known.faceUpFrom).toEqual({ 1: 0, 2: 0, 3: 0, 5: null });
	});

	it("keeps a hand the record knows but never shows face down, and still pays it", () => {
		// The big blind's cards are in the record with no show: it wins the pot
		// with them face down, as a winner who doesn't show does at the table.
		const record: HandRecord = {
			...foldShows,
			seats: foldShows.seats.map((s) =>
				s.seat === 3 ? { ...s, cards: ["Qh", "Qs"] } : s,
			),
			showdown: [{ seat: 1, type: "show", cards: ["9h", "9c"] }],
		};
		expect(validate(record)).toEqual([]);
		const timeline = buildTimeline(record);
		expect(timeline.outcome).toMatchObject({
			kind: "awarded",
			awards: { 3: 21500 },
		});
		expect(timeline.faceUpFrom[3]).toBeNull();
		for (const frame of timeline.frames) {
			const cards = seatOf(sceneAt(timeline, frame.settled), 3).cards;
			expect(cards.map((c) => c.face)).toEqual([0, 0]);
		}
		expect(seatOf(sceneAt(timeline, timeline.duration), 3).tag).toMatchObject({
			label: "Wins",
			amount: 21500,
		});
	});

	it("leaves a fold as it was with every known hand shown: the cards go", () => {
		expect(known.frames[foldStep].tweens).toContainEqual({
			type: "muck",
			seat: 2,
			begin: 0,
			finish: 1,
		});
		expect(faces(known, foldStep - 1, 2)).toEqual([1, 1]);
		expect(faces(known, foldStep, 2)).toEqual([]);
	});

	it("turns the hands of an all-in over when the betting ends, before the board runs out", () => {
		for (const record of [sidePotShowdown, nineHanded, finalTable]) {
			const timeline = buildTimeline(record);
			const turned = timeline.frames.find((f) =>
				f.tweens.some((tw) => tw.type === "flip"),
			);
			if (!turned) throw new Error("No step turns a hand over");
			expect(turned.kind).toBe("showdown");
			// Cards are still to come after it.
			expect(timeline.stills[turned.step].board).toBeLessThan(5);
			expect(
				timeline.frames.slice(turned.step + 1).some((f) => f.kind === "street"),
			).toBe(true);
			for (const [seat, step] of Object.entries(timeline.shownAt))
				expect([Number(seat), step]).toEqual([Number(seat), turned.step]);
		}
	});

	it("turns the hands of a hand run twice over before the first run", () => {
		for (const record of [runTwice, runTwicePreflop]) {
			const timeline = buildTimeline(record);
			const firstRun = timeline.frames.findIndex((f) => f.run === 1);
			for (const [seat, step] of Object.entries(timeline.shownAt)) {
				expect(step).toBeLessThan(firstRun);
				if (Number(seat) !== record.heroSeat)
					expect(timeline.faceUpFrom[Number(seat)]).toBe(step);
			}
			expect(Object.keys(timeline.shownAt)).toHaveLength(
				record.showdown?.length ?? 0,
			);
		}
	});

	describe("a folded player who shows, in a hand from GGPoker", () => {
		// GGPoker's text has such a player's `shows` line after the betting,
		// not on the fold: the cards leave at the fold like any other, face
		// down, and come back face up on the step after the last action.
		const ggpoker = (record: HandRecord): HandRecord => ({
			...record,
			source: {
				site: "GGPoker",
				originalHandId: "HD4600000047",
				playedAt: "2026-11-29T12:00:00.000Z",
			},
		});
		const foldOf = (timeline: Timeline, seat: number) =>
			timeline.frames.findIndex((f) => {
				const action = timeline.record.actions[f.actions[0]];
				return (
					f.kind === "action" && action.seat === seat && action.type === "fold"
				);
			});
		const lastOf = (timeline: Timeline, kind: string) =>
			timeline.frames.map((f) => f.kind as string).lastIndexOf(kind);
		/** No moment of steps `from` to before `to` shows a face on the seat. */
		const neverUp = (
			timeline: Timeline,
			seat: number,
			from: number,
			to: number,
		) => {
			for (const frame of timeline.frames.slice(from, to))
				for (const q of [0, 0.25, 0.5, 0.75, 1]) {
					const t = frame.start + (frame.settled - frame.start) * q;
					for (const c of seatOf(sceneAt(timeline, t), seat).cards)
						expect([frame.step, q, c.face]).toEqual([frame.step, q, 0]);
				}
		};
		/** From `step` to the end the seat is folded with its cards face up, muted. */
		const upFrom = (timeline: Timeline, seat: number, step: number) => {
			const cards = timeline.known[seat];
			for (const frame of timeline.frames.slice(step)) {
				const scene = seatOf(sceneAt(timeline, frame.settled), seat);
				expect(scene.folded).toBe(true);
				expect(scene.cards).toEqual(
					cards?.map((card) => ({
						card,
						face: 1,
						alpha: 1,
						travel: 0,
						muted: 1,
					})),
				);
			}
		};

		it("goes by the site the hand was imported from", () => {
			expect(showsLate(foldShowsLate)).toBe(true);
			expect(showsLate(foldShows)).toBe(false);
			const stars: HandRecord = {
				...foldShowsLate,
				source: { ...ggpoker(foldShows).source, site: "PokerStars" } as never,
			};
			expect(validate(stars)).toEqual([]);
			expect(showsLate(stars)).toBe(false);
			// PokerStars writes the cards on the fold line: shown at the fold,
			// as in a hand with no source.
			const timeline = buildTimeline(stars);
			expect(timeline.shownAt[2]).toBe(foldStep);
			expect(timeline.faceUpFrom[2]).toBe(foldStep);
			expect(faces(timeline, foldStep, 2)).toEqual([1, 1]);
		});

		it("turns the cards up on the showdown that ends the hand, not on the fold", () => {
			const timeline = buildTimeline(foldShowsLate);
			expect(validate(foldShowsLate)).toEqual([]);
			expect(foldOf(timeline, 2)).toBe(foldStep);
			expect(lastOf(timeline, "showdown")).toBe(showdown);
			expect(showdown).toBeGreaterThan(foldStep + 1);
			// Face down to the fold, where they leave face down like any fold's.
			neverUp(timeline, 2, 0, showdown);
			expect(timeline.frames[foldStep].tweens).toContainEqual({
				type: "muck",
				seat: 2,
				begin: 0,
				finish: 1,
			});
			// From the fold to the showdown the seat is any folded seat: what it
			// is with every known hand shown, with no cards and no tag kept.
			const everyHand = buildTimeline(foldShowsLate, { showCards: "known" });
			for (let step = foldStep; step < showdown; step++) {
				const at = timeline.frames[step].settled;
				const seat = seatOf(sceneAt(timeline, at), 2);
				expect(seat.cards).toEqual([]);
				expect(seat).toEqual(seatOf(sceneAt(everyHand, at), 2));
			}
			expect(
				seatOf(sceneAt(timeline, timeline.frames[showdown - 1].settled), 2).tag,
			).toBeNull();
			// They come back with the hands the showdown turns over.
			expect(timeline.frames[showdown].tweens).toContainEqual({
				type: "dealHole",
				seat: 2,
				begin: 0.4,
				finish: 1,
			});
			upFrom(timeline, 2, showdown);
			expect(timeline.shownAt).toEqual({ 1: showdown, 2: showdown });
			expect(timeline.faceUpFrom).toEqual({
				1: 0,
				2: showdown,
				3: null,
				5: null,
			});
			// Arriving, they are face up and already muted.
			const frame = timeline.frames[showdown];
			const arriving = seatOf(
				sceneAt(timeline, frame.start + (frame.settled - frame.start) * 0.7),
				2,
			);
			expect(arriving.cards.map((c) => [c.card, c.face, c.muted])).toEqual([
				["As", 1, 1],
				["Ks", 1, 1],
			]);
			expect(arriving.cards[0].travel).toBeGreaterThan(0);
		});

		it("with every known hand shown, is the hand it was: the cards leave at the fold", () => {
			const late = buildTimeline(foldShowsLate, { showCards: "known" });
			const plain = buildTimeline(
				{ ...foldShowsLate, source: undefined },
				{ showCards: "known" },
			);
			// The same hand but for its clock: the fold on which the record
			// shows the cards has the time to turn them (`timingAt`), and in a
			// hand from GGPoker no hand is shown on the fold.
			const untimed = ({ record: _, shownAt: __, ...rest }: Timeline) => ({
				...rest,
				duration: 0,
				frames: rest.frames.map((f) => ({
					...f,
					start: 0,
					settled: 0,
					end: 0,
				})),
			});
			expect(untimed(late)).toEqual(untimed(plain));
			expect([timingAt(late, foldStep), timingAt(plain, foldStep)]).toEqual([
				"fold",
				"show",
			]);
			const lateShown = late.shownAt;
			// The record showed them at the same step either way.
			expect(lateShown).toEqual({ 1: showdown, 2: showdown });
			expect(
				late.frames.some(
					(f) => f.step > 0 && f.tweens.some((tw) => tw.type === "dealHole"),
				),
			).toBe(false);
		});

		it("turns them up on the step that pays the pot when there was no showdown", () => {
			// The big blind folds the turn too: the hero wins without showing.
			const record = ggpoker({
				...foldShows,
				actions: [
					...foldShows.actions.slice(0, 14),
					{ seat: 3, street: "turn", type: "fold" },
				],
				board: { flop: ["9d", "7s", "2s"], turn: "Qc" },
				showdown: [{ seat: 2, type: "show", cards: ["As", "Ks"] }],
			});
			expect(validate(record)).toEqual([]);
			const timeline = buildTimeline(record);
			expect(timeline.outcome.kind).toBe("awarded");
			expect(lastOf(timeline, "showdown")).toBe(-1);
			const award = lastOf(timeline, "award");
			expect(award).toBe(timeline.frames.length - 1);
			const fold = foldOf(timeline, 2);
			expect(award).toBeGreaterThan(fold + 1);
			neverUp(timeline, 2, 0, award);
			expect(timeline.frames[award].tweens).toContainEqual({
				type: "dealHole",
				seat: 2,
				begin: 0,
				finish: 1,
			});
			upFrom(timeline, 2, award);
			expect(timeline.shownAt).toEqual({ 2: award });
			expect(timeline.faceUpFrom[2]).toBe(award);
			// The same hand with no source shows them at the fold.
			expect(buildTimeline({ ...record, source: undefined }).shownAt).toEqual({
				2: fold,
			});
		});

		// Seat 5 folds before the flop and shows; the hand is all in on the turn.
		const allIn = (showdownEntries: HandRecord["showdown"]) =>
			ggpoker({
				...sidePotShowdown,
				seats: sidePotShowdown.seats.map((s) =>
					s.seat === 5 ? { ...s, cards: ["Qh", "Jh"] as [string, string] } : s,
				) as HandRecord["seats"],
				showdown: showdownEntries,
			});

		it("after an all-in, turns them up after the last card, not with the hands still in", () => {
			const record = allIn([
				...(sidePotShowdown.showdown ?? []),
				{ seat: 5, type: "show", cards: ["Qh", "Jh"] },
			]);
			expect(validate(record)).toEqual([]);
			const timeline = buildTimeline(record);
			// The hands still in turn over before the river; no showdown follows
			// it, so the step after the last card is the one that pays.
			const turned = lastOf(timeline, "showdown");
			expect(timeline.stills[turned].board).toBe(4);
			const award = lastOf(timeline, "award");
			expect(timeline.frames[award - 1].kind).toBe("street");
			neverUp(timeline, 5, 0, award);
			upFrom(timeline, 5, award);
			expect(timeline.shownAt).toEqual({
				3: turned,
				4: turned,
				5: award,
				6: turned,
			});
		});

		it("after an all-in that ends in a muck, turns them up on that last showdown", () => {
			const record = allIn([
				{ seat: 6, type: "show", cards: ["9c", "9d"] },
				{ seat: 4, type: "show", cards: ["7s", "7c"] },
				{ seat: 3, type: "muck" },
				{ seat: 5, type: "show", cards: ["Qh", "Jh"] },
			]);
			expect(validate(record)).toEqual([]);
			const timeline = buildTimeline(record);
			const end = lastOf(timeline, "showdown");
			expect(timeline.stills[end].board).toBe(5);
			expect(timeline.frames[end].tweens).toContainEqual(
				expect.objectContaining({ type: "muck", seat: 3 }),
			);
			neverUp(timeline, 5, 0, end);
			upFrom(timeline, 5, end);
			expect(timeline.shownAt[5]).toBe(end);
		});

		it("in a hand run twice, turns them up on the step that pays the second run", () => {
			const record = ggpoker({
				...runTwice,
				seats: runTwice.seats.map((s) =>
					s.seat === 5 ? { ...s, cards: ["9h", "9s"] as [string, string] } : s,
				) as HandRecord["seats"],
				showdown: [
					...(runTwice.showdown ?? []),
					{ seat: 5, type: "show", cards: ["9h", "9s"] },
				],
			});
			expect(validate(record)).toEqual([]);
			const timeline = buildTimeline(record);
			const last = timeline.frames.length - 1;
			expect(timeline.frames[last]).toMatchObject({ kind: "award", run: 2 });
			neverUp(timeline, 5, 0, last);
			upFrom(timeline, 5, last);
			expect(timeline.shownAt[5]).toBe(last);
			// Everything else is the hand as it was, but for GGPoker's rule: a
			// raked pot the runs pay to two players is an estimate (`sharedPot`).
			const plain = buildTimeline(runTwice);
			expect(timeline.outcome).toEqual({
				...plain.outcome,
				estimates: ["sharedPot"],
			});
			expect(timeline.duration).toBe(plain.duration);
		});

		it("with no step after the betting, turns them up on the last step", () => {
			// One hand still in is not known, so nobody is paid and the hand
			// ends on the river card.
			const record = allIn([
				{ seat: 6, type: "show", cards: ["9c", "9d"] },
				{ seat: 4, type: "show", cards: ["7s", "7c"] },
				{ seat: 5, type: "show", cards: ["Qh", "Jh"] },
			]);
			const timeline = buildTimeline(record);
			expect(timeline.outcome.kind).toBe("undecided");
			const last = timeline.frames.length - 1;
			expect(timeline.frames[last].kind).toBe("street");
			neverUp(timeline, 5, 0, last);
			upFrom(timeline, 5, last);
			expect(timeline.shownAt[5]).toBe(last);
		});

		it("takes the hero's cards away at the fold and brings them back", () => {
			// The hero is the one who folds and shows.
			const record: HandRecord = { ...foldShowsLate, heroSeat: 2 };
			const timeline = buildTimeline(record);
			for (let step = 0; step < foldStep; step++)
				expect(faces(timeline, step, 2)).toEqual([1, 1]);
			for (let step = foldStep; step < showdown; step++)
				expect(faces(timeline, step, 2)).toEqual([]);
			upFrom(timeline, 2, showdown);
			// The viewer has seen them from the deal.
			expect(timeline.faceUpFrom[2]).toBe(0);
			expect(timeline.shownAt[2]).toBe(showdown);
		});
	});

	// Every step of every fixture, at several moments: its own limit.
	it("mutes the shown cards of a folded seat and keeps a quiet fold tag on it", {
		timeout: 60_000,
	}, () => {
		// At the fold the cards turn over and become muted as they do.
		const frame = shown.frames[foldStep];
		const during = seatOf(sceneAt(shown, (frame.start + frame.settled) / 2), 2);
		expect(during.cards[0].muted).toBeGreaterThan(0);
		expect(during.cards[0].muted).toBeLessThan(1);
		expect(during.cards[0].muted).toBe(during.cards[0].face);
		for (let step = foldStep; step <= last; step++) {
			const seat = seatOf(sceneAt(shown, shown.frames[step].settled), 2);
			expect(seat.cards.map((c) => c.muted)).toEqual([1, 1]);
			// The fold's own tag on its step, then the quiet one on every later
			// step, where a folded seat without cards has none.
			expect(seat.tag).toEqual({
				label: "Fold",
				tone: "muted",
				fresh: step === foldStep,
			});
		}
		// Past the street that follows the fold, the step itself has no tag.
		expect(shown.stills[last].seats[2].tag).toBeNull();
		// Nothing else changes: in every settled scene of every fixture, a card
		// is muted and a fold tag is kept only on a folded seat whose cards are
		// face up, and with every known hand shown there is no such seat.
		for (const { record } of fixtures)
			for (const showCards of ["shown", "known"] as const) {
				const timeline = buildTimeline(record, { showCards });
				for (const f of timeline.frames)
					for (const seat of sceneAt(timeline, f.settled).seats) {
						const still = timeline.stills[f.step].seats[seat.seat];
						const kept = still.folded && still.cards === "up";
						if (showCards === "known") expect(kept).toBe(false);
						expect(seat.cards.map((c) => c.muted)).toEqual(
							seat.cards.map(() => (kept ? 1 : undefined)),
						);
						expect(seat.tag).toEqual(
							still.tag ??
								(kept ? { label: "Fold", tone: "muted", fresh: false } : null),
						);
					}
			}
	});

	// Every step of every fixture, at several moments: its own limit.
	it("shows no face of a hand before the step that turns it up, at any moment", {
		timeout: 60_000,
	}, () => {
		for (const { record } of fixtures) {
			const timeline = buildTimeline(record);
			for (const frame of timeline.frames)
				for (const q of [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1]) {
					const t = frame.start + (frame.settled - frame.start) * q;
					for (const seat of sceneAt(timeline, t).seats) {
						const from = timeline.faceUpFrom[seat.seat];
						if (from !== null && from <= frame.step) continue;
						for (const c of seat.cards)
							expect([seat.seat, frame.step, q, c.face]).toEqual([
								seat.seat,
								frame.step,
								q,
								0,
							]);
					}
				}
		}
	});

	it.each(fixtures)(
		"has the same steps, times, chips and awards either way: $id",
		({ record }) => {
			const a = buildTimeline(record);
			const b = buildTimeline(record, { showCards: "known" });
			// Everything but the cards: which way up they are, and the tweens that
			// turn them or take them away.
			const withoutCards = (t: Timeline) => ({
				duration: t.duration,
				outcome: t.outcome,
				runs: t.runs,
				amounts: t.amounts,
				shownAt: t.shownAt,
				frames: t.frames.map((f) => ({
					...f,
					// Past the deal, a `dealHole` brings back the cards of a player
					// who had folded and shows after the betting.
					tweens: f.tweens.filter(
						(tw) =>
							tw.type !== "flip" &&
							tw.type !== "muck" &&
							!(tw.type === "dealHole" && f.step > 0),
					),
				})),
				stills: t.stills.map((still) => ({
					...still,
					seats: Object.fromEntries(
						Object.entries(still.seats).map(([seat, s]) => [
							seat,
							{ ...s, cards: null },
						]),
					),
				})),
			});
			expect(withoutCards(a)).toEqual(withoutCards(b));
			// A hand is turned or taken away on the same steps, over the same part
			// of the tween; only whether it flips or leaves can differ.
			const cardMoves = (t: Timeline) =>
				t.frames.map((f) =>
					f.tweens
						.filter((tw) => tw.type === "muck")
						.map((tw) => ({ ...tw, type: null })),
				);
			for (const [step, moves] of cardMoves(b).entries())
				for (const move of cardMoves(a)[step])
					expect(moves).toContainEqual(move);
		},
	);
});

describe("sceneAt", () => {
	it("picks the frame that has started", () => {
		const timeline = buildTimeline(sidePotShowdown);
		const frame = timeline.frames[5];
		expect(stepAt(timeline, frame.start - 1)).toBe(4);
		expect(stepAt(timeline, frame.start)).toBe(5);
		expect(stepAt(timeline, -50)).toBe(0);
		expect(stepAt(timeline, timeline.duration + 1000)).toBe(
			timeline.frames.length - 1,
		);
		// At its start a frame still shows the step before it, at the end of
		// that step's hold (so a note is on its last page).
		expect(sceneAt(timeline, frame.start).noteRead).toBe(1);
		expect({
			...sceneAt(timeline, frame.start),
			step: 4,
			progress: 1,
			noteRead: 0,
		}).toEqual({
			...sceneAt(timeline, timeline.frames[4].settled),
			kind: frame.kind,
			street: frame.street,
		});
	});

	it("moves chips without ever creating or losing one", () => {
		for (const { record } of fixtures) {
			const timeline = buildTimeline(record);
			const total = chipsInPlay(record);
			const award = timeline.frames.find((f) => f.kind === "award");
			for (let t = 0; t <= timeline.duration; t += 37) {
				const scene = sceneAt(timeline, t);
				const shown = chipsShown(scene);
				// Only the rake may leave, and only when the pot is pushed.
				if (award && t > award.start)
					expect([total, total - record.rake]).toContain(shown);
				else expect(shown).toBe(total);
			}
			expect(chipsShown(sceneAt(timeline, timeline.duration))).toBe(
				total - record.rake,
			);
		}
	});

	it("changes a stack when its chips leave and a bet when they land", () => {
		const timeline = buildTimeline(sidePotShowdown);
		const raise = timeline.frames.find((f) => f.actions.includes(5));
		if (!raise) throw new Error("No frame for the open raise");
		const mid = sceneAt(timeline, (raise.start + raise.settled) / 2);
		expect(seatOf(mid, 3)).toMatchObject({ stack: 61200 - 2200, bet: 0 });
		expect(mid.flights).toEqual([
			expect.objectContaining({
				from: { at: "stack", seat: 3 },
				to: { at: "bet", seat: 3 },
				amount: 2200,
			}),
		]);
		expect(mid.potTotal).toBe(2500);
		const done = sceneAt(timeline, raise.settled);
		expect(seatOf(done, 3)).toMatchObject({
			bet: 2200,
			tag: { label: "Raise" },
		});
		expect(done.flights).toEqual([]);
		expect(done.potTotal).toBe(4700);
	});

	it("keeps the pot total steady while bets are swept in", () => {
		const timeline = buildTimeline(sidePotShowdown);
		const flop = timeline.frames.find((f) => f.kind === "street");
		if (!flop) throw new Error("No flop");
		for (let i = 0; i <= 10; i++) {
			const t = flop.start + ((flop.settled - flop.start) * i) / 10;
			expect(sceneAt(timeline, t).potTotal).toBe(8100);
		}
		const start = sceneAt(timeline, flop.start + 1);
		// Three callers and the small blind's folded chips.
		expect(start.flights.map((f) => f.from)).toEqual(
			[3, 4, 5, 6].map((seat) => ({ at: "bet", seat })),
		);
		expect(start.flights.every((f) => f.to.at === "pot")).toBe(true);
		expect(start.board).toEqual([]);
		expect(sceneAt(timeline, flop.settled).board.map((c) => c.card)).toEqual([
			"Kh",
			"9s",
			"4s",
		]);
	});

	it("keeps main and side pots adding up to the pot while a bet comes back", () => {
		// Three-handed, all in before the flop. Seat 1 shoves 8,000, seat 2
		// calls for 3,000 and seat 3 for 1,000: the last call lands as the
		// 5,000 nobody could call goes back to seat 1.
		const record: HandRecord = {
			...headsUpCash,
			tableSize: 3,
			currency: "chips",
			seats: [
				{ seat: 1, name: "A", stack: 10000, cards: ["As", "Ad"] },
				{ seat: 2, name: "B", stack: 3000, cards: ["Ks", "Kd"] },
				{ seat: 3, name: "C", stack: 1000, cards: ["Qs", "Qd"] },
			],
			actions: [
				{ seat: 2, street: "preflop", type: "post", kind: "sb", amount: 100 },
				{ seat: 3, street: "preflop", type: "post", kind: "bb", amount: 200 },
				{ seat: 1, street: "preflop", type: "raise", amount: 8000 },
				{ seat: 2, street: "preflop", type: "call", amount: 2900 },
				{ seat: 3, street: "preflop", type: "call", amount: 800 },
			],
			board: { flop: ["2c", "7h", "9d"], turn: "3s", river: "4c" },
			rake: 0,
		};
		const timeline = buildTimeline(record);
		const call = timeline.frames.find((f) => f.actions.includes(4));
		if (!call) throw new Error("No frame for the last call");
		expect(call.tweens).toEqual([
			expect.objectContaining({
				from: { at: "bet", seat: 1 },
				to: { at: "stack", seat: 1 },
				amount: 5000,
			}),
			expect.objectContaining({
				from: { at: "stack", seat: 3 },
				to: { at: "bet", seat: 3 },
				amount: 800,
			}),
		]);
		const totals = new Set<number>();
		for (let t = 0; t <= timeline.duration; t += 23) {
			const scene = sceneAt(timeline, t);
			expect(sum(scene.pots.map((p) => p.amount))).toBe(scene.potTotal);
			expect(chipsShown(scene)).toBe(14000);
			if (t > call.start && t < call.settled) totals.add(scene.potTotal);
		}
		// One total for the whole flight, then the pots the engine gives.
		expect([...totals]).toEqual([11200]);
		expect(sceneAt(timeline, call.settled)).toMatchObject({
			potTotal: 7000,
			pots: [
				{ amount: 3000, eligible: [1, 2, 3] },
				{ amount: 4000, eligible: [1, 2] },
			],
		});
		// Shown all in before the flop, so that step is a preflop step.
		expect(
			timeline.frames.filter((f) => f.kind === "showdown").map((f) => f.street),
		).toEqual(["preflop"]);
	});

	it("gives the same scene for the same time, whatever was asked before", () => {
		const timeline = buildTimeline(nineHanded);
		const times = [0, 2500, 731, timeline.duration, 9999, 12];
		const first = times.map((t) => sceneAt(timeline, t));
		const again = [...times].reverse().map((t) => sceneAt(timeline, t));
		expect(again.reverse()).toEqual(first);
		expect(sceneAt(buildTimeline(nineHanded), 2500)).toEqual(first[1]);
	});
});

describe("reading time", () => {
	it("is 1 s and 50 ms a character, from 2 s up to 15 s, in tenths", () => {
		expect(readingTime(null)).toBe(0);
		expect(readingTime("Fold.")).toBe(2000);
		// 32 characters: 1000 + 32 × 50 = 2600 ms.
		expect(readingTime("Shove or fold at ten big blinds.")).toBe(2600);
		expect(readingTime("x".repeat(101))).toBe(6100);
		expect(readingTime("x".repeat(280))).toBe(15000);
		expect(readingTime("x".repeat(5000))).toBe(15000);
	});

	it("is nothing for a note of only white space, which has nothing to read", () => {
		expect(readingTime("   ")).toBe(0);
		expect(readingTime(" \n\t ")).toBe(0);
		const record = { ...headsUpCash, notes: { 2: "   " } };
		const blank = buildTimeline(record);
		expect(blank.frames.every((f) => f.read === 0)).toBe(true);
		for (const speed of [0.5, 1, 2, 4])
			expect(playLength(blank, speed)).toBeCloseTo(blank.duration / speed, 6);
	});

	const timeline = buildTimeline(sidePotShowdown);
	const noted = timeline.frames.filter((f) => f.note);

	it("is on every step with a note, and only there", () => {
		expect(noted.length).toBeGreaterThan(0);
		for (const f of timeline.frames)
			expect(f.read).toBe(f.note ? readingTime(f.note) : 0);
	});

	it("holds a step with a note until it is read, at every speed", () => {
		for (const speed of [0.5, 1, 2, 4])
			for (const f of timeline.frames) {
				const hold = holdLength(f, speed);
				expect(hold).toBeGreaterThanOrEqual(f.read);
				expect(hold).toBeGreaterThanOrEqual((f.end - f.settled) / speed);
			}
	});

	it("leaves a hand without notes at the timeline's length over the speed", () => {
		const plain = buildTimeline(headsUpCash);
		for (const speed of [0.5, 1, 2, 4])
			expect(playLength(plain, speed)).toBeCloseTo(plain.duration / speed, 6);
		expect(timelineTimeAt(plain, 1000, 2)).toBeCloseTo(2000, 6);
	});

	it("plays a hand with notes for its moves at speed and each note's reading time", () => {
		for (const speed of [0.5, 1, 2, 4]) {
			const expected = timeline.frames.reduce(
				(ms, f) =>
					ms +
					(f.settled - f.start) / speed +
					Math.max((f.end - f.settled) / speed, f.read),
				0,
			);
			expect(playLength(timeline, speed)).toBeCloseTo(expected, 6);
		}
	});

	it("maps real time to the timeline and back", () => {
		for (const speed of [0.5, 1, 4]) {
			const length = playLength(timeline, speed);
			let before = -1;
			for (let real = 0; real <= length; real += 97) {
				const t = timelineTimeAt(timeline, real, speed);
				expect(t).toBeGreaterThan(before);
				before = t;
				expect(realTimeAt(timeline, t, speed)).toBeCloseTo(real, 6);
			}
			expect(timelineTimeAt(timeline, length + 500, speed)).toBe(
				timeline.duration,
			);
			for (const f of timeline.frames) {
				expect(
					timelineTimeAt(
						timeline,
						realTimeAt(timeline, f.settled, speed),
						speed,
					),
				).toBeCloseTo(f.settled, 6);
			}
		}
		expect(advance(timeline, 0, 0, 1)).toBe(0);
	});

	it("spends a note's reading time on the step standing still", () => {
		const f = noted[0];
		const speed = 4;
		const settledAt = realTimeAt(timeline, f.settled, speed);
		const endAt = realTimeAt(timeline, f.end, speed);
		expect(endAt - settledAt).toBeCloseTo(f.read, 6);
		const mid = sceneAt(
			timeline,
			timelineTimeAt(timeline, settledAt + f.read / 2, speed),
		);
		expect(mid).toMatchObject({ step: f.step, progress: 1, note: f.note });
		expect(mid.noteRead).toBeCloseTo(0.5, 6);
		expect(sceneAt(timeline, f.settled).noteRead).toBe(0);
	});

	it("is not spent where the notes aren't shown", () => {
		const plain = withoutNotes(timeline);
		expect(plain.frames.every((f) => f.note === null && f.read === 0)).toBe(
			true,
		);
		// The same steps at the same times, played at the timeline's length.
		expect(plain.frames.map((f) => [f.start, f.settled, f.end])).toEqual(
			timeline.frames.map((f) => [f.start, f.settled, f.end]),
		);
		for (const speed of [0.5, 1, 2, 4])
			expect(playLength(plain, speed)).toBeCloseTo(
				timeline.duration / speed,
				6,
			);
		// And the scenes are the same apart from the note.
		for (const f of timeline.frames) {
			const {
				note: _a,
				noteRead: _b,
				hasNotes: _c,
				...rest
			} = sceneAt(plain, f.settled);
			const {
				note: _d,
				noteRead: _e,
				hasNotes: _f,
				...with_
			} = sceneAt(timeline, f.settled);
			expect(rest).toEqual(with_);
			expect(sceneAt(plain, f.settled)).toMatchObject({
				note: null,
				hasNotes: false,
			});
		}
	});
});

describe("a hand run twice", () => {
	const timeline = buildTimeline(runTwice);
	const steps = timeline.frames.map(
		(f) => `${f.kind} ${f.street}${f.run ? ` run ${f.run}` : ""}`,
	);
	const stepOf = (kind: string, street: string, run?: 1 | 2) => {
		const frame = timeline.frames.find(
			(f) => f.kind === kind && f.street === street && f.run === run,
		);
		if (!frame) throw new Error(`No ${kind} step on the ${street}`);
		return frame;
	};
	const settled = (kind: string, street: string, run?: 1 | 2) =>
		sceneAt(timeline, stepOf(kind, street, run).settled);
	const cards = (board: { card: string }[]) => board.map((c) => c.card);

	/**
	 * What the award steps push to each seat on each run: the chips that fly
	 * from the pot to a stack on the award step of that run.
	 */
	const pushed = (hand: Timeline) =>
		([1, 2] as const).map((run) => {
			const award = hand.frames.filter(
				(f) => f.kind === "award" && f.run === run,
			);
			expect(award).toHaveLength(1);
			const bySeat: Record<number, number> = Object.fromEntries(
				hand.record.seats.map((s) => [s.seat, 0]),
			);
			for (const tween of award[0].tweens)
				if (tween.type === "chips") {
					expect(tween.from).toEqual({ at: "pot" });
					if (tween.to.at !== "stack") throw new Error("Not to a stack");
					bySeat[tween.to.seat] += tween.amount;
				}
			return bySeat;
		});
	/** What the engine awards each seat for the whole hand. */
	const engineAwards = (hand: Timeline) => {
		const final = hand.states[hand.states.length - 1];
		const ranks = rankShowdown(hand.record, final.pots);
		if (!ranks) throw new Error("The record doesn't settle the pots");
		return awardPots(final, { ...ranks, rake: hand.record.rake });
	};

	it("deals the second run after the first, with an award after each", () => {
		expect(steps.slice(13)).toEqual([
			"action flop",
			// The hands turn over; the turn and river are the first run's.
			"showdown flop",
			"street turn run 1",
			"street river run 1",
			"award river run 1",
			"street turn run 2",
			"street river run 2",
			"award river run 2",
		]);
		expect(timeline.runs).toEqual({
			shared: 3,
			boards: [
				["Kc", "Qd", "5d", "8d", "2s"],
				["Kc", "Qd", "5d", "5s", "Jd"],
			],
		});
		// Every step has its timing's tween and hold, the second run's too.
		for (const frame of timeline.frames) {
			const timing = timingAt(timeline, frame.step);
			expect(frame.settled - frame.start).toBe(DURATIONS[timing].tween);
			expect(frame.end - frame.settled).toBe(DURATIONS[timing].hold);
		}
		// The second run's steps are streets and an award like any other.
		expect(
			timeline.frames
				.filter((f) => f.run === 2)
				.map((f) => timingAt(timeline, f.step)),
		).toEqual(["street", "street", "award"]);
	});

	it("names the run on the board tweens of the second run only", () => {
		const boardTweens = (kind: string, street: string, run: 1 | 2) =>
			stepOf(kind, street, run).tweens.filter((tw) => tw.type === "dealBoard");
		expect(boardTweens("street", "turn", 1)).toEqual([
			expect.not.objectContaining({ run: expect.anything() }),
		]);
		expect(boardTweens("street", "turn", 2)).toEqual([
			expect.objectContaining({ index: 3, run: 2 }),
		]);
		expect(boardTweens("street", "river", 2)).toEqual([
			expect.objectContaining({ index: 4, run: 2 }),
		]);
	});

	it("pushes to each winner on each run what the engine awards", () => {
		// Villain's flush wins the first run, the hero's full house the second.
		// The pot is 40,100 and the rake 325, which leaves an odd 39,775: the
		// first run pays 19,888 and the second 19,887, as `awardPots` splits it.
		const [first, second] = pushed(timeline);
		expect(first).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 19888 });
		expect(second).toEqual({ 1: 0, 2: 0, 3: 0, 4: 19887, 5: 0, 6: 0 });
		const whole = engineAwards(timeline);
		expect(whole).toEqual({ 1: 0, 2: 0, 3: 0, 4: 19887, 5: 0, 6: 19888 });
		for (const seat of Object.keys(whole))
			expect(first[+seat] + second[+seat]).toBe(whole[+seat]);
		expect(timeline.outcome).toEqual({
			kind: "awarded",
			awards: whole,
			runs: [first, second],
		});
		// And the stacks end where the engine's awards put them.
		const end = sceneAt(timeline, timeline.duration);
		const final = timeline.states[timeline.states.length - 1];
		for (const p of final.players)
			expect(seatOf(end, p.seat).stack).toBe(p.stack + whole[p.seat]);
	});

	it("pushes the engine's amounts whatever the rake, the pots and the ties", () => {
		// The first run is a tie (both make the same straight) and the villain's
		// flush wins the second.
		const tied: HandRecord = {
			...runTwice,
			seats: runTwice.seats.map((s) =>
				s.seat === 4 ? { ...s, cards: ["Ah", "Js"] } : s,
			),
			board: { flop: ["Kc", "Qd", "5d"], turn: "Td", river: "2s" },
			secondBoard: { flop: ["Kc", "Qd", "5d"], turn: "9d", river: "2d" },
			showdown: [
				{ seat: 6, type: "show", cards: ["Ad", "Jh"] },
				{ seat: 4, type: "show", cards: ["Ah", "Js"] },
			],
		};
		let hands = 0;
		let odd = 0;
		for (const record of [runTwice, runTwicePreflop, tied])
			for (const rake of [0, 1, 2, 3, 325, 326, 500, 12725, 12726, 40100]) {
				const pot = sum(
					replay(record)
						.at(-1)
						?.pots.map((p) => p.amount) ?? [],
				);
				if (rake > pot) continue;
				const hand = buildTimeline({ ...record, rake });
				const [first, second] = pushed(hand);
				const whole = engineAwards(hand);
				for (const seat of Object.keys(whole))
					expect(first[+seat] + second[+seat]).toBe(whole[+seat]);
				// The first run never pays less than the second: it has the odd chips.
				const paid = [first, second].map((run) => sum(Object.values(run)));
				expect(paid[0] + paid[1]).toBe(pot - rake);
				expect(paid[0]).toBeGreaterThanOrEqual(paid[1]);
				odd += paid[0] - paid[1];
				hands++;
			}
		expect(hands).toBe(30);
		expect(odd).toBeGreaterThan(5);
		// The tie: the first run's 19,888 is shared, the second goes to one.
		const [first, second] = pushed(buildTimeline(tied));
		expect([first[4], first[6]]).toEqual([9944, 9944]);
		expect([second[4], second[6]]).toEqual([0, 19887]);
	});

	it("shows the cards both runs share once, and each run's own in its row", () => {
		const end = sceneAt(timeline, timeline.duration);
		expect(cards(end.board)).toEqual(["Kc", "Qd", "5d", "8d", "2s"]);
		expect(end.runs).toMatchObject({ shared: 3, fork: 1 });
		// The second run's own cards only: the flop is not among them.
		expect(cards(end.runs?.board ?? [])).toEqual(["5s", "Jd"]);
		const all = [...cards(end.board), ...cards(end.runs?.board ?? [])];
		expect(new Set(all).size).toBe(7);
	});

	it("keeps the board in one row until the hands are turned over", () => {
		const showdown = stepOf("showdown", "flop");
		for (const frame of timeline.frames.slice(0, showdown.step))
			expect(sceneAt(timeline, frame.settled).runs).toMatchObject({
				fork: 0,
				board: [],
			});
		// The rows part during the step that flips the hands.
		expect(showdown.tweens.map((tw) => tw.type).sort()).toEqual([
			"flip",
			"fork",
		]);
		const mid = sceneAt(timeline, (showdown.start + showdown.settled) / 2);
		expect(mid.runs?.fork).toBeGreaterThan(0);
		expect(mid.runs?.fork).toBeLessThan(1);
		for (const frame of timeline.frames.slice(showdown.step))
			expect(sceneAt(timeline, frame.settled).runs?.fork).toBe(1);
	});

	it("deals the second run's cards only on its own steps", () => {
		expect(settled("award", "river", 1).runs?.board).toEqual([]);
		const turn = stepOf("street", "turn", 2);
		// Nothing yet when the step starts; the card drops in during it.
		expect(sceneAt(timeline, turn.start).runs?.board).toEqual([]);
		const late = sceneAt(
			timeline,
			turn.start + (turn.settled - turn.start) * 0.6,
		);
		expect(late.runs?.board).toEqual([
			expect.objectContaining({ card: "5s", drop: expect.any(Number) }),
		]);
		expect(late.runs?.board[0].drop).toBeGreaterThan(0);
		// The first run's board is all there and doesn't move again.
		expect(late.board.every((c) => c.drop === 0 && c.alpha === 1)).toBe(true);
		expect(cards(settled("street", "turn", 2).runs?.board ?? [])).toEqual([
			"5s",
		]);
		expect(cards(settled("street", "river", 2).runs?.board ?? [])).toEqual([
			"5s",
			"Jd",
		]);
	});

	it("leaves the second run's share in the pot until it is paid", () => {
		expect(settled("street", "river", 1)).toMatchObject({
			potTotal: 40100,
			potChips: 40100,
		});
		// The first run's share and the rake leave together.
		const first = stepOf("award", "river", 1);
		expect(sceneAt(timeline, first.settled)).toMatchObject({
			potTotal: 19887,
			potChips: 19887,
			pots: [{ amount: 19887, eligible: [4, 6] }],
		});
		expect(settled("street", "river", 2).potTotal).toBe(19887);
		expect(sceneAt(timeline, timeline.duration)).toMatchObject({
			potTotal: 0,
			pots: [],
		});
		// The pots add up to the pot at every moment of both awards.
		for (const run of [1, 2] as const) {
			const award = stepOf("award", "river", run);
			for (let t = award.start; t <= award.end; t += 23) {
				const scene = sceneAt(timeline, t);
				expect(sum(scene.pots.map((p) => p.amount))).toBe(scene.potTotal);
				expect(scene.potChips).toBe(scene.potTotal);
			}
		}
	});

	it("tags each winner with the run they won, and keeps the tags to the end", () => {
		const wins = (scene: Scene) =>
			Object.fromEntries(
				scene.seats
					.filter((s) => s.tag?.tone === "win")
					.map((s) => [s.seat, [s.tag?.runs, s.tag?.amount, s.tag?.fresh]]),
			);
		expect(wins(settled("award", "river", 1))).toEqual({
			6: [[1], 19888, true],
		});
		// Still tagged while the second run is dealt, but no longer fresh.
		expect(wins(settled("street", "river", 2))).toEqual({
			6: [[1], 19888, false],
		});
		expect(wins(sceneAt(timeline, timeline.duration))).toEqual({
			6: [[1], 19888, false],
			4: [[2], 19887, true],
		});
	});

	it("says which board each step's numbers are about", () => {
		const board = (kind: string, street: string, run?: 1 | 2) =>
			boardAt(timeline, stepOf(kind, street, run).step);
		expect(board("showdown", "flop")).toEqual({
			board: ["Kc", "Qd", "5d"],
			dead: [],
		});
		expect(board("street", "turn", 1)).toEqual({
			board: ["Kc", "Qd", "5d", "8d"],
			dead: [],
		});
		expect(board("award", "river", 1).board).toHaveLength(5);
		// The second run is dealt from a deck without the first run's own cards.
		expect(board("street", "turn", 2)).toEqual({
			board: ["Kc", "Qd", "5d", "5s"],
			dead: ["8d", "2s"],
		});
		expect(board("award", "river", 2)).toEqual({
			board: ["Kc", "Qd", "5d", "5s", "Jd"],
			dead: ["8d", "2s"],
		});
	});

	it("runs a whole board twice when the players are all in before the flop", () => {
		const hand = buildTimeline(runTwicePreflop);
		expect(hand.runs?.shared).toBe(0);
		expect(
			hand.frames
				.filter((f) => f.run)
				.map((f) => `${f.kind} ${f.street} run ${f.run}`),
		).toEqual([
			"street flop run 1",
			"street turn run 1",
			"street river run 1",
			"award river run 1",
			"street flop run 2",
			"street turn run 2",
			"street river run 2",
			"award river run 2",
		]);
		const flop = hand.frames.find((f) => f.run === 2 && f.street === "flop");
		expect(
			flop?.tweens.map((tw) => tw.type === "dealBoard" && [tw.index, tw.run]),
		).toEqual([
			[0, 2],
			[1, 2],
			[2, 2],
		]);
		// The short stack wins the main pot on the first run; the hero wins the
		// side pot on it, and both pots on the second.
		const [first, second] = pushed(hand);
		expect(first).toMatchObject({ 3: 6113, 7: 48125, 9: 0 });
		expect(second).toMatchObject({ 3: 0, 7: 54237, 9: 0 });
		expect(engineAwards(hand)).toMatchObject({ 3: 6113, 7: 102362, 9: 0 });
		// After the first run the pot tag lists what is left of each pot.
		const paid = hand.frames.find((f) => f.kind === "award" && f.run === 1);
		expect(sceneAt(hand, paid?.settled ?? 0).pots).toEqual([
			{ amount: 6112, eligible: [3, 7, 9] },
			{ amount: 48125, eligible: [7, 9] },
		]);
		// A player who wins on both runs has both on the tag, and the total.
		const end = sceneAt(hand, hand.duration);
		expect(seatOf(end, 7).tag).toMatchObject({ runs: [1, 2], amount: 102362 });
		expect(seatOf(end, 3).tag).toMatchObject({ runs: [1], amount: 6113 });
		expect(cards(end.runs?.board ?? [])).toEqual([
			"Qd",
			"7s",
			"3c",
			"Td",
			"6h",
		]);
	});

	it("deals both boards and names no winner when the cards can't settle it", () => {
		// Only the hero's cards are known.
		const { showdown: _, ...unseen } = runTwice;
		const hand = buildTimeline(unseen);
		expect(hand.outcome).toEqual({ kind: "undecided" });
		expect(hand.frames.some((f) => f.kind === "award")).toBe(false);
		expect(hand.frames.at(-1)).toMatchObject({
			kind: "street",
			street: "river",
			run: 2,
		});
		const end = sceneAt(hand, hand.duration);
		expect(end.undecided).toBe(true);
		expect(end.potTotal).toBe(40100);
		expect(cards(end.runs?.board ?? [])).toEqual(["5s", "Jd"]);
		expect(end.seats.some((s) => s.tag?.tone === "win")).toBe(false);
	});

	it("has its rows apart from the first step when a bet follows the shared cards", () => {
		// No site writes this: the boards share no card, yet the last bet was
		// on the flop, so no step turns the hands over before the first flop.
		const hand = buildTimeline({
			...runTwice,
			secondBoard: { flop: ["9h", "8h", "2c"], turn: "5s", river: "Jd" },
		});
		expect(hand.runs?.shared).toBe(0);
		expect(
			hand.frames.some((f) => f.tweens.some((t) => t.type === "fork")),
		).toBe(false);
		for (const frame of hand.frames)
			expect(sceneAt(hand, frame.settled).runs?.fork).toBe(1);
		expect(sceneAt(hand, 0).runs?.fork).toBe(1);
	});
});

describe("a second board on a hand that was not run twice", () => {
	const same = (record: HandRecord, secondBoard: HandRecord["secondBoard"]) => {
		const withBoard = { ...record, secondBoard };
		expect(validate(withBoard)).toEqual([]);
		const { record: _a, ...plain } = buildTimeline(record);
		const { record: _b, ...other } = buildTimeline(withBoard);
		expect(other).toEqual(plain);
		expect(other.runs).toBeUndefined();
		for (const frame of plain.frames) expect(frame).not.toHaveProperty("run");
		// And every scene is the same, standing still and part-way.
		const [a, b] = [buildTimeline(record), buildTimeline(withBoard)];
		for (let t = 0; t <= a.duration; t += 97)
			expect(sceneAt(b, t)).toEqual(sceneAt(a, t));
		expect(sceneAt(b, 0)).not.toHaveProperty("runs");
	};

	it("changes nothing when the hand ended without a showdown", () => {
		same(headsUpCash, { flop: ["Qh", "8d", "3c"], turn: "9s" });
	});

	it("changes nothing when the second board is short of five cards", () => {
		same(sidePotShowdown, { flop: ["Kh", "9s", "4s"], turn: "7d" });
	});

	it("changes nothing when the hand is not finished", () => {
		const unfinished = {
			...runTwice,
			actions: runTwice.actions.slice(0, -1),
			board: { flop: runTwice.board.flop },
		};
		const { showdown: _s, notes: _n, secondBoard, ...record } = unfinished;
		same(record, secondBoard);
	});
});

describe("what the pots pay (#97)", () => {
	const fixture = (name: string) =>
		readFileSync(
			new URL(`../../engine/src/ggpoker/fixtures/${name}.txt`, import.meta.url),
			"utf8",
		);
	const parse = (text: string) => {
		const result = parseGGPoker(text);
		expect(result.errors).toEqual([]);
		return result.hands[0];
	};
	const edit = (text: string, ...pairs: [string, string][]) =>
		pairs.reduce((t, [from, to]) => {
			expect(t).toContain(from);
			return t.replace(from, to);
		}, text);
	// `side_pot_rake.txt` with the big blind's three Jacks winning the main
	// pot and the hero's Kings the side pot. GGPoker's split of the rake
	// (`splitRake`) takes the jackpot fee and most of the rake from the main
	// pot, so it pays $11.05 and $0.23, where the whole rake off the main pot
	// would pay $11.04 and $0.24.
	const twoWinners = edit(
		fixture("side_pot_rake"),
		[
			"7c8d9e0f: shows [Jd Td] (Pair of Jacks)",
			"7c8d9e0f: shows [Jd Jh] (Three Jacks)",
		],
		[
			"Hero collected $11.05 from pot\nHero collected $0.23 from pot",
			"7c8d9e0f collected $11.05 from pot\nHero collected $0.23 from pot",
		],
		[
			"showed [Kd Ks] and won ($11.28) with Pair of Kings",
			"showed [Kd Ks] and won ($0.23) with Pair of Kings",
		],
		[
			"showed [Jd Td] and lost with Pair of Jacks",
			"showed [Jd Jh] and won ($11.05) with Three Jacks",
		],
	);

	it("pays each pot as the site's rule splits the rake, and says the amounts are estimated", () => {
		const record = parse(twoWinners);
		const hand = buildTimeline(record);
		expect(hand.outcome).toMatchObject({
			kind: "awarded",
			awards: { 1: 23, 3: 1105 },
			estimates: ["rakeSplit"],
		});
		// What the engine's rule before #97 paid.
		const final = replay(record).at(-1);
		const ranks = final && rankShowdown(record, final.pots);
		if (!final || !ranks) throw new Error("no showdown");
		expect(awardPots(final, { ...ranks, rake: record.rake })).toMatchObject({
			1: 24,
			3: 1104,
		});
		// The step that pays pushes those amounts, and the stacks end with them.
		const award = hand.frames.find((f) => f.kind === "award");
		expect(
			award?.tweens.flatMap((t) =>
				t.type === "chips" && t.to.at === "stack"
					? [[t.to.seat, t.amount]]
					: [],
			),
		).toEqual([
			[1, 23],
			[3, 1105],
		]);
	});

	it("says nothing is estimated when every pot pays the same player", () => {
		const hand = buildTimeline(parse(fixture("side_pot_rake")));
		expect(hand.outcome).toEqual({
			kind: "awarded",
			awards: { 1: 1128, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
		});
	});

	it("gives a GGPoker run's odd chip to the run whose winner sits first after the button", () => {
		// `run_it_twice.txt`: the hero, first after the button, wins the second
		// run and takes the odd cent of $16.15. A raked pot that the runs pay
		// to two players is GGPoker's to split, so the amounts are estimated
		// (review of #127, R2).
		const record = parse(fixture("run_it_twice"));
		const hand = buildTimeline(record);
		expect(hand.outcome).toMatchObject({
			kind: "awarded",
			runs: [
				{ 2: 0, 3: 807 },
				{ 2: 808, 3: 0 },
			],
			estimates: ["sharedPot"],
		});
		const final = replay(record).at(-1);
		const ranks = final && rankShowdown(record, final.pots);
		if (!final || !ranks) throw new Error("no showdown");
		expect(hand.outcome).toMatchObject({
			awards: payout(record, final, ranks).awards,
		});
	});
});

describe("the to-act bar's hand-off (issue #166)", () => {
	const timeline = buildTimeline(typicalHand);
	const frameOf = (tl: Timeline, action: number) => {
		const frame = tl.frames.find((f) => f.actions.includes(action));
		if (!frame) throw new Error(`No step for action ${action}`);
		return frame;
	};
	const toActAt = (tl: Timeline, t: number, played?: Played) =>
		sceneAt(tl, t, played).seats.find((s) => s.toAct)?.seat ?? null;
	/** The timeline time `ms` of real time before `frame`'s hold ends. */
	const beforeEnd = (
		tl: Timeline,
		frame: Timeline["frames"][number],
		ms: number,
		speed: number,
	) => timelineTimeAt(tl, realTimeAt(tl, frame.end, speed) - ms, speed);

	// Cleo (seat 3) raises before the flop, and Dov (seat 4) is next; on the
	// flop Finn (seat 6) checks, and Cleo is next.
	const raise = frameOf(timeline, 4);
	const check = frameOf(timeline, 8);
	// Ada (seat 1) folds, and Bram (seat 2) is next.
	const fold = frameOf(timeline, 2);

	it.each([1, 2])(
		"keeps the bar on the player who acted until %dx's last 0.5 s of the hold, scaled, then moves it",
		(speed) => {
			const played = { speed };
			for (const [frame, actor, next] of [
				[raise, 3, 4],
				[check, 6, 3],
			] as const) {
				const lead = HAND_OFF / speed;
				// The hold is 1.5 s at 1×, 0.75 s at 2×: the bar moves 1 s or
				// 0.5 s into it, 0.5 s or 0.25 s before the next action starts.
				expect(realTimeAt(timeline, frame.end, speed)).toBeCloseTo(
					realTimeAt(timeline, frame.settled, speed) +
						DURATIONS.action.hold / speed,
				);
				expect(handOffAt(timeline, frame.step, played)).toBeCloseTo(
					frame.end - HAND_OFF,
				);
				expect(toActAt(timeline, frame.start, played)).toBe(actor);
				expect(toActAt(timeline, frame.settled, played)).toBe(actor);
				expect(
					toActAt(
						timeline,
						beforeEnd(timeline, frame, lead + 1, speed),
						played,
					),
				).toBe(actor);
				expect(
					toActAt(timeline, beforeEnd(timeline, frame, lead, speed), played),
				).toBe(next);
				expect(toActAt(timeline, frame.end - 1, played)).toBe(next);
				// The figures go with the bar.
				const turn = turnStats(timeline);
				for (const t of [
					frame.settled,
					beforeEnd(timeline, frame, lead + 1, speed),
					beforeEnd(timeline, frame, lead, speed),
				]) {
					const scene = sceneAt(timeline, t, played);
					expect(turnAt(turn, scene)?.seat).toBe(
						scene.seats.find((s) => s.toAct)?.seat,
					);
				}
			}
		},
	);

	it.each([1, 2])("moves the bar on a fold at once, at %dx", (speed) => {
		expect(handOffAt(timeline, fold.step, { speed })).toBe(fold.settled);
		expect(toActAt(timeline, fold.settled - 1, { speed })).toBe(1);
		expect(toActAt(timeline, fold.settled, { speed })).toBe(2);
	});

	it("lands on the next player when the clock wasn't played into the hold", () => {
		// A step forward or a seek: settled is where the next player is to act.
		expect(toActAt(timeline, raise.settled)).toBe(4);
		expect(handOffAt(timeline, raise.step)).toBe(raise.settled);
		// And nothing else in the scene depends on how the clock got there.
		const { seats: a, ...still } = sceneAt(timeline, raise.settled);
		const { seats: b, ...played } = sceneAt(timeline, raise.settled, {
			speed: 1,
		});
		expect(played).toEqual(still);
		expect(b.map(({ toAct: _, ...s }) => s)).toEqual(
			a.map(({ toAct: _, ...s }) => s),
		);
	});

	it("moves the bar when the hold ends under reduced motion", () => {
		const played = { speed: 1, reduced: true };
		expect(handOffAt(timeline, raise.step, played)).toBe(raise.end);
		expect(toActAt(timeline, raise.settled, played)).toBe(3);
		expect(toActAt(timeline, raise.end - 1, played)).toBe(3);
		// As the hold ends Dov's fold starts, with the bar on Dov.
		expect(toActAt(timeline, raise.end, played)).toBe(4);
	});

	it("hands off 0.5 s before the end of a hold a note stretches", () => {
		const noted = buildTimeline({
			...typicalHand,
			notes: { 4: "Cleo opens from the cutoff with a strong hand." },
		});
		const frame = frameOf(noted, 4);
		for (const speed of [1, 2, 4]) {
			const real = realTimeAt(noted, frame.end, speed);
			expect(real - realTimeAt(noted, frame.settled, speed)).toBe(
				holdLength(frame, speed),
			);
			expect(
				realTimeAt(noted, handOffAt(noted, frame.step, { speed }), speed),
			).toBeCloseTo(real - HAND_OFF / speed);
		}
	});
});
