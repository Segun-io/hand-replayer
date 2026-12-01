import { readdirSync, readFileSync } from "node:fs";
import {
	CASH_CURRENCIES,
	type Card,
	contentKey,
	fingerprint,
	type HandRecord,
	legalActions,
	migrate,
	parseGGPoker,
	parsePokerStars,
	replay,
	stats,
	validate,
} from "@hand-replayer/engine";
import { graphemes } from "@hand-replayer/table";
import { describe, expect, test } from "vitest";
import {
	addAction,
	addPlayer,
	amountText,
	bbText,
	type Compiled,
	commaProblem,
	compile,
	type Draft,
	draftFromRecord,
	fitInsert,
	fitNote,
	historyFits,
	largest,
	NOTE_LENGTH,
	NOTE_UNITS,
	newDraft,
	noteFits,
	noteLength,
	noteSize,
	type PlayAction,
	parseAmount,
	parseBb,
	percentOfPot,
	potSized,
	potTotal,
	readBb,
	readPercent,
	recordNames,
	recordToSave,
	removeFrom,
	removePlayer,
	repost,
	restorePosts,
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
	stackRounded,
	stackText,
	stackWaits,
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

/** The record of one imported hand, by the name of its file. */
function hand(file: string): HandRecord {
	const found = imported.find(({ name }) => name.startsWith(file));
	if (!found) throw new Error(`No imported hand from ${file}`);
	return found.record;
}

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
	for (const s of d.seats)
		d = setSeat(d, s.seat, { stack: "10000", name: `Player ${s.seat}` });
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

describe("players with no name (issue #152)", () => {
	const names = (d: Draft) => compile(d).record?.seats.map((s) => s.name);

	test("a new hand's players have no name, which the record fills in: the hero Hero, the others in seat order", () => {
		const d = newDraft();
		expect(d.seats.map((s) => s.name)).toEqual(Array(8).fill(""));
		expect(names(d)).toEqual([
			"Hero",
			...[1, 2, 3, 4, 5, 6, 7].map((n) => `Villain ${n}`),
		]);
		expect(recordNames(d)).toEqual(
			Object.fromEntries(
				compile(d).record?.seats.map((s) => [s.seat, s.name]) ?? [],
			),
		);
	});

	test("a villain's typed name is kept, and the nameless ones are numbered around it", () => {
		let d = setSeat(newDraft(), 3, { name: "Alice" });
		d = setSeat(d, 5, { name: "Villain 2" });
		expect(names(d)).toEqual([
			"Hero",
			"Villain 1",
			"Alice",
			"Villain 3",
			"Villain 2",
			"Villain 4",
			"Villain 5",
			"Villain 6",
		]);
		expect(compile(d).problems).toEqual([]);
	});

	test("a nameless hero is Hero, unless a player typed that name", () => {
		const nameless = newDraft();
		expect(names(nameless)?.[0]).toBe("Hero");
		const taken = setSeat(nameless, 4, { name: "Hero" });
		expect(names(taken)?.slice(0, 4)).toEqual([
			"Villain 1",
			"Villain 2",
			"Villain 3",
			"Hero",
		]);
		expect(compile(taken).problems).toEqual([]);
		// With no hero, every player with no name is a villain.
		expect(names({ ...nameless, heroSeat: null })?.[0]).toBe("Villain 1");
	});

	test("the hero chosen in a new hand is Hero, and the old hero a villain (review R1)", () => {
		// Villain 3 (UTG) is made the hero: the record calls them Hero, and the
		// old hero is a villain.
		const start = newDraft();
		const d = setHero(start, 4);
		expect(compile(d).problems).toEqual([]);
		expect(compile(d).record?.heroSeat).toBe(4);
		expect(names(d)).toEqual([
			"Villain 1",
			"Villain 2",
			"Villain 3",
			"Hero",
			"Villain 4",
			"Villain 5",
			"Villain 6",
			"Villain 7",
		]);
		// Chosen back, the hand is the new hand again.
		expect(setHero(d, 1)).toEqual(start);
		// A new hero with a name keeps it; with no hero, nobody is Hero.
		const alice = setHero(setSeat(newDraft(), 4, { name: "Alice" }), 4);
		expect(names(alice)?.slice(0, 4)).toEqual([
			"Villain 1",
			"Villain 2",
			"Villain 3",
			"Alice",
		]);
		expect(names(setHero(newDraft(), null))?.[0]).toBe("Villain 1");
		// A name typed for the hero stays with its player.
		const ben = setHero(setSeat(newDraft(), 1, { name: "Ben" }), 4);
		expect(names(ben)?.slice(0, 4)).toEqual([
			"Ben",
			"Villain 1",
			"Villain 2",
			"Hero",
		]);
	});

	test("choosing a hero changes no name, so a player who typed Hero keeps it (review R3)", () => {
		// Ben is the hero; the UTG typed "Hero" as a villain.
		const typed = setSeat(setSeat(newDraft(), 1, { name: "Ben" }), 4, {
			name: "Hero",
		});
		const expected = [
			"Ben",
			"Villain 1",
			"Villain 2",
			"Hero",
			"Villain 3",
			"Villain 4",
			"Villain 5",
			"Villain 6",
		];
		expect(names(typed)).toEqual(expected);
		// Made the hero and then not, by "No hero" or by choosing Ben again.
		for (const back of [null, 1]) {
			const d = setHero(setHero(typed, 4), back);
			expect(d.seats).toEqual(typed.seats);
			expect(compile(d).problems).toEqual([]);
			expect(names(d)).toEqual(expected);
		}
	});

	test("a loaded hand's names stay when another hero is chosen", () => {
		const loadedHand = draftFromRecord(
			compile(newDraft()).record as HandRecord,
		);
		const d = setHero(loadedHand, 4);
		expect(d.seats).toEqual(loadedHand.seats);
		expect(names(d)?.slice(0, 4)).toEqual([
			"Hero",
			"Villain 1",
			"Villain 2",
			"Villain 3",
		]);
	});

	test("a hand of nameless villains plays to the end, and the record's names are all different", () => {
		let d = newDraft();
		for (const _ of [4, 5, 6, 7, 8, 1, 2]) d = act(d, "fold");
		const c = compile(d);
		expect(c.problems).toEqual([]);
		expect(c.next.kind).toBe("over");
		expect(validate(c.record as HandRecord)).toEqual([]);
		const all = c.record?.seats.map((s) => s.name) ?? [];
		expect(new Set(all).size).toBe(8);
		expect(all.every((name) => name.trim())).toBe(true);
	});

	test("two players with the same typed name are still refused", () => {
		const d = setSeat(setSeat(newDraft(), 2, { name: "Bob" }), 6, {
			name: "Bob",
		});
		const c = compile(d);
		expect(c.record).toBeNull();
		expect(c.problems).toEqual([
			{
				at: { tab: "setup", id: "seat-6-name" },
				message: "Two players can't have the same name.",
			},
		]);
	});
});

describe("a new hand", () => {
	test("is valid as it stands, and the first player can act", () => {
		const c = compile(newDraft());
		expect(c.problems).toEqual([]);
		expect(c.record && validate(c.record)).toEqual([]);
		// Eight players, the hero first and on the button (issue #152).
		expect(c.record?.tableSize).toBe(8);
		expect(c.record?.seats.map((s) => s.stack)).toEqual(Array(8).fill(10000));
		expect(c.record?.heroSeat).toBe(1);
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
		// The tournament id the new hand was made with (issue #168).
		expect(c.record?.tournament).toEqual({
			id: cash.tournament.id,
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
		// Shown in dollars they read 200, and are the same stacks.
		const chips = setStackUnit(d, "chips");
		expect(stackText(chips, chips.seats[0])).toBe("200");
		expect(compile(chips).record).toEqual(compile(d).record);
		const back = setStackUnit(chips, "bb");
		expect(stackText(back, back.seats[0])).toBe("100");
		// A stack typed in dollars is that many dollars at any big blind.
		const typed = setSeat(chips, 1, { stack: "150" });
		const stacks = (draft: Draft) =>
			compile(draft)
				.record?.seats.slice(0, 2)
				.map((seat) => seat.stack);
		expect(stacks(typed)).toEqual([15000, 20000]);
		expect(stacks(setField(typed, "bb", "5"))).toEqual([15000, 50000]);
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
		// A name may be empty (issue #152); two players with the same one can't.
		expect(places(compile(setSeat(newDraft(), 3, { name: " " })))).toEqual([]);
		const twice = compile(
			setSeat(setSeat(newDraft(), 1, { name: "Ben" }), 3, { name: "Ben" }),
		);
		expect(twice.problems).toEqual([
			{
				at: { tab: "setup", id: "seat-3-name" },
				message: "Two players can't have the same name.",
			},
		]);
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
		for (const _ of [4, 5, 6, 7, 8, 1, 2]) d = act(d, "fold");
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

	test("the players and the seats can change, and the hero keeps their position", () => {
		// Eight players in seats 1 to 8, the button in seat 1, the hero in seat 6.
		let d = tournamentSetup();
		expect(compile(d).positions).toMatchObject({ 1: "BTN", 6: "LJ" });
		// A hand seated in order closes the gap: the players after the one who
		// left move down a seat, and the hero is still the lojack.
		d = removePlayer(d, 2);
		expect(d.seats.map((s) => s.seat)).toEqual([1, 2, 3, 4, 5, 6, 7]);
		expect(d.seats.map((s) => s.name)).toEqual(
			[1, 3, 4, 5, 6, 7, 8].map((n) => `Player ${n}`),
		);
		expect(d.heroSeat).toBe(5);
		expect(compile(d).positions).toMatchObject({ 1: "BTN", 2: "SB", 5: "LJ" });
		// A new player takes the next seat, and is a new player.
		d = addPlayer(d);
		expect(d.seats.map((s) => s.seat)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
		expect(d.seats[7].name).toBe("");
		expect(compile(d).record?.seats[7].name).toBe("Villain 1");
		expect(compile(d).positions[5]).toBe("LJ");
		// With no hero the form asks for the button, by player.
		d = setButton(setHero(d, null), 8);
		expect(compile(d).positions).toMatchObject({ 8: "BTN", 1: "SB", 2: "BB" });
		d = setHero(d, 5);
		// Fewer seats at the table: the players in the highest seats leave,
		// never the hero, who then moves down to a seat the table has.
		d = setTableSize(d, 4);
		expect(d.seats.map((s) => s.name)).toEqual(
			[1, 3, 4, 6].map((n) => `Player ${n}`),
		);
		expect(d.seats.map((s) => s.seat)).toEqual([1, 2, 3, 4]);
		expect(d.heroSeat).toBe(4);
		expect(d.seats[3].cards).toEqual(["Ah", "Ad"]);
		expect(compile(d).problems).toEqual([]);
		// Two players always stay.
		d = setTableSize(d, 2);
		expect(d.seats).toHaveLength(2);
		expect(removePlayer(d, 1)).toBe(d);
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

	test.each(imported)(
		"$name: its version 1 form compiles to the same hand",
		({ record }) => {
			// Version 1 had no table name, header time or rake parts of its own:
			// `migrate` reads them back from the original text.
			const { tableName: _t, deductions: _d, ...rest } = record;
			const { headerTime: _h, ...source } = record.source ?? {};
			const migrated = migrate({
				...rest,
				version: 1,
				schemaVersion: 1,
				...(record.source ? { source } : {}),
			});
			const c = compile(draftFromRecord(migrated));
			expect(c.problems).toEqual([]);
			expect(c.record).toEqual({
				...migrated,
				seats: [...migrated.seats].sort((a, b) => a.seat - b.seat),
			});
			expect(recordToSave(c.record as HandRecord)).toBe(c.record);
		},
	);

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

	test("posts the editor would not make are kept while the setup they were made for stands", () => {
		const odd = imported.find(({ record }) =>
			record.actions.some((a) => a.type === "post" && a.kind === "dead"),
		);
		if (!odd) throw new Error("No hand with a dead blind");
		const draft = draftFromRecord(odd.record);
		const posts = (d: Draft) =>
			compile(d).shown?.actions.filter((a) => a.type === "post");
		expect(posts(draft)?.some((p) => p.kind === "dead")).toBe(true);
		expect(compile(draft).posts).toEqual({ kind: "kept" });
		// A name is not part of the posts, and nor is a blind typed as it was.
		const renamed = setSeat(draft, draft.seats[0].seat, { name: "Renamed" });
		expect(posts(renamed)).toEqual(posts(draft));
		expect(posts(setField(draft, "sb", draft.sb))).toEqual(posts(draft));
		// Another blind is.
		const other = setField(draft, "sb", `${draft.sb}0`);
		expect(compile(other).posts).toEqual({
			kind: "replaced",
			by: ["the small blind"],
		});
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

	test("a note on a forced post is in the hand while its posts are", () => {
		const straddled = hand("straddle_button");
		const noted: HandRecord = { ...straddled, notes: { 0: "On a post." } };
		const draft = draftFromRecord(noted);
		expect(compile(draft).record?.notes).toEqual({ 0: "On a post." });
		expect(compile(setField(draft, "sb", draft.sb)).record?.notes).toEqual({
			0: "On a post.",
		});
		// Other posts take its place, and it comes back with its own.
		const other = setButton(draft, draft.seats[0].seat);
		expect(compile(other).posts.kind).toBe("replaced");
		expect(compile(other).shown?.notes).toBeUndefined();
		expect(compile(restorePosts(other)).record).toEqual(compile(draft).record);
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

	test("a showdown that lists a hand's cards in another order than the deal compiles to the identical record (issue #95, N20)", () => {
		// The repo's GGPoker tournament sample (invented players), with the
		// hero's shown cards written in the other order, as some GGPoker
		// tournament hands have them.
		const text = read("docs/research/samples/ggpoker_mtt_synthetic.txt");
		expect(text).toContain("Hero showed [Ah Kd]");
		const [record] = parseGGPoker(
			text.replace("Hero showed [Ah Kd]", "Hero showed [Kd Ah]"),
		).hands;
		const hero = record.seats.find((s) => s.name === "Hero");
		expect(hero?.cards).toEqual(["Ah", "Kd"]);
		expect(record.showdown?.find((e) => e.seat === hero?.seat)?.cards).toEqual([
			"Kd",
			"Ah",
		]);
		const c = compile(draftFromRecord(record));
		expect(c.problems).toEqual([]);
		expect(c.record).toEqual({
			...record,
			seats: [...record.seats].sort((a, b) => a.seat - b.seat),
		});
		expect(fingerprint(c.record as HandRecord)).toBe(
			record.source?.fingerprint,
		);
		expect(recordToSave(c.record as HandRecord)).toBe(c.record);
		// New cards for the seat are what the showdown then shows.
		const changed = compile(
			setCards(draftFromRecord(record), hero?.seat ?? 0, ["2h", "3h"]),
		);
		expect(
			changed.record?.showdown?.find((e) => e.seat === hero?.seat)?.cards,
		).toEqual(["2h", "3h"]);
	});

	test.each(imported)(
		"$name: its posts are the usual ones or not whatever the order of their keys (issue #95, N22)",
		({ record }) => {
			// The backend gives a stored record back with its keys sorted.
			const sorted = (value: unknown): unknown =>
				Array.isArray(value)
					? value.map(sorted)
					: typeof value === "object" && value !== null
						? Object.fromEntries(
								Object.entries(value)
									.sort(([a], [b]) => (a < b ? -1 : 1))
									.map(([k, v]) => [k, sorted(v)]),
							)
						: value;
			const stored = sorted(record) as HandRecord;
			expect(JSON.stringify(stored.actions[0])).not.toBe(
				JSON.stringify(record.actions[0]),
			);
			expect(compile(draftFromRecord(stored)).posts).toEqual(
				compile(draftFromRecord(record)).posts,
			);
			// And it is the same hand: no stored fingerprint moves.
			const again = compile(draftFromRecord(stored)).record as HandRecord;
			expect(fingerprint(again)).toBe(record.source?.fingerprint);
			expect(recordToSave(again).source?.rawText).toBe(record.source?.rawText);
		},
	);

	test("most imported hands have the usual posts, so the check above has both kinds", () => {
		const kinds = imported.map(
			({ record }) => compile(draftFromRecord(record)).posts.kind,
		);
		expect(kinds.filter((k) => k === "usual").length).toBeGreaterThan(20);
		expect(kinds).toContain("kept");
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

describe("a hand's session (#167)", () => {
	// The editor shows no session and makes none; it keeps one that something
	// else wrote, through every edit and "Save as a new hand".
	const session = { id: "a1B2c3D4e5F6g7H8", name: "Cash, Mon 30 Nov" };
	const built = (): HandRecord => {
		const c = compile(tournamentHand());
		expect(c.problems).toEqual([]);
		return { ...(c.record as HandRecord), session };
	};
	const mtt = imported.find(({ name }) => name.startsWith("pokerstars_mtt"));
	if (!mtt) throw new Error("The tournament sample is missing");
	const fromRecords: [string, HandRecord][] = [
		["a hand built here", built()],
		["an imported hand", { ...mtt.record, session }],
	];

	test.each(fromRecords)("%s keeps it when compiled unchanged", (_, record) => {
		const c = compile(draftFromRecord(record));
		expect(c.problems).toEqual([]);
		expect(c.record?.session).toEqual(session);
		expect(c.record).toEqual({
			...record,
			seats: [...record.seats].sort((a, b) => a.seat - b.seat),
		});
		// Still the hand that was imported: its original text stays.
		expect(recordToSave(c.record as HandRecord)).toBe(c.record);
	});

	test.each(fromRecords)(
		"%s keeps it after an action is edited, and saved as a new hand",
		(_, record) => {
			const draft = draftFromRecord(record);
			// The last action taken back, and another the engine lists played
			// in its place.
			const last = draft.actions.length - 1;
			const cut = removeFrom(draft, last);
			const { next } = compile(cut);
			if (next.kind !== "act") throw new Error("Nobody is to act");
			const other = next.legal.find((l) => l.type !== draft.actions[last].type);
			if (!other) throw new Error("No other action to play");
			const edited = act(cut, other.type);
			const c = compile(edited);
			expect(c.record).toBeDefined();
			expect(contentKey(c.record as HandRecord)).not.toBe(contentKey(record));
			expect(c.record?.session).toEqual(session);
			// "Save as a new hand" and a save over the hand both send this.
			expect(recordToSave(c.record as HandRecord).session).toEqual(session);
			// An amount changed.
			const bet = draft.actions.map((a) => a.type).lastIndexOf("bet");
			if (bet !== -1) {
				const amount = (draft.actions[bet] as { amount: number }).amount;
				const more = compile(setAmount(draft, bet, amount + 1));
				expect(more.record?.session).toEqual(session);
			}
		},
	);

	test("a new hand has none", () => {
		const c = compile(tournamentHand());
		expect(c.record).toBeDefined();
		expect(c.record).not.toHaveProperty("session");
		const again = compile(draftFromRecord(c.record as HandRecord));
		expect(again.record).not.toHaveProperty("session");
	});
});

describe("the unit a stack is shown in never changes the stack (review R1)", () => {
	/**
	 * The review's hand: a tournament at 300/600 with stacks 12,345, 20,000 and
	 * 20,000. Seat 1 raises all in to 12,345, seat 2 calls and seat 3 folds.
	 */
	function allIn(): Draft {
		let d = setGame(newDraft(), "tournament");
		d = setTableSize(d, 3);
		d = setStackUnit(d, "chips");
		d = setField(d, "sb", "300");
		d = setField(d, "bb", "600");
		d = setSeat(d, 1, { stack: "12345" });
		d = setSeat(d, 2, { stack: "20000" });
		d = setSeat(d, 3, { stack: "20000" });
		d = act(d, "raise", 12345);
		d = act(d, "call");
		return act(d, "fold");
	}
	const stacks = (d: Draft) => compile(d).record?.seats.map((s) => s.stack);

	test("switching to big blinds and back leaves every stack as it was", () => {
		const d = allIn();
		const before = compile(d);
		expect(before.problems).toEqual([]);
		expect(stacks(d)).toEqual([12345, 20000, 20000]);
		expect(before.next).toEqual({ kind: "deal", street: "flop" });

		const inBb = setStackUnit(d, "bb");
		expect(stacks(inBb)).toEqual([12345, 20000, 20000]);
		expect(compile(inBb).record).toEqual(before.record);
		// The all-in player is still all in: nothing is left behind.
		const state = replay(compile(inBb).record as HandRecord).at(-1);
		expect(state?.players.find((p) => p.seat === 1)?.stack).toBe(0);

		const back = setStackUnit(inBb, "chips");
		expect(stacks(back)).toEqual([12345, 20000, 20000]);
		expect(compile(back).record).toEqual(before.record);
	});

	test("a stack shown in big blinds stands for its chips, also when typed again", () => {
		const d = setStackUnit(allIn(), "bb");
		const [short, deep] = d.seats;
		// The fields show rounded numbers, and the form is told the exact stack.
		expect(stackText(d, short)).toBe("20.58");
		expect(stackRounded(d, short)).toBe(12345);
		expect(stackText(d, deep)).toBe("33.33");
		expect(stackRounded(d, deep)).toBe(20000);
		// Typing the same number again, key by key, changes nothing.
		let typed = d;
		for (const text of ["2", "20", "20.", "20.5", "20.58"])
			typed = setSeat(typed, 1, { stack: text });
		expect(stacks(typed)).toEqual([12345, 20000, 20000]);
		expect(compile(typed).record).toEqual(compile(d).record);
		// Another number is another stack: 20.5 big blinds are 12,300.
		const other = setSeat(d, 1, { stack: "20.5" });
		expect(compile(other).shown?.seats[0].stack).toBe(12300);
		expect(stackRounded(other, other.seats[0])).toBeNull();
	});

	test("no stack field shows a number in the wrong unit while the big blind isn't one", () => {
		// The review's hand: 25 and 33.333 typed in big blinds, 12345 in chips.
		let d = setStackUnit(allIn(), "bb");
		d = setSeat(d, 2, { stack: "25" });
		d = setSeat(d, 3, { stack: "33.333" });
		d = setStackUnit(d, "chips");
		d = setSeat(d, 1, { stack: "12345" });
		const held = d.seats.map(({ stack, stackIn }) => ({ stack, stackIn }));
		const shown = (draft: Draft) =>
			draft.seats.map((seat) => stackText(draft, seat));
		expect(shown(d)).toEqual(["12345", "15000", "20000"]);
		for (const bb of ["", " ", "abc", "0"]) {
			const chips = setField(d, "bb", bb);
			// Under chips, the stacks held in big blinds can't be shown in chips.
			expect(shown(chips)).toEqual(["12345", "", ""]);
			expect(chips.seats.map((s) => stackWaits(chips, s))).toEqual([
				false,
				true,
				true,
			]);
			// Under big blinds, the one held in chips can't be shown in them.
			const inBb = setStackUnit(chips, "bb");
			expect(shown(inBb)).toEqual(["", "25", "33.333"]);
			// Nothing held changes.
			for (const draft of [chips, inBb])
				expect(
					draft.seats.map(({ stack, stackIn }) => ({ stack, stackIn })),
				).toEqual(held);
		}
		// A big blind on its way to 600 is a big blind: 6 makes 12,345 2057.5.
		const typing = setStackUnit(setField(d, "bb", "6"), "bb");
		expect(shown(typing)).toEqual(["2057.5", "25", "33.333"]);
		// Back at 600, the fields are what they were.
		expect(shown(setField(setField(d, "bb", ""), "bb", "600"))).toEqual(
			shown(d),
		);
		// A field that waits takes nothing typed: the stack stays held.
		const cleared = setField(d, "bb", "");
		expect(setSeat(cleared, 2, { stack: "9000" }).seats).toEqual(cleared.seats);
		// Its name still changes.
		expect(setSeat(cleared, 2, { name: "Vi" }).seats[1]).toMatchObject({
			name: "Vi",
			stack: "25",
			stackIn: "bb",
		});
		// A seat with no stack held waits for nothing, and takes one typed.
		const empty = setSeat(d, 2, { stack: "" });
		const emptyCleared = setStackUnit(
			setField(setStackUnit(empty, "bb"), "bb", ""),
			"chips",
		);
		expect(stackWaits(emptyCleared, emptyCleared.seats[1])).toBe(false);
	});

	test("a key typed into a stack field that waits for the big blind loses no stack (review N3)", () => {
		const held = (draft: Draft) =>
			draft.seats.map(({ stack, stackIn }) => ({ stack, stackIn }));
		// A new hand with stacks in big blinds, a loaded cash hand, and a loaded
		// tournament, each shown in the other unit.
		let typedBb = setStackUnit(allIn(), "bb");
		for (const seat of typedBb.seats)
			typedBb = setSeat(typedBb, seat.seat, { stack: "100" });
		const drafts = {
			"new hand": typedBb,
			cash: draftFromRecord(hand("side_pot_rake")),
			tournament: draftFromRecord(hand("pokerstars_mtt")),
		};
		for (const [kind, start] of Object.entries(drafts)) {
			const before = compile(start);
			for (const unit of ["chips", "bb"] as const) {
				let d = setStackUnit(start, unit);
				const bb = d.bb;
				d = setField(d, "bb", "");
				const waiting = d.seats.filter((s) => stackWaits(d, s));
				// Every stack waits under the unit it isn't held in, and none under its own.
				expect(waiting.length, `${kind} ${unit}`).toBe(
					unit === start.seats[0].stackIn ? 0 : d.seats.length,
				);
				// The review's keys: 9, then Backspace, into every field that waits.
				for (const seat of waiting) {
					d = setSeat(d, seat.seat, { stack: `${stackText(d, seat)}9` });
					d = setSeat(d, seat.seat, { stack: "" });
				}
				expect(held(d), `${kind} ${unit}`).toEqual(held(start));
				// Switching the unit while the big blind is missing changes nothing held.
				d = setStackUnit(setStackUnit(d, unit === "bb" ? "chips" : "bb"), unit);
				expect(held(d)).toEqual(held(start));
				// The big blind back: every stack is what it was, and so is the record.
				d = setStackUnit(setField(d, "bb", bb), start.stackUnit);
				expect(held(d), `${kind} ${unit}`).toEqual(held(start));
				expect(compile(d).record, `${kind} ${unit}`).toEqual(before.record);
			}
		}
	});

	test("big blinds that aren't a whole chip are rounded where they are typed, and it shows", () => {
		expect(readBb("20.58", 600)).toEqual({ amount: 12348, exact: true });
		expect(readBb("20.581", 600)).toEqual({ amount: 12349, exact: false });
		expect(readBb("0.005", 100)).toEqual({ amount: 1, exact: false });
		expect(readBb("33.33", 600)).toEqual({ amount: 19998, exact: true });
		const d = setSeat(setStackUnit(allIn(), "bb"), 3, { stack: "20.581" });
		expect(stackRounded(d, d.seats[2])).toBe(12349);
		expect(compile(d).shown?.seats[2].stack).toBe(12349);
		// In chips the field says the same 12,349, and the stack stays it.
		const chips = setStackUnit(d, "chips");
		expect(stackText(chips, chips.seats[2])).toBe("12349");
		expect(stackRounded(chips, chips.seats[2])).toBeNull();
		expect(compile(chips).shown?.seats[2].stack).toBe(12349);
		expect(stackText(setStackUnit(chips, "bb"), d.seats[2])).toBe("20.581");
	});

	test("a currency and chips write the same amounts, whichever way the game is switched", () => {
		let d = newDraft();
		d = setField(d, "rake", "0.25");
		d = setSeat(setStackUnit(d, "chips"), 2, { stack: "87.50" });
		d = act(d, "raise", 300);
		const before = compile(d).record as HandRecord;
		const amounts = (r: HandRecord | null) =>
			r && [r.sb, r.bb, r.rake, ...r.seats.map((seat) => seat.stack)];
		expect(amounts(before)).toEqual([
			50,
			100,
			25,
			10000,
			8750,
			...Array(6).fill(10000),
		]);
		const chips = setField(d, "currency", "chips");
		expect([chips.sb, chips.bb, chips.rake]).toEqual(["50", "100", "25"]);
		expect(compile(chips).problems).toEqual([]);
		expect(amounts(compile(chips).record)).toEqual(amounts(before));
		expect(compile(chips).record?.actions).toEqual(before.actions);
		const euros = setField(chips, "currency", "EUR");
		expect([euros.sb, euros.bb, euros.rake]).toEqual(["0.50", "1", "0.25"]);
		expect(compile(euros).record).toEqual({ ...before, currency: "EUR" });
		const tournament = setGame(d, "tournament");
		expect(compile(tournament).record?.seats[1].stack).toBe(8750);
		expect(compile(setGame(tournament, "cash")).record).toEqual(before);
	});

	test("a change between any two currencies offered keeps every amount and every typed text (#106)", () => {
		let d = newDraft();
		d = setField(d, "rake", "0.25");
		d = setSeat(setStackUnit(d, "chips"), 2, { stack: "12345.67" });
		d = act(d, "raise", 300);
		const before = compile(d).record as HandRecord;
		for (const { code } of CASH_CURRENCIES) {
			const other = setField(d, "currency", code);
			// The same text in every field, so nothing is rounded on the way.
			expect([other.sb, other.bb, other.rake]).toEqual([d.sb, d.bb, d.rake]);
			expect(other.seats).toEqual(d.seats);
			expect(compile(other).problems).toEqual([]);
			expect(compile(other).record).toEqual({ ...before, currency: code });
		}
	});

	test("a percent of the pot is rounded to a whole chip where it is typed", () => {
		// Under the gun at $0.50/$1.00: $1.50 in the pot and $1.00 to call.
		const c = compile(newDraft());
		if (c.next.kind !== "act") throw new Error("nobody to act");
		const { state } = c.next;
		expect(readPercent("100", state)).toEqual({ amount: 350, exact: true });
		expect(readPercent("33", state)).toEqual({ amount: 183, exact: false });
		expect(readPercent("33.3", state)).toEqual({ amount: 183, exact: false });
		expect(readPercent("x", state)).toBeNull();
		for (const percent of [0, 1, 33, 50, 66, 75, 100, 150, 250])
			expect(readPercent(String(percent), state)?.amount).toBe(
				potSized(state, percent),
			);
	});

	test("a saved hand opened and switched to big blinds is the same hand", () => {
		for (const { name, record } of imported) {
			const d = draftFromRecord(record);
			const toggled = setStackUnit(setStackUnit(d, "bb"), "chips");
			expect(compile(setStackUnit(d, "bb")).record, name).toEqual(
				compile(d).record,
			);
			expect(compile(toggled).record, name).toEqual(compile(d).record);
		}
	});
});

describe("an edit changes only what was changed (review R2)", () => {
	const unusual = [
		"straddle_button",
		"straddle_cutoff",
		"straddle_big_blind",
		"restraddle",
		"dead_blind_sitting_out",
	];

	test.each(unusual)(
		"%s: retyping a stack unchanged leaves the hand as it was",
		(file) => {
			const record = hand(file);
			const d = draftFromRecord(record);
			const before = compile(d);
			expect(before.problems).toEqual([]);
			for (const seat of d.seats) {
				// As the field does it: every keystroke of the same number.
				let typed = d;
				for (let n = 1; n <= seat.stack.length; n++)
					typed = setSeat(typed, seat.seat, { stack: seat.stack.slice(0, n) });
				const after = compile(typed);
				expect(after.problems, `seat ${seat.seat}`).toEqual([]);
				expect(after.record).toEqual(before.record);
				expect(recordToSave(after.record as HandRecord)).toEqual(record);
			}
		},
	);

	test.each(unusual)(
		"%s: a changed stack leaves the posts as they were",
		(file) => {
			const record = hand(file);
			const d = draftFromRecord(record);
			const posts = record.actions.filter((a) => a.type === "post");
			// A player who folded before putting anything in beyond a post: more
			// chips behind change nothing that was played.
			const folder = record.actions.find(
				(a) =>
					a.type === "fold" &&
					!record.actions.some((o) => o.seat === a.seat && o.type !== "fold"),
			);
			if (!folder) throw new Error("Nobody only folds");
			const seat = d.seats.find((s) => s.seat === folder.seat);
			const more = String(Number(seat?.stack.replace(".", "")) + 1000);
			const c = compile(setSeat(d, folder.seat, { stack: more }));
			expect(c.problems).toEqual([]);
			expect(c.record?.actions.filter((a) => a.type === "post")).toEqual(posts);
			expect(c.record?.actions).toEqual(record.actions);
		},
	);

	test.each(imported)(
		"$name: typing every setup value again changes nothing",
		({ record }) => {
			const d = draftFromRecord(record);
			const before = compile(d).record;
			/** Types `text` into a field key by key, as the form does. */
			const keys = (
				text: string,
				type: (draft: Draft, text: string) => Draft,
			) => {
				let typed = d;
				for (let n = 0; n <= text.length; n++)
					typed = type(typed, text.slice(0, n));
				return typed;
			};
			const again: Draft[] = [
				keys(d.sb, (x, t) => setField(x, "sb", t)),
				keys(d.bb, (x, t) => setField(x, "bb", t)),
				keys(d.ante, (x, t) => setField(x, "ante", t)),
				keys(d.straddle, (x, t) => setField(x, "straddle", t)),
				keys(d.rake, (x, t) => setField(x, "rake", t)),
				setField(setField(d, "anteType", "each"), "anteType", d.anteType),
				setButton(setButton(d, d.seats[0].seat), d.buttonSeat),
				setStackUnit(setStackUnit(d, "bb"), "chips"),
				...d.seats.map((seat) =>
					keys(seat.stack, (x, t) => setSeat(x, seat.seat, { stack: t })),
				),
				// In big blinds, the number the field shows.
				...d.seats.map((seat) => {
					const inBb = setStackUnit(d, "bb");
					const shown = stackText(inBb, seat);
					let typed = inBb;
					for (let n = 0; n <= shown.length; n++)
						typed = setSeat(typed, seat.seat, { stack: shown.slice(0, n) });
					return typed;
				}),
			];
			for (const [i, typed] of again.entries()) {
				// The rake's parts go when the rake is typed, though it is the same.
				const expected =
					i === 4 && before?.deductions
						? (({ deductions: _parts, ...rest }) => rest)(before)
						: before;
				expect(compile(typed).record, `change ${i}`).toEqual(expected);
			}
		},
	);

	test.each(unusual)(
		"%s: a changed setup posts the usual way, says so, and can be put back exactly",
		(file) => {
			const record = hand(file);
			const d = draftFromRecord(record);
			const before = compile(d);
			expect(before.posts).toEqual({ kind: "kept" });
			const other = d.seats.find((s) => s.seat !== d.buttonSeat)?.seat ?? 0;
			const changes: [by: string, change: (draft: Draft) => Draft][] = [
				["the big blind", (x) => setField(x, "bb", `${x.bb}0`)],
				["the small blind", (x) => setField(x, "sb", "")],
				[
					"the ante",
					(x) => setField(setField(x, "anteType", "each"), "ante", x.sb),
				],
				[
					"the straddle",
					(x) => setField(x, "straddle", x.straddle ? "" : "99"),
				],
				["the button", (x) => setButton(x, other)],
				// A player who comes or goes leaves a loaded hand's button on its
				// seat, also when the one who goes is the player on it.
				["the players at the table", (x) => removePlayer(x, other)],
				["the players at the table", (x) => removePlayer(x, x.buttonSeat)],
				["the players at the table", (x) => setTableSize(x, 9)],
			];
			for (const [by, change] of changes) {
				const changed = change(d);
				const c = compile(changed);
				expect(c.posts, by).toEqual({ kind: "replaced", by: [by] });
				// The hand that can be played now has the usual posts.
				if (c.base) expect(c.base.actions).toEqual(standardPosts(c.base));
				// Nothing of the record's own posts is lost.
				const back = compile(restorePosts(changed));
				expect(back.posts, by).toEqual({ kind: "kept" });
				expect(back.problems, by).toEqual([]);
				expect(back.record, by).toEqual(before.record);
				expect(recordToSave(back.record as HandRecord), by).toEqual(record);
			}
			// Several changes at once, and each typed back by hand.
			let many = setField(setButton(d, other), "bb", `${d.bb}5`);
			expect(compile(many).posts).toEqual({
				kind: "replaced",
				by: ["the big blind", "the button"],
			});
			many = setField(setButton(many, d.buttonSeat), "bb", d.bb);
			expect(compile(many).record).toEqual(before.record);
		},
	);

	test("a player taken from the table comes back as they were: cards, hero and showdown", () => {
		const record = hand("straddle_button");
		const d = draftFromRecord(record);
		const hero = d.heroSeat as number;
		expect(d.showdown.length).toBeGreaterThan(0);
		for (const seat of d.seats.map((s) => s.seat)) {
			const without = removePlayer(d, seat);
			if (seat === hero) expect(without.heroSeat).toBeNull();
			expect(
				compile(without).shown?.showdown?.some((e) => e.seat === seat),
			).not.toBe(true);
			expect(compile(restorePosts(without)).record).toEqual(compile(d).record);
		}
		// The usual posts on request, for a stack the record's posts don't fit.
		const straddler = record.actions.find(
			(a) => a.type === "post" && a.kind === "straddle",
		);
		const short = setSeat(d, straddler?.seat ?? 0, { stack: "0.03" });
		expect(compile(short).problems).toEqual([
			{
				at: { tab: "setup", id: "posts" },
				message: "The blinds and antes don't fit these stacks.",
			},
		]);
		const usual = repost(short);
		expect(compile(usual).posts).toEqual({ kind: "replaced", by: [] });
		expect(compile(usual).base?.actions).toEqual(
			standardPosts(compile(usual).base as HandRecord),
		);
		// Asked back, the record's own posts return; the stack stays as typed.
		expect(compile(restorePosts(usual)).posts).toEqual({ kind: "kept" });
		expect(restorePosts(usual).seats).toEqual(short.seats);
	});

	test("the usual posts of a loaded hand follow a changed stack, in the record's order while they are the same", () => {
		const record = hand("mtt_bb_ante");
		const d = draftFromRecord(record);
		expect(compile(d).posts).toEqual({ kind: "usual" });
		const bb = record.actions.find((a) => a.type === "post" && a.kind === "bb");
		const short = compile(setSeat(d, bb?.seat ?? 0, { stack: "1000" }));
		expect(short.base?.actions).toMatchObject([
			{ kind: "ante", amount: 800 },
			{ kind: "sb", amount: 400 },
			{ kind: "bb", amount: 200 },
		]);
		expect(short.base && validate(short.base)).toEqual([]);
	});

	/**
	 * The review's hand: posts `2sb1 3bb2 1extraBb2 4dead1`, then seat 4 raises
	 * to 6, seat 1 calls 4, and the blinds fold.
	 */
	const odd: HandRecord = {
		version: 2,
		schemaVersion: 2,
		game: "NLHE",
		tableSize: 4,
		sb: 1,
		bb: 2,
		ante: 0,
		anteType: "none",
		currency: "chips",
		seats: [1, 2, 3, 4].map((seat) => ({
			seat,
			name: `P${seat}`,
			stack: 200,
		})),
		buttonSeat: 1,
		actions: [
			{ seat: 2, street: "preflop", type: "post", kind: "sb", amount: 1 },
			{ seat: 3, street: "preflop", type: "post", kind: "bb", amount: 2 },
			{ seat: 1, street: "preflop", type: "post", kind: "extraBb", amount: 2 },
			{ seat: 4, street: "preflop", type: "post", kind: "dead", amount: 1 },
			{ seat: 4, street: "preflop", type: "raise", amount: 6 },
			{ seat: 1, street: "preflop", type: "call", amount: 4 },
			{ seat: 2, street: "preflop", type: "fold" },
			{ seat: 3, street: "preflop", type: "fold" },
		],
		board: {},
		rake: 0,
	};

	test("a dead blind and an extra blind survive a changed stack, and the call stays 4", () => {
		expect(validate(odd)).toEqual([]);
		const d = draftFromRecord(odd);
		const c = compile(setSeat(d, 3, { stack: "100" }));
		expect(c.problems).toEqual([]);
		expect(c.record?.actions).toEqual(odd.actions);
		expect(c.record?.seats.map((s) => s.stack)).toEqual([200, 200, 100, 200]);
		expect(potTotal(replay(c.record as HandRecord).at(-1)?.pots ?? [])).toBe(
			16,
		);
	});
});

describe("the smaller findings of the review", () => {
	const places = (c: Compiled) =>
		c.problems.map((p) => `${p.at.tab}:${p.at.id}`);

	test("R3: a big blind ante is posted before the blinds, as both sites write it", () => {
		const c = compile(tournamentSetup());
		expect(c.base?.actions).toMatchObject([
			{ seat: 3, kind: "ante", amount: 200 },
			{ seat: 2, kind: "sb", amount: 100 },
			{ seat: 3, kind: "bb", amount: 200 },
		]);
		// So the editor's posts are an imported hand's, order and all.
		for (const file of ["mtt_bb_ante", "ends_preflop"]) {
			const record = hand(file);
			expect(standardPosts(record)).toEqual(
				record.actions.filter((a) => a.type === "post"),
			);
			// Typing the small blind again leaves the hand and its text alone.
			const d = draftFromRecord(record);
			const again = setField(setField(d, "sb", ""), "sb", d.sb);
			const saved = recordToSave(compile(again).record as HandRecord);
			expect(saved).toEqual(record);
			expect(saved.source?.rawText).toBe(record.source?.rawText);
		}
	});

	// One test for each table size, so that none of them runs long on a busy
	// machine (issue #139); together they check the same 1,620 hands.
	test.each([
		{ size: 2, hands: 72 },
		{ size: 3, hands: 324 },
		{ size: 4, hands: 576 },
		{ size: 6, hands: 648 },
	])(
		"R3, R4: the usual posts are accepted by the engine for short stacks, and never leave the hand stuck: $size seats",
		({ size, hands }) => {
			const flop = ["2c", "3d", "4h"] as const;
			let stuck = 0;
			let checked = 0;
			for (let button = 1; button <= size; button += size > 4 ? 2 : 1)
				for (const anteType of ["none", "bb", "each"] as const)
					for (const straddle of size > 2 ? ["", "200"] : [""]) {
						// The table, built once for every short stack on it: a draft
						// is never changed in place, so each hand below is the same
						// draft as one built from scratch (issue #139).
						let table = setGame(newDraft(), "tournament");
						table = setTableSize(table, size);
						table = setStackUnit(table, "chips");
						table = setField(table, "sb", "50");
						table = setField(table, "bb", "100");
						table = setField(table, "anteType", anteType);
						table = setField(table, "ante", "100");
						table = setField(table, "straddle", straddle);
						table = setButton(table, button);
						for (const s of table.seats)
							table = setSeat(table, s.seat, { stack: "10000" });
						for (let seat = 1; seat <= size; seat++)
							for (const stack of ["30", "70", "100", "150", "250", "450"]) {
								let d = setSeat(table, seat, { stack });
								// A second short stack beside it.
								d = setSeat(d, (seat % size) + 1, { stack: "70" });
								const c = compile(d);
								const name = `${size} seats, button ${button}, ${anteType}, straddle ${straddle}, seat ${seat} has ${stack}`;
								checked++;
								if (c.problems.length) {
									// The one hand that can't be: nothing left to straddle with.
									expect(places(c), name).toEqual(["setup:straddle"]);
									expect(c.problems[0].message, name).toMatch(
										/^(Hero|Villain \d) would straddle, but the ante takes their whole stack\./,
									);
									stuck++;
									continue;
								}
								expect(validate(c.record as HandRecord), name).toEqual([]);
								// Somebody acts, or everyone is all in and the flop can come.
								if (c.next.kind === "act") continue;
								expect(c.next.kind, name).toBe("deal");
								const dealt = compile(setStreet(d, "flop", [...flop]));
								expect(dealt.problems, name).toEqual([]);
							}
					}
			expect(checked).toBe(hands);
			// Heads-up there is no straddle, so no hand that can't be.
			expect(stuck > 0).toBe(size > 2);
		},
	);

	test("R4: an ante that takes the straddler's whole stack is a problem at the straddle", () => {
		// The review's hand: stacks 30, 70, 10,000 and 10,000, the button on
		// seat 2, everyone antes 100, and a straddle of 200.
		let d = setGame(newDraft(), "tournament");
		d = setTableSize(d, 4);
		d = setStackUnit(d, "chips");
		d = setField(d, "sb", "50");
		d = setField(d, "bb", "100");
		d = setField(d, "anteType", "each");
		d = setField(d, "ante", "100");
		d = setField(d, "straddle", "200");
		d = setButton(d, 2);
		for (const [seat, stack] of [30, 70, 10000, 10000].entries())
			d = setSeat(d, seat + 1, { stack: String(stack) });
		const c = compile(d);
		expect(c.problems).toEqual([
			{
				at: { tab: "setup", id: "straddle" },
				message:
					"Hero would straddle, but the ante takes their whole stack. Leave the straddle empty, or give them more chips.",
			},
		]);
		expect(c.next.kind).toBe("setup");
		expect(c.record).toBeNull();
		// Either way out works.
		expect(compile(setField(d, "straddle", "")).next.kind).toBe("act");
		expect(compile(setSeat(d, 1, { stack: "130" })).next.kind).toBe("act");
	});

	test("R5: a comma is a thousands separator only where one can stand", () => {
		for (const money of [true, false]) {
			expect(parseAmount("1,500", money)).toBe(money ? 150000 : 1500);
			expect(parseAmount("12,345,678", money)).toBe(
				money ? 1234567800 : 12345678,
			);
			for (const bad of [
				"1,50",
				"0,50",
				"1,00",
				"1,5000",
				"15,00",
				",500",
				"1,,500",
				"0,500",
				"1.500,00",
				"1,5",
			])
				expect(parseAmount(bad, money), bad).toBeNull();
		}
		expect(parseAmount("1,234.50", true)).toBe(123450);
		expect(parseBb("1,50", 200)).toBeNull();
		expect(parseBb("1,000", 200)).toBe(200000);
		expect(commaProblem("1,50", true)).toMatch(
			/^A comma only separates thousands/,
		);
		expect(commaProblem("1,500", true)).toBeNull();
		expect(commaProblem("abc", true)).toBeNull();
		// The form says why instead of reading it as 150 or as 1.50.
		const c = compile(setField(newDraft(), "sb", "0,50"));
		expect(c.problems).toEqual([
			{
				at: { tab: "setup", id: "sb" },
				message:
					"A comma only separates thousands, as in 1,500. Write decimals after a point, as in 1.50.",
			},
		]);
		const stack = compile(setSeat(newDraft(), 2, { stack: "99,5" }));
		expect(stack.problems[0]).toMatchObject({
			at: { id: "seat-2-stack" },
			message: expect.stringMatching(/^A comma only separates thousands/),
		});
	});

	test("R6: the rake has to fit in the pot of an unfinished hand too", () => {
		// The review's hand: a new hand with a rake of 500 and a raise to $3.
		const d = act(setField(newDraft(), "rake", "500"), "raise", 300);
		const c = compile(d);
		expect(c.next.kind).toBe("act");
		expect(c.problems).toEqual([
			{
				at: { tab: "setup", id: "rake" },
				message: "The rake can't be more than the pot, which is $4.50 so far.",
			},
		]);
		expect(c.record).toBeNull();
		const fits = compile(setField(d, "rake", "4.50"));
		expect(fits.problems).toEqual([]);
		expect(fits.record?.rake).toBe(450);
	});

	test("R7: a note longer than the editor's limit is never cut", () => {
		const long = "n".repeat(5000);
		const mtt = hand("pokerstars_mtt");
		const d = draftFromRecord({ ...mtt, notes: { 12: long } });
		const index = Number(Object.keys(d.notes)[0]);
		// Untouched, it is saved as it is.
		expect(Object.values(compile(d).record?.notes ?? {})).toEqual([long]);
		// A key that would make it longer, or leave it as long, does nothing.
		expect(setNote(d, index, `${long}x`)).toBe(d);
		expect(setNote(d, index, `x${long.slice(1)}`)).toBe(d);
		// A backspace takes one character, not 4,720.
		const shorter = setNote(d, index, long.slice(0, -1));
		expect(shorter.notes[index]).toHaveLength(4999);
		expect(setNote(shorter, index, "Short now.").notes[index]).toBe(
			"Short now.",
		);
		// The editor's own notes stop at the limit, on a whole character.
		const fresh = setNote(newDraft(), 0, "x".repeat(NOTE_LENGTH + 20));
		expect(fresh.notes[0]).toHaveLength(NOTE_LENGTH);
		expect(setNote(fresh, 0, "").notes).toEqual({});
	});

	test("a note is counted and cut by characters as a reader sees them (review R11)", () => {
		const family = "👨‍👩‍👧";
		const flag = "🇺🇸";
		const thai = "ผู้เล่น"; // Four characters: ผู้, เ, ล่ and น.
		expect(noteLength(family)).toBe(1);
		expect(noteLength(flag)).toBe(1);
		expect(noteLength(thai)).toBe(4);
		expect(noteLength("🂡")).toBe(1);
		// The review's case: the family is the 279th character, not five more.
		const a = "a".repeat(278);
		expect(setNote(newDraft(), 0, `${a}${family}`).notes[0]).toBe(
			`${a}${family}`,
		);
		// Past the limit a family, a flag or a Thai letter goes whole or stays.
		const full = `${"a".repeat(NOTE_LENGTH - 1)}${family}`;
		expect(noteLength(full)).toBe(NOTE_LENGTH);
		expect(setNote(newDraft(), 0, `${full}${flag}`).notes[0]).toBe(full);
		const cut = setNote(newDraft(), 0, `${"a".repeat(279)}${family}${flag}`);
		expect(cut.notes[0]).toBe(`${"a".repeat(279)}${family}`);
		const thaiNote = setNote(newDraft(), 0, thai.repeat(80));
		expect(thaiNote.notes[0]).toBe(thai.repeat(70));
		expect(noteFits(thaiNote.notes[0] ?? "")).toBe(true);
		// 280 emoji are a note the editor keeps; the counter counts them so.
		const emoji = setNote(newDraft(), 0, "🂡".repeat(NOTE_LENGTH + 5));
		expect(emoji.notes[0]).toBe("🂡".repeat(NOTE_LENGTH));
		// Even long emoji fit 280 times within the code units.
		const kiss = "👩🏻‍❤️‍💋‍👨🏼";
		expect(kiss).toHaveLength(15);
		expect(noteFits(kiss.repeat(NOTE_LENGTH))).toBe(true);
		// Letters stacked with marks are cut at the code units, on a whole one.
		const stacked = `a${"\u0301".repeat(40)}`;
		expect(noteLength(stacked)).toBe(1);
		const marks = setNote(newDraft(), 0, stacked.repeat(200)).notes[0] ?? "";
		expect(marks).toBe(stacked.repeat(Math.floor(NOTE_UNITS / 41)));
		expect(marks.length).toBeLessThanOrEqual(NOTE_UNITS);
	});

	test("a key or a paste at the limit never removes the note's own text (review N1)", () => {
		const family = "👨‍👩‍👧";
		const flag = "🇺🇸";
		// Text put in at `at` (code units), as a key or a paste does.
		const put = (old: string, at: number, text: string) =>
			fitNote(old, old.slice(0, at) + text + old.slice(at), at + text.length);
		const notes = {
			plain: `${"a".repeat(140)}${"b".repeat(140)}`,
			families: `${family.repeat(140)}${"b".repeat(140)}`,
		};
		for (const [kind, full] of Object.entries(notes)) {
			expect(noteLength(full), kind).toBe(NOTE_LENGTH);
			const middle = full.indexOf("b");
			for (const at of [0, middle, full.length]) {
				for (const key of ["X", family, flag]) {
					// A key in a full note is refused, and the caret stays where it was.
					expect(put(full, at, key), `${kind} ${at} ${key}`).toEqual({
						note: full,
						kept: "",
						caret: at,
						cut: "length",
					});
				}
				// A paste into a full note adds nothing and removes nothing.
				expect(put(full, at, "P".repeat(100)).note).toBe(full);
			}
		}
		// Near the limit: a 250-character note takes 30 of 100 pasted, wherever.
		const near = `${"a".repeat(125)}${"b".repeat(125)}`;
		for (const at of [0, 125, 250]) {
			const kept = put(near, at, "P".repeat(100));
			expect(kept.note).toBe(
				`${near.slice(0, at)}${"P".repeat(30)}${near.slice(at)}`,
			);
			expect(kept.caret).toBe(at + 30);
			expect(kept.cut).toBe("length");
		}
		// Joined emoji pasted near the limit go in whole or not at all.
		const nearFamilies = `${family.repeat(125)}${"b".repeat(153)}`;
		for (const at of [0, family.length * 125, nearFamilies.length]) {
			const kept = put(nearFamilies, at, `${family}${flag}${family}`);
			expect(kept.note).toBe(
				`${nearFamilies.slice(0, at)}${family}${flag}${nearFamilies.slice(at)}`,
			);
			expect(noteLength(kept.note)).toBe(NOTE_LENGTH);
		}
		// A key one short of the limit goes in, as anywhere else.
		const room = "a".repeat(NOTE_LENGTH - 1);
		expect(put(room, 100, family)).toEqual({
			note: `${"a".repeat(100)}${family}${"a".repeat(179)}`,
			kept: family,
			caret: 100 + family.length,
			cut: null,
		});
		// A paste over a selection takes the selection's place, as far as it fits.
		const full = notes.plain;
		const over = fitNote(
			full,
			`${full.slice(0, 130)}${"P".repeat(50)}${full.slice(150)}`,
		);
		expect(over.note).toBe(
			`${full.slice(0, 130)}${"P".repeat(20)}${full.slice(150)}`,
		);
		// Through setNote, a refused key leaves the draft as it was.
		const d = setNote(newDraft(), 0, full);
		expect(setNote(d, 0, `${full.slice(0, 140)}X${full.slice(140)}`)).toBe(d);
	});

	test("the code-unit cap cuts what was put in, on a whole character, and says so (review N4)", () => {
		// A letter with 40 marks is 41 code units: 109 of them fill 4,469.
		const stacked = `a${"\u0301".repeat(40)}`;
		const note = stacked.repeat(109);
		expect(note).toHaveLength(4469);
		const pasted = fitNote(note, `${stacked}${note}`, stacked.length);
		expect(pasted).toEqual({ note, kept: "", caret: 0, cut: "units" });
		// Room for 11 more units: a family of three (8) goes in, a second doesn't.
		const family = "👨‍👩‍👧";
		const kept = fitNote(
			note,
			`${note.slice(0, 41)}${family}${family}${note.slice(41)}`,
		);
		expect(kept.note).toBe(`${note.slice(0, 41)}${family}${note.slice(41)}`);
		expect(kept.cut).toBe("units");
		// 300 families of four with skin tones keep 235 whole, never a part of one.
		const tones = "👨🏻‍👩🏻‍👧🏻‍👦🏻";
		expect(tones).toHaveLength(19);
		const many = fitNote("", tones.repeat(300));
		expect(many.note).toBe(tones.repeat(235));
		expect(many.cut).toBe("units");
	});

	test("an input that joins the note's last character isn't cut a character early (review N11)", () => {
		// The mark joins the last a and adds no character, so the b fits too;
		// the c would be the 281st.
		const base = "a".repeat(279);
		const fitted = fitInsert(base, 279, 279, "\u0301bc");
		expect(fitted.note).toBe(`${base}\u0301b`);
		expect(noteLength(fitted.note)).toBe(NOTE_LENGTH);
		expect(fitted.cut).toBe("length");
	});

	test("what is put in never takes a character the note had with it (review N10)", () => {
		// The review's first case: a paste ending in a lone regional indicator,
		// before the note's own one at the limit, is refused, and the 🇷 stays.
		const flagHalf = `${"a".repeat(279)}🇷`;
		expect(noteLength(flagHalf)).toBe(NOTE_LENGTH);
		const refused = { note: flagHalf, kept: "", caret: 279, cut: "length" };
		expect(fitInsert(flagHalf, 279, 279, "xy🇫")).toEqual(refused);
		expect(fitNote(flagHalf, `${"a".repeat(279)}xy🇫🇷`, 283)).toEqual(refused);
		// With room for one, only the x goes in.
		const room = `${"a".repeat(278)}🇷`;
		expect(fitInsert(room, 278, 278, "xy🇫").note).toBe(`${"a".repeat(278)}x🇷`);
		// The second: a combining acute typed at the 4,480 cap is refused, and
		// the last e stays.
		const tones = "👨🏻‍👩🏻‍👧🏻‍👦🏻";
		const cap = `${tones.repeat(235)}${"e".repeat(15)}`;
		expect(cap).toHaveLength(NOTE_UNITS);
		const acute = fitInsert(cap, cap.length, cap.length, "\u0301");
		expect(acute).toEqual({
			note: cap,
			kept: "",
			caret: cap.length,
			cut: "units",
		});
		expect(fitNote(cap, `${cap}\u0301`, cap.length + 1).note).toBe(cap);
		// A skin tone after the note's own thumb, and a Thai mark after its ก,
		// at the cap: refused, and the thumb and the ก stay.
		const thumb = `${tones.repeat(235)}${"e".repeat(13)}👍`;
		expect(thumb).toHaveLength(NOTE_UNITS);
		expect(fitNote(thumb, `${thumb}🏽`, thumb.length + 2).note).toBe(thumb);
		const ko = `${tones.repeat(235)}${"e".repeat(14)}ก`;
		expect(ko).toHaveLength(NOTE_UNITS);
		expect(fitInsert(ko, ko.length, ko.length, "\u0e48").note).toBe(ko);
		// A paste ending in a zero-width joiner or a virama, before an emoji or
		// a consonant of the note's at 280: refused, and they stay.
		const emoji = `${"a".repeat(279)}👩`;
		expect(fitInsert(emoji, 279, 279, "x👨\u200d").note).toBe(emoji);
		const ka = `${"a".repeat(279)}क`;
		expect(fitInsert(ka, 279, 279, "xक\u094d").note).toBe(ka);
		// Below the limits the same marks join the note's characters as typed.
		expect(fitInsert("e", 1, 1, "\u0301").note).toBe("e\u0301");
		expect(fitInsert("🇷", 0, 0, "🇫").note).toBe("🇫🇷");
		// A mark joining the note's last character at 280 adds no character,
		// so it goes in.
		const full = "a".repeat(NOTE_LENGTH);
		expect(fitInsert(full, 280, 280, "\u0301").note).toBe(`${full}\u0301`);
	});

	test("an input over a selection keeps the note when none of it fits (review N9)", () => {
		// A selected letter typed over with a family at the code-unit cap: the
		// family doesn't fit, so the letter isn't taken either.
		const tones = "👨🏻‍👩🏻‍👧🏻‍👦🏻";
		const cap = `${tones.repeat(235)}${"e".repeat(15)}`;
		const at = tones.length * 235;
		expect(fitInsert(cap, at, at + 1, tones)).toEqual({
			note: cap,
			kept: "",
			caret: at,
			cut: "units",
		});
		// A paste over a selection takes the selection's place, as far as it fits.
		const note = "a".repeat(NOTE_LENGTH);
		const over = fitInsert(note, 130, 150, "P".repeat(50));
		expect(over).toEqual({
			note: `${note.slice(0, 130)}${"P".repeat(20)}${note.slice(150)}`,
			kept: "P".repeat(20),
			caret: 150,
			cut: "length",
		});
		// A note over the limits takes an input only when it gets shorter.
		const long = "n".repeat(5000);
		expect(fitInsert(long, 0, 10, "x").note).toBe(`x${long.slice(10)}`);
		expect(fitInsert(long, 0, 1, "xy")).toEqual({
			note: long,
			kept: "",
			caret: 0,
			cut: null,
		});
	});

	test("the note's input code: what the review of #88 found no test for (N13)", () => {
		// What is kept stops short where the characters, joined, don't fit: "abc"
		// over the X between two flag halves keeps the a, as the halves then
		// stay two characters (280), where "ab" would make 281.
		const halves = `${"a".repeat(277)}🇫X🇷`;
		expect(noteLength(halves)).toBe(NOTE_LENGTH);
		const at = halves.indexOf("X");
		expect(fitInsert(halves, at, at + 1, "abc")).toEqual({
			note: `${"a".repeat(277)}🇫a🇷`,
			kept: "a",
			caret: at + 1,
			cut: "length",
		});
		// A change measured after it went in is never split inside a surrogate
		// pair: the 😀 that became 😁 is what was put in, whole, and so what
		// would be put back in the field.
		const full = `${"a".repeat(279)}😀`;
		const smiled = fitNote(full, `${"a".repeat(279)}😁xyz`);
		expect(smiled).toEqual({
			note: `${"a".repeat(279)}😁`,
			kept: "😁",
			caret: 281,
			cut: "length",
		});
		// A note over the limit takes a change that brings it within both, even
		// one with more code units: 30 letters of 300 replaced by 10 families.
		const long = "a".repeat(300);
		const family = "👨‍👩‍👧";
		const within = fitInsert(long, 0, 30, family.repeat(10));
		expect(within.note).toBe(`${family.repeat(10)}${"a".repeat(270)}`);
		expect(within.note.length).toBeGreaterThan(long.length);
		expect(noteFits(within.note)).toBe(true);
	});

	test("an undo in a note over the limit puts back what the note had, and a redo is taken as any change (review N15; review of #100, N11)", () => {
		const long = "n".repeat(5000);
		const mtt = hand("pokerstars_mtt");
		const d = draftFromRecord({ ...mtt, notes: { 12: long } });
		const index = Number(Object.keys(d.notes)[0]);
		// A backspace, then its undo: the note is whole again.
		const shorter = setNote(d, index, long.slice(0, -1));
		expect(shorter.notes[index]).toHaveLength(4999);
		expect(
			setNote(shorter, index, long, 5000, noteSize(long)).notes[index],
		).toBe(long);
		// The same text as a key is still refused.
		expect(setNote(shorter, index, long, 5000)).toBe(shorter);
		// A redo of the backspace shortens the note, so it is taken as any
		// change is.
		const undone = setNote(shorter, index, long, 5000, noteSize(long));
		expect(setNote(undone, index, long.slice(0, -1), 4999).notes[index]).toBe(
			long.slice(0, -1),
		);
		// Brought down to 280, a redo that would put back 15 refused letters
		// is refused as they were, though the note has been longer
		// (review of #100, N11).
		const fits = setNote(shorter, index, "n".repeat(NOTE_LENGTH));
		expect(fits.notes[index]).toBe("n".repeat(NOTE_LENGTH));
		expect(
			setNote(fits, index, `${"n".repeat(NOTE_LENGTH)}${"k".repeat(15)}`, 295),
		).toBe(fits);
		// Nothing longer than the note has been is taken back.
		expect(historyFits(long, noteSize(long))).toBe(true);
		expect(historyFits(`${long}x`, noteSize(long))).toBe(false);
		expect(setNote(shorter, index, `${long}x`, 5001, noteSize(long))).toBe(
			shorter,
		);
		// Nor more code units in fewer characters: 4,990 letters and a family
		// of 19 units are 4,991 characters but 5,009 units.
		const tones = "👨🏻‍👩🏻‍👧🏻‍👦🏻";
		expect(historyFits(`${"n".repeat(4981)}${tones}`, noteSize(long))).toBe(
			true,
		);
		expect(historyFits(`${"n".repeat(4990)}${tones}`, noteSize(long))).toBe(
			false,
		);
		// Nor more characters in as many code units.
		expect(
			historyFits("n".repeat(5001), noteSize(`${"n".repeat(4982)}${tones}`)),
		).toBe(false);
		// In a note within the limits, an undo is taken as any change is.
		expect(historyFits("short", noteSize(""))).toBe(true);
		expect(historyFits("x".repeat(NOTE_LENGTH + 1), noteSize(""))).toBe(false);
	});

	test("a deletion can be undone after a change that gave a long note more characters and fewer code units (review of #100, N8)", () => {
		// 263 families of four with skin tones and "end": 5,000 code units,
		// 266 characters, over the code-unit cap.
		const tones = "👨🏻‍👩🏻‍👧🏻‍👦🏻";
		const opened = `${tones.repeat(263)}end`;
		expect(noteSize(opened)).toEqual({ chars: 266, units: 5000 });
		const mtt = hand("pokerstars_mtt");
		const d = draftFromRecord({ ...mtt, notes: { 12: opened } });
		const index = Number(Object.keys(d.notes)[0]);
		// One family replaced by 18 letters: fewer code units, more characters.
		const replaced = `${"r".repeat(18)}${opened.slice(tones.length)}`;
		const one = setNote(d, index, replaced, 18);
		expect(one.notes[index]).toBe(replaced);
		const most = largest(noteSize(opened), noteSize(replaced));
		expect(most).toEqual({ chars: 283, units: 5000 });
		// A backspace, then its undo: the note is back as it was.
		const deleted = setNote(one, index, replaced.slice(0, -1));
		expect(deleted.notes[index]).toBe(replaced.slice(0, -1));
		expect(
			setNote(deleted, index, replaced, replaced.length, most).notes[index],
		).toBe(replaced);
		// Compared with the note as it opened, the undo would be refused.
		expect(historyFits(replaced, noteSize(opened))).toBe(false);
		// Still nothing past the most in either count.
		expect(historyFits(`${replaced}x`, most)).toBe(false);
	});

	test("a seeded random check: no input removes the note's own text, and every note stays within both limits", {
		timeout: 60_000,
	}, () => {
		// Mulberry32, so that a failure can be run again.
		let seed = 93;
		const random = () => {
			seed = (seed + 0x6d2b79f5) | 0;
			let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
		const pick = <T>(xs: readonly T[]) => xs[Math.floor(random() * xs.length)];
		const parts = [
			"a",
			"b",
			" ",
			"\n",
			"\u0301",
			"ก",
			"\u0e48",
			"क",
			"\u094d",
			"🇫",
			"🇷",
			"👍",
			"🏽",
			"\u200d",
			"👩",
			"1\ufe0f\u20e3",
			"👨‍👩‍👧",
			"👨🏻‍👩🏻‍👧🏻‍👦🏻",
			"😀",
		];
		const text = (n: number) =>
			Array.from({ length: n }, () => pick(parts)).join("");
		// A note at one limit or the other (the long emoji reach the code
		// units first), or a few characters short of it.
		const noteNear = () => {
			const heavy = random() < 0.3;
			const many = Array.from({ length: 300 }, () =>
				heavy ? pick(parts.slice(16)) : pick(parts),
			).join("");
			const chars = graphemes(fitNote("", many).note);
			return chars.slice(0, chars.length - Math.floor(random() * 6)).join("");
		};
		let checked = 0;
		for (let run = 0; run < 375; run++) {
			const old = noteNear();
			// A caret can't stand inside a surrogate pair.
			const stops = [0];
			for (const point of old)
				stops.push(stops[stops.length - 1] + point.length);
			for (let k = 0; k < 8; k++) {
				const a = pick(stops);
				const b = random() < 0.7 ? a : pick(stops);
				const [start, end] = a <= b ? [a, b] : [b, a];
				const put = text(1 + Math.floor(random() * (random() < 0.5 ? 3 : 40)));
				const head = old.slice(0, start);
				const tail = old.slice(end);
				const before = fitInsert(old, start, end, put);
				const after = fitNote(old, head + put + tail, start + put.length);
				const where = JSON.stringify({ run, k, start, end, put });
				expect(noteFits(before.note), where).toBe(true);
				if (before.note !== old) {
					// The note's own text outside the selection is all there,
					// code unit for code unit, and what went in is a start of
					// the input, with the caret after it.
					expect(before.note.startsWith(head), where).toBe(true);
					expect(before.note.endsWith(tail), where).toBe(true);
					expect(before.note.length, where).toBe(
						head.length + before.kept.length + tail.length,
					);
					expect(put.startsWith(before.kept), where).toBe(true);
					expect(before.caret, where).toBe(start + before.kept.length);
				}
				// Said before or measured after, the note is the same.
				expect(after.note, where).toBe(before.note);
				// And the text put back after the fact is whole: no half of a
				// surrogate pair at either end.
				expect(after.kept, where).not.toMatch(
					/^[\udc00-\udfff]|[\ud800-\udbff]$/,
				);
				checked++;
			}
		}
		expect(checked).toBe(3_000);
	});
});
