import { type HandRecord, replay, validate } from "@hand-replayer/engine";
import { describe, expect, it } from "vitest";
import { fixtures, headsUpCash, nineHanded, sidePotShowdown } from "./fixtures";
import {
	advance,
	buildTimeline,
	holdLength,
	playLength,
	readingTime,
	realTimeAt,
	type Scene,
	sceneAt,
	stepAt,
	timelineTimeAt,
	withoutNotes,
} from "./timeline";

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
