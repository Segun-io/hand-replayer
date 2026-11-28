import { type HandRecord, replay, validate } from "@hand-replayer/engine";
import { describe, expect, it } from "vitest";
import { fixtures, headsUpCash, nineHanded, sidePotShowdown } from "./fixtures";
import { buildTimeline, type Scene, sceneAt, stepAt } from "./timeline";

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

	it("names no winner when nobody left has known cards", () => {
		const timeline = buildTimeline({
			...sidePotShowdown,
			seats: sidePotShowdown.seats.map(({ cards: _, ...seat }) => seat),
			heroSeat: undefined,
			showdown: undefined,
		});
		expect(timeline.frames.some((f) => f.kind === "award")).toBe(false);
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
		// At its start a frame still shows the step before it.
		expect({ ...sceneAt(timeline, frame.start), step: 4, progress: 1 }).toEqual(
			{
				...sceneAt(timeline, timeline.frames[4].settled),
				kind: frame.kind,
				street: frame.street,
			},
		);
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

	it("gives the same scene for the same time, whatever was asked before", () => {
		const timeline = buildTimeline(nineHanded);
		const times = [0, 2500, 731, timeline.duration, 9999, 12];
		const first = times.map((t) => sceneAt(timeline, t));
		const again = [...times].reverse().map((t) => sceneAt(timeline, t));
		expect(again.reverse()).toEqual(first);
		expect(sceneAt(buildTimeline(nineHanded), 2500)).toEqual(first[1]);
	});
});
