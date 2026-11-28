import { readdirSync, readFileSync } from "node:fs";
import {
	type Card,
	contentKey,
	fingerprint,
	type HandRecord,
	legalActions,
	parseGGPoker,
	parsePokerStars,
	replay,
	stats,
	validate,
} from "@hand-replayer/engine";
import { describe, expect, test } from "vitest";
import {
	addAction,
	addSeat,
	amountText,
	bbText,
	type Compiled,
	compile,
	type Draft,
	draftFromRecord,
	newDraft,
	type PlayAction,
	parseAmount,
	parseBb,
	percentOfPot,
	potSized,
	recordToSave,
	removeFrom,
	removeSeat,
	setAmount,
	setButton,
	setCards,
	setField,
	setGame,
	setHero,
	setNote,
	setSeat,
	setShowdown,
	setStackUnit,
	setStreet,
	setTableSize,
	standardPosts,
	undo,
	undoTarget,
} from "./model";

const root = new URL("../../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const dir = (path: string) =>
	readdirSync(new URL(path, root))
		.filter((name) => name.endsWith(".txt"))
		.map((name) => `${path}/${name}`);

/** Every hand the repo has as text, imported. */
const imported: { name: string; record: HandRecord }[] = [
	...dir("docs/research/samples"),
	...dir("packages/engine/src/pokerstars/fixtures"),
	...dir("packages/engine/src/ggpoker/fixtures"),
].flatMap((path) => {
	const text = read(path);
	const parse = /^Poker Hand #/m.test(text) ? parseGGPoker : parsePokerStars;
	return parse(text).hands.map((record, i) => ({
		name: `${path.split("/").pop()} #${i + 1}`,
		record,
	}));
});

/** Plays the next action the way the page does: only what the engine lists. */
function act(draft: Draft, type: PlayAction["type"], amount?: number): Draft {
	const { next } = compile(draft);
	if (next.kind !== "act") throw new Error(`Nobody is to act: ${next.kind}`);
	const legal = next.legal.find((l) => l.type === type);
	if (!legal) throw new Error(`${type} is not legal here`);
	const { seat, state } = next;
	const street = state.street;
	if (!("min" in legal))
		return addAction(draft, { seat, street, type } as PlayAction);
	const chips = type === "call" ? legal.min : (amount ?? legal.min);
	if (chips < legal.min || chips > legal.max)
		throw new Error(`${chips} is outside ${legal.min} to ${legal.max}`);
	return addAction(draft, { seat, street, type, amount: chips } as PlayAction);
}

const awards = (compiled: Compiled) =>
	compiled.timeline?.outcome.kind === "awarded"
		? Object.fromEntries(
				Object.entries(compiled.timeline.outcome.awards).filter(
					([, won]) => won > 0,
				),
			)
		: compiled.timeline?.outcome.kind;

/**
 * The hand of the issue: an 8-max tournament with a big blind ante. The short
 * stack shoves before the flop, and the hero and the big blind go to the
 * river, which makes a side pot.
 */
function tournamentSetup(): Draft {
	let d = setGame(newDraft(), "tournament");
	d = setTableSize(d, 8);
	d = setStackUnit(d, "chips");
	d = setField(d, "sb", "100");
	d = setField(d, "bb", "200");
	d = setField(d, "anteType", "bb");
	d = setField(d, "ante", "200");
	for (const s of d.seats) d = setSeat(d, s.seat, { stack: "10000" });
	d = setSeat(d, 3, { stack: "15000" });
	d = setSeat(d, 4, { stack: "3000" });
	d = setSeat(d, 6, { stack: "20000" });
	d = setHero(d, 6);
	return setCards(d, 6, ["Ah", "Ad"]);
}

function tournamentHand(riverBet = 3000): Draft {
	let d = tournamentSetup();
	d = act(d, "raise", 3000); // seat 4, all in
	d = act(d, "fold"); // 5
	d = act(d, "call"); // 6, the hero
	for (const _ of [7, 8, 1, 2]) d = act(d, "fold");
	d = act(d, "call"); // 3, the big blind
	d = setStreet(d, "flop", ["Ks", "7d", "2c"]);
	d = act(d, "check");
	d = act(d, "bet", 2000);
	d = act(d, "call");
	d = setStreet(d, "turn", ["9h"]);
	d = act(d, "check");
	d = act(d, "bet", 4000);
	d = act(d, "call");
	d = setStreet(d, "river", ["3s"]);
	d = act(d, "check");
	d = act(d, "bet", riverBet);
	d = act(d, "call");
	d = setCards(d, 3, ["Qs", "Qh"]);
	d = setCards(d, 4, ["Kc", "Kd"]);
	for (const seat of [3, 4, 6]) d = setShowdown(d, seat, "show");
	return d;
}

describe("amounts as text", () => {
	test("chips are whole numbers; a currency has up to two decimals", () => {
		expect(parseAmount("1,250", false)).toBe(1250);
		expect(parseAmount("12.5", false)).toBeNull();
		expect(parseAmount("0.50", true)).toBe(50);
		expect(parseAmount(".5", true)).toBe(50);
		expect(parseAmount("3", true)).toBe(300);
		expect(parseAmount("3.", true)).toBe(300);
		expect(parseAmount("1.005", true)).toBeNull();
		for (const bad of ["", ".", "abc", "-5", "1e3", " "]) {
			expect(parseAmount(bad, true)).toBeNull();
			expect(parseAmount(bad, false)).toBeNull();
		}
	});

	test("an amount written as text reads back as the same amount", () => {
		for (const n of [0, 1, 5, 50, 99, 100, 105, 250, 12345, 1000000]) {
			expect(parseAmount(amountText(n, true), true)).toBe(n);
			expect(parseAmount(amountText(n, false), false)).toBe(n);
		}
		expect(amountText(50, true)).toBe("0.50");
		expect(amountText(300, true)).toBe("3");
	});

	test("big blinds", () => {
		expect(parseBb("100", 200)).toBe(20000);
		expect(parseBb("12.5", 200)).toBe(2500);
		expect(parseBb("x", 200)).toBeNull();
		expect(bbText(2500, 200)).toBe("12.5");
		expect(bbText(20000, 200)).toBe("100");
	});
});

describe("a new hand", () => {
	test("is valid as it stands, and the first player can act", () => {
		const c = compile(newDraft());
		expect(c.problems).toEqual([]);
		expect(c.record && validate(c.record)).toEqual([]);
		expect(c.record?.seats.map((s) => s.stack)).toEqual(Array(6).fill(10000));
		expect(c.record?.source).toBeUndefined();
		expect(c.next.kind).toBe("act");
		// Under the gun: the seat after the blinds.
		expect(c.next.kind === "act" && c.next.seat).toBe(4);
		expect(c.positions).toMatchObject({ 1: "BTN", 2: "SB", 3: "BB", 4: "UTG" });
	});

	test("its actions are the engine's legal actions", () => {
		const c = compile(newDraft());
		if (c.next.kind !== "act" || !c.record) throw new Error("not to act");
		const state = replay(c.record).at(-1);
		expect(state && c.next.legal).toEqual(state && legalActions(state));
		expect(c.next.legal).toEqual([
			{ type: "fold" },
			{ type: "call", min: 100, max: 100 },
			{ type: "raise", min: 200, max: 10000 },
		]);
	});

	test("cash and tournament keep the amounts, so the hand stays the same", () => {
		const cash = newDraft();
		const tournament = setGame(cash, "tournament");
		expect(tournament.sb).toBe("50");
		expect(tournament.bb).toBe("100");
		const c = compile(tournament);
		expect(c.problems).toEqual([]);
		expect(c.record?.currency).toBe("chips");
		expect(c.record?.tournament).toEqual({
			id: "",
			name: "",
			buyIn: 0,
			level: 1,
			playersLeft: 0,
			payouts: [],
		});
		expect(setGame(tournament, "cash").sb).toBe("0.50");
	});

	test("stacks typed in big blinds follow the big blind", () => {
		const d = setField(newDraft(), "bb", "2");
		expect(compile(d).record?.seats[0].stack).toBe(20000);
		const chips = setStackUnit(d, "chips");
		expect(chips.seats[0].stack).toBe("200");
		expect(setStackUnit(chips, "bb").seats[0].stack).toBe("100");
	});
});

describe("the forced posts", () => {
	test("are accepted by the engine for every table size, ante and straddle", () => {
		for (let size = 2; size <= 9; size++)
			for (const anteType of ["none", "bb", "each"] as const)
				for (const straddle of ["", "2"])
					for (let button = 1; button <= size; button++) {
						let d = setTableSize(newDraft(), size);
						d = setButton(d, button);
						d = setField(d, "anteType", anteType);
						d = setField(d, "ante", anteType === "none" ? "" : "0.25");
						if (size > 2) d = setField(d, "straddle", straddle);
						const c = compile(d);
						expect(
							c.problems,
							`${size} ${anteType} ${straddle} ${button}`,
						).toEqual([]);
						expect(c.next.kind).toBe("act");
					}
	});

	test("a short stack posts what it has", () => {
		let d = tournamentSetup();
		d = setField(d, "anteType", "each");
		d = setField(d, "ante", "25");
		// The small blind has less than the ante and the blind together.
		d = setSeat(d, 2, { stack: "60" });
		// The big blind has less than the blind.
		d = setSeat(d, 3, { stack: "150" });
		const c = compile(d);
		expect(c.problems).toEqual([]);
		const posts = c.record?.actions.filter((a) => a.type === "post") ?? [];
		expect(posts.filter((p) => p.seat === 2)).toMatchObject([
			{ kind: "ante", amount: 25 },
			{ kind: "sb", amount: 35 },
		]);
		expect(posts.filter((p) => p.seat === 3)).toMatchObject([
			{ kind: "ante", amount: 25 },
			{ kind: "bb", amount: 125 },
		]);
	});

	test("heads-up the button is the small blind", () => {
		const c = compile(setTableSize(newDraft(), 2));
		expect(c.record?.actions).toMatchObject([
			{ seat: 1, kind: "sb" },
			{ seat: 2, kind: "bb" },
		]);
		expect(c.next.kind === "act" && c.next.seat).toBe(1);
	});

	test("a straddle comes from the seat after the big blind", () => {
		const c = compile(setField(newDraft(), "straddle", "2"));
		expect(c.record?.straddle).toBe(200);
		expect(c.record?.actions.at(-1)).toMatchObject({
			seat: 4,
			kind: "straddle",
			amount: 200,
		});
		expect(c.next.kind === "act" && c.next.seat).toBe(5);
	});

	test("the editor's posts are what a standard imported hand has", () => {
		const standard = imported.filter(({ record }) => {
			const posts = record.actions.filter((a) => a.type === "post");
			const built = standardPosts(record);
			return (
				posts.length === built.length &&
				built.every((b) =>
					posts.some((p) => JSON.stringify(p) === JSON.stringify(b)),
				)
			);
		});
		// Most real hands post the standard way; the rest have dead blinds,
		// straddles from other seats or sitting-out players.
		expect(standard.length).toBeGreaterThan(imported.length / 2);
	});
});

describe("problems are shown where the engine points", () => {
	const places = (c: Compiled) =>
		c.problems.map((p) => `${p.at.tab}:${p.at.id}`);

	test("setup fields", () => {
		expect(places(compile(setField(newDraft(), "sb", "")))).toEqual([
			"setup:sb",
		]);
		expect(places(compile(setField(newDraft(), "bb", "x")))).toEqual([
			"setup:bb",
		]);
		expect(places(compile(setSeat(newDraft(), 3, { stack: "" })))).toEqual([
			"setup:seat-3-stack",
		]);
		expect(places(compile(setSeat(newDraft(), 3, { name: " " })))).toEqual([
			"setup:seat-3-name",
		]);
		expect(
			places(compile(setSeat(newDraft(), 3, { name: "Player 2" }))),
		).toEqual(["setup:seat-3-name"]);
		const anteless = setField(newDraft(), "anteType", "each");
		expect(places(compile(anteless))).toEqual(["setup:ante"]);
		expect(compile(anteless).next.kind).toBe("setup");
		expect(compile(anteless).timeline).toBeNull();
	});

	test("the engine's own reasons reach their fields", () => {
		// A big blind smaller than the small blind: the engine's "Invalid blinds".
		const blinds = compile(setField(newDraft(), "bb", "0.25"));
		expect(blinds.problems).toEqual([
			{
				at: { tab: "setup", id: "bb" },
				message: "The big blind can't be smaller than the small blind.",
			},
		]);
		const straddle = compile(setField(newDraft(), "straddle", "1.50"));
		expect(straddle.problems).toEqual([
			{
				at: { tab: "setup", id: "straddle" },
				message: "A straddle is at least twice the big blind.",
			},
		]);
	});

	test("an action that can no longer happen is a problem at that action", () => {
		let d = newDraft();
		d = act(d, "raise", 300); // seat 4
		d = act(d, "call"); // seat 5
		d = act(d, "fold"); // seat 6
		expect(compile(d).problems).toEqual([]);
		// Seat 4 now has less than the raise.
		const broke = setSeat(d, 4, { stack: "2" });
		const c = compile(broke);
		expect(c.problems).toEqual([
			{
				at: { tab: "actions", id: "action-0" },
				message: "This amount isn't allowed here.",
			},
		]);
		expect(c.record).toBeNull();
		expect(c.applied).toBe(0);
		expect(c.next.kind).toBe("blocked");
		// The preview still has the hand up to that action.
		expect(c.shown?.actions.every((a) => a.type === "post")).toBe(true);
		expect(compile(removeFrom(broke, 0)).problems).toEqual([]);
	});

	test("a rake larger than the pot is refused at the rake", () => {
		let d = newDraft();
		for (const _ of [4, 5, 6, 1, 2]) d = act(d, "fold");
		expect(compile(d).next.kind).toBe("over");
		// The big blind's uncalled half goes back; the pot is the two small blinds.
		expect(awards(compile(d))).toEqual({ 3: 100 });
		const raked = setField(d, "rake", "5");
		const c = compile(raked);
		expect(c.problems).toEqual([
			{
				at: { tab: "setup", id: "rake" },
				message: "The rake can't be more than the pot, which is $1.00.",
			},
		]);
		expect(c.record).toBeNull();
		const fits = compile(setField(d, "rake", "0.05"));
		expect(fits.problems).toEqual([]);
		expect(fits.record?.rake).toBe(5);
		expect(awards(fits)).toEqual({ 3: 95 });
	});
});

describe("building the tournament hand", () => {
	test("the short stack's shove makes a main pot and a side pot, awarded by the evaluator", () => {
		const c = compile(tournamentHand());
		expect(c.problems).toEqual([]);
		expect(c.record && validate(c.record)).toEqual([]);
		expect(c.next).toEqual({ kind: "showdown", seats: [3, 4, 6] });
		const final = c.timeline?.states.at(-1);
		// Main: three stacks of 3,000, the small blind's 100 and the ante's 200.
		expect(final?.pots).toEqual([
			{ amount: 9300, eligible: [3, 4, 6] },
			{ amount: 18000, eligible: [3, 6] },
		]);
		// Kings full for the short stack; the hero's aces beat the queens.
		expect(awards(c)).toEqual({ 4: 9300, 6: 18000 });
		expect(c.record?.tournament?.level).toBe(1);
		expect(c.record?.heroSeat).toBe(6);
	});

	test("a hand at the showdown is not saved until the pots can be awarded", () => {
		let d = tournamentHand();
		d = undo(d);
		expect(d.showdown).toEqual([]);
		let c = compile(d);
		// Every hand is known, so the evaluator can already settle it.
		expect(awards(c)).toEqual({ 4: 9300, 6: 18000 });
		// A hand nobody has seen can't be compared.
		d = setCards(d, 3, null);
		c = compile(d);
		expect(awards(c)).toBe("undecided");
		expect(c.record).toBeNull();
		expect(c.problems).toEqual([
			{
				at: { tab: "actions", id: "showdown" },
				message:
					"Say who shows and who mucks, so that the pots can be awarded.",
			},
		]);
		// The big blind mucks: the hero takes the side pot.
		c = compile(setShowdown(d, 3, "muck"));
		expect(c.problems).toEqual([]);
		expect(awards(c)).toEqual({ 4: 9300, 6: 18000 });
		expect(c.record?.showdown).toEqual([{ seat: 3, type: "muck" }]);
	});

	test("changing the river bet moves the call after it, by the engine's amount", () => {
		const d = tournamentHand();
		const river = d.actions.findIndex(
			(a) => a.street === "river" && a.type === "bet",
		);
		const c = compile(setAmount(d, river, 5000));
		expect(c.problems).toEqual([]);
		expect(c.record?.actions.slice(-2)).toEqual([
			{ seat: 6, street: "river", type: "bet", amount: 5000 },
			{ seat: 3, street: "river", type: "call", amount: 5000 },
		]);
		// Who showed is kept: an amount doesn't change who is in at the end.
		expect(c.record?.showdown).toEqual([
			{ seat: 3, type: "show", cards: ["Qs", "Qh"] },
			{ seat: 4, type: "show", cards: ["Kc", "Kd"] },
			{ seat: 6, type: "show", cards: ["Ah", "Ad"] },
		]);
		expect(awards(c)).toEqual({ 4: 9300, 6: 22000 });
		// More than the big blind has: the call is for what is left.
		const more = compile(setAmount(d, river, 9000));
		expect(more.record?.actions.at(-1)).toMatchObject({
			type: "call",
			amount: 5800,
		});
		// Below the minimum the engine refuses the bet itself.
		const less = compile(setAmount(d, river, 100));
		expect(less.problems[0]).toEqual({
			at: { tab: "actions", id: `action-${river}` },
			message: "This amount isn't allowed here.",
		});
		expect(less.applied).toBe(river);
	});

	test("a note stays on its action and is saved under the record's index", () => {
		let d = tournamentHand();
		const turn = d.actions.findIndex(
			(a) => a.street === "turn" && a.type === "bet",
		);
		d = setNote(d, turn, "Sizing up on the brick.");
		const c = compile(d);
		expect(c.record?.notes).toEqual({
			[turn + c.postCount]: "Sizing up on the brick.",
		});
		expect(
			c.timeline?.frames
				.find((f) => f.note)
				?.actions.map((i) => c.record?.actions[i]),
		).toEqual([{ seat: 6, street: "turn", type: "bet", amount: 4000 }]);
		// It comes back on the same action when the hand is opened again.
		const again = draftFromRecord(c.record as HandRecord);
		expect(again.notes).toEqual({ [turn]: "Sizing up on the brick." });
		// A note is at most 280 characters.
		expect(setNote(d, 0, "x".repeat(400)).notes[0]).toHaveLength(280);
		expect(setNote(d, turn, "").notes).toEqual({});
		// Removing the action removes its note.
		expect(compile(removeFrom(d, turn)).record?.notes).toBeUndefined();
	});

	test("undo takes back the showdown, then streets and actions, last first", () => {
		let d = tournamentHand();
		const steps: string[] = [];
		for (let target = undoTarget(d); target; target = undoTarget(d)) {
			steps.push(
				target.kind === "street"
					? target.street
					: target.kind === "action"
						? d.actions[target.index].type
						: target.kind,
			);
			d = undo(d);
			expect(compile(d).problems.filter((p) => p.at.id !== "showdown")).toEqual(
				[],
			);
		}
		expect(steps).toEqual([
			"showdown",
			...["call", "bet", "check", "river"],
			...["call", "bet", "check", "turn"],
			...["call", "bet", "check", "flop"],
			...["call", "fold", "fold", "fold", "fold", "call", "fold", "raise"],
		]);
		expect(d.actions).toEqual([]);
		expect(d.board).toEqual({});
	});

	test("the players and the seats can change, and the button moves the blinds", () => {
		let d = tournamentSetup();
		d = removeSeat(d, 2);
		expect(compile(d).positions).toMatchObject({ 1: "BTN", 3: "SB", 4: "BB" });
		d = addSeat(d, 2);
		expect(d.seats.map((s) => s.seat)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
		d = setButton(d, 8);
		expect(compile(d).positions).toMatchObject({ 8: "BTN", 1: "SB", 2: "BB" });
		// Fewer seats at the table: the hero's seat is gone, so nobody is the hero.
		d = setTableSize(d, 4);
		expect(d.heroSeat).toBeNull();
		expect(d.buttonSeat).toBe(1);
		expect(compile(d).problems).toEqual([]);
		// Two players always stay.
		d = setTableSize(d, 2);
		expect(removeSeat(d, 1)).toBe(d);
	});
});

describe("bet sizes", () => {
	test("a size in percent of the pot is what the engine's stats measure", () => {
		// A bet into a pot, and a raise over a bet.
		let d = tournamentHand();
		d = removeFrom(
			d,
			d.actions.findIndex((a) => a.street === "flop" && a.type === "bet"),
		);
		for (const percent of [33, 50, 75, 100]) {
			const bet = compile(d);
			if (bet.next.kind !== "act") throw new Error("not to act");
			const amount = potSized(bet.next.state, percent);
			expect(percentOfPot(bet.next.state, amount)).toBeCloseTo(percent, 0);
			const after = compile(act(d, "bet", amount));
			const faced = stats(
				after.timeline?.states ?? [],
				(after.timeline?.states.length ?? 0) - 1,
				after.record as HandRecord,
			).facing;
			expect(faced?.betPct).toBeCloseTo(percent, 0);
		}
		const raised = act(d, "bet", 2000);
		const c = compile(raised);
		if (c.next.kind !== "act") throw new Error("not to act");
		// Pot 9,300 + 2,000, and 2,000 to call: a pot-sized raise is to 15,300.
		expect(potSized(c.next.state, 100)).toBe(15300);
		// Half the pot is within the big blind's stack: to 8,650.
		expect(potSized(c.next.state, 50)).toBe(8650);
		const after = compile(act(raised, "raise", 8650));
		const faced = stats(
			after.timeline?.states ?? [],
			(after.timeline?.states.length ?? 0) - 1,
			after.record as HandRecord,
		).facing;
		expect(faced?.betPct).toBeCloseTo(50, 5);
	});
});

describe("a saved hand opened in the editor", () => {
	test.each(imported)("$name compiles to the same hand", ({ record }) => {
		const c = compile(draftFromRecord(record));
		expect(c.problems).toEqual([]);
		const again = c.record as HandRecord;
		expect(validate(again)).toEqual([]);
		// The hand as played: everything an exporter writes.
		expect(contentKey(again)).toBe(contentKey(record));
		expect(fingerprint(again)).toBe(record.source?.fingerprint);
		expect(again.source).toEqual(record.source);
		expect(again.tournament).toEqual(record.tournament);
		expect(again.secondBoard).toEqual(record.secondBoard);
		expect(again.notes).toEqual(record.notes);
		// Its original text stays while the hand is the one imported.
		expect(recordToSave(again)).toBe(again);
		// And it replays to the same end.
		expect(replay(again).at(-1)).toEqual(replay(record).at(-1));
	});

	test("there are imported hands of every kind to check", () => {
		expect(imported.length).toBeGreaterThan(25);
		expect(imported.some(({ record }) => record.secondBoard)).toBe(true);
		expect(imported.some(({ record }) => record.straddle)).toBe(true);
		expect(imported.some(({ record }) => !record.tournament)).toBe(true);
	});

	const mtt = imported.find(({ name }) => name.startsWith("pokerstars_mtt"));
	if (!mtt) throw new Error("The tournament sample is missing");

	test("a note leaves the hand's fingerprint and its original text alone", () => {
		const d = setNote(draftFromRecord(mtt.record), 0, "Standard open.");
		const saved = recordToSave(compile(d).record as HandRecord);
		expect(fingerprint(saved)).toBe(mtt.record.source?.fingerprint);
		expect(saved.source?.rawText).toBe(mtt.record.source?.rawText);
		expect(Object.values(saved.notes ?? {})).toEqual(["Standard open."]);
	});

	test("a changed hand no longer carries the text of the hand it was", () => {
		const draft = draftFromRecord(mtt.record);
		const seat = draft.seats[0].seat;
		const c = compile(setSeat(draft, seat, { name: "Somebody else" }));
		expect(c.problems).toEqual([]);
		const saved = recordToSave(c.record as HandRecord);
		expect(fingerprint(saved)).not.toBe(mtt.record.source?.fingerprint);
		expect(saved.source).toEqual({
			site: mtt.record.source?.site,
			originalHandId: mtt.record.source?.originalHandId,
			playedAt: mtt.record.source?.playedAt,
			headerTime: mtt.record.source?.headerTime,
			fingerprint: mtt.record.source?.fingerprint,
		});
		expect(JSON.stringify(saved)).not.toContain(mtt.record.seats[0].name);
	});

	test("posts the editor would not make are kept until the setup posts them again", () => {
		const odd = imported.find(({ record }) =>
			record.actions.some((a) => a.type === "post" && a.kind === "dead"),
		);
		if (!odd) throw new Error("No hand with a dead blind");
		const draft = draftFromRecord(odd.record);
		expect(draft.kept.posts?.some((p) => p.kind === "dead")).toBe(true);
		// A name is not part of the posts.
		const renamed = setSeat(draft, draft.seats[0].seat, { name: "Renamed" });
		expect(renamed.kept.posts).toBe(draft.kept.posts);
		// The blinds are.
		expect(setField(draft, "sb", draft.sb).kept.posts).toBeNull();
	});

	test("a name is kept as the record has it, spaces and all", () => {
		const spaced: HandRecord = {
			...mtt.record,
			seats: mtt.record.seats.map((s, i) =>
				i === 0 ? { ...s, name: ` ${s.name} ` } : s,
			),
			source: undefined,
		};
		const c = compile(draftFromRecord(spaced));
		expect(c.problems).toEqual([]);
		expect(c.record?.seats[0].name).toBe(spaced.seats[0].name);
		expect(fingerprint(c.record as HandRecord)).toBe(fingerprint(spaced));
	});

	test("a note on a forced post stays while the posts do", () => {
		const noted: HandRecord = { ...mtt.record, notes: { 0: "On a post." } };
		const draft = draftFromRecord(noted);
		expect(compile(draft).record?.notes).toEqual({ 0: "On a post." });
		const reposted = setField(draft, "sb", draft.sb);
		expect(compile(reposted).record?.notes).toBeUndefined();
	});

	test("a shown hand's cards are on its seat, and showing needs them", () => {
		const shown = imported.find(({ record }) =>
			record.showdown?.some((e) => e.type === "show"),
		);
		if (!shown) throw new Error("No hand with a showdown");
		const draft = draftFromRecord(shown.record);
		const entry = draft.showdown.find((e) => e.type === "show");
		const seat = draft.seats.find((s) => s.seat === entry?.seat);
		expect(seat?.cards).toEqual(entry?.cards);
		const cleared = setCards(draft, seat?.seat ?? 0, null);
		expect(cleared.showdown.some((e) => e.seat === seat?.seat)).toBe(false);
	});

	test("the cards of a hand are found wherever they are", async () => {
		const { cardsInUse } = await import("./model");
		const d = tournamentHand();
		const used: Card[] = cardsInUse(d);
		expect(used.sort()).toEqual(
			["Ah", "Ad", "Qs", "Qh", "Kc", "Kd", "Ks", "7d", "2c", "9h", "3s"].sort(),
		);
	});
});
