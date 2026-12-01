import { readdirSync, readFileSync } from "node:fs";
import {
	type HandRecord,
	parseGGPoker,
	parsePokerStars,
	validate,
} from "@hand-replayer/engine";
import { describe, expect, test } from "vitest";
import {
	addAction,
	type Blind,
	blindMark,
	compile,
	type Draft,
	draftFromRecord,
	newDraft,
	restorePosts,
	setBlind,
	setField,
	setGame,
	setStackUnit,
	setTableSize,
	setTournament,
} from "./model";
import { type More, moreHolds, moreNames, moreSet } from "./more-settings";

// The setup form of issue #104: blinds that fill each other in, and what is
// behind "More settings" (`docs/design/editor.md`, "Setup: what is asked
// first").

const root = new URL("../../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const dir = (path: string) =>
	readdirSync(new URL(path, root))
		.filter((name) => name.endsWith(".txt"))
		.map((name) => `${path}/${name}`);

/** Every hand the repo has as text, imported: what a saved hand can be. */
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

/** Makes every object of a value read-only, so that a write to it throws. */
function frozen<T>(value: T): T {
	if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
		Object.freeze(value);
		for (const inner of Object.values(value)) frozen(inner);
	}
	return value;
}

/** A new tournament: chips, so amounts are whole numbers. */
const tournament = () => setGame(newDraft(), "tournament");

/** The two blinds and how each is marked. */
const blinds = (d: Draft) => ({
	sb: d.sb,
	bb: d.bb,
	marks: [blindMark(d, "sb"), blindMark(d, "bb")],
});

/** What the form does for every key typed into a blind's field. */
const typeKeys = (draft: Draft, blind: Blind, text: string) =>
	[...text].reduce(
		(d, _, i) => setBlind(d, blind, text.slice(0, i + 1)),
		setBlind(draft, blind, ""),
	);

describe("blinds that fill each other in", () => {
	test("a small blind fills the big blind with twice it, and a typed big blind then stays", () => {
		const emptied = setBlind(setBlind(tournament(), "sb", ""), "bb", "");
		expect(blinds(emptied)).toEqual({ sb: "", bb: "", marks: [null, null] });
		const fifty = setBlind(emptied, "sb", "50");
		expect(blinds(fifty)).toEqual({
			sb: "50",
			bb: "100",
			marks: [null, "twice"],
		});
		// Typed into, the big blind is the user's: the mark goes, and the small
		// blind, which was typed, is left alone.
		const typed = setBlind(fifty, "bb", "300");
		expect(blinds(typed)).toEqual({ sb: "50", bb: "300", marks: [null, null] });
		// And from then on neither follows the other.
		expect(blinds(setBlind(typed, "sb", "75"))).toMatchObject({ bb: "300" });
		expect(blinds(setBlind(typed, "bb", "1000"))).toMatchObject({ sb: "50" });
	});

	test("a big blind typed first fills the small blind with half of it", () => {
		const d = setBlind(tournament(), "bb", "400");
		expect(blinds(d)).toEqual({ sb: "200", bb: "400", marks: ["half", null] });
		expect(compile(d).problems).toEqual([]);
		expect(compile(d).record).toMatchObject({ sb: 200, bb: 400 });
	});

	test("a new hand's own blinds are nobody's, so the first one typed fills the other", () => {
		// $0.50/$1.00 as the hand opens: nothing is marked.
		expect(blinds(newDraft())).toEqual({
			sb: "0.50",
			bb: "1",
			marks: [null, null],
		});
		expect(blinds(setBlind(newDraft(), "sb", "2"))).toEqual({
			sb: "2",
			bb: "4",
			marks: [null, "twice"],
		});
		expect(blinds(setBlind(newDraft(), "bb", "5"))).toEqual({
			sb: "2.50",
			bb: "5",
			marks: ["half", null],
		});
	});

	test("an odd big blind fills the half rounded down, which the engine accepts, and says so", () => {
		const chips = setBlind(tournament(), "bb", "25");
		expect(blinds(chips)).toEqual({
			sb: "12",
			bb: "25",
			marks: ["rounded", null],
		});
		expect(compile(chips).problems).toEqual([]);
		expect(compile(chips).record).toMatchObject({ sb: 12, bb: 25 });
		// Cents: half of 5 cents is not a whole cent.
		const cents = setBlind(newDraft(), "bb", "0.05");
		expect(blinds(cents)).toEqual({
			sb: "0.02",
			bb: "0.05",
			marks: ["rounded", null],
		});
		expect(compile(cents).problems).toEqual([]);
		expect(compile(cents).record).toMatchObject({ sb: 2, bb: 5 });
		expect(validate(compile(cents).record as HandRecord)).toEqual([]);
		// An even amount of cents is exact.
		expect(blinds(setBlind(newDraft(), "bb", "0.50"))).toMatchObject({
			sb: "0.25",
			marks: ["half", null],
		});
	});

	test("half of the smallest amount is nothing: the small blind stays empty, with the reason", () => {
		for (const [draft, one] of [
			[tournament(), "1"],
			[newDraft(), "0.01"],
		] as const) {
			const d = setBlind(draft, "bb", one);
			expect(blinds(d)).toEqual({ sb: "", bb: one, marks: ["none", null] });
			expect(compile(d).problems).toEqual([
				{ at: { tab: "setup", id: "sb" }, message: "Enter the small blind." },
			]);
		}
	});

	test("a filled blind follows the typed one key by key, and is empty when there is nothing to follow", () => {
		const t = tournament();
		expect(
			["1", "15", "150", "15", "1", ""].map(
				(text) => setBlind(typeKeys(t, "sb", "9"), "sb", text).bb,
			),
		).toEqual(["2", "30", "300", "30", "2", ""]);
		const cleared = typeKeys(t, "sb", "");
		expect(blinds(cleared)).toEqual({ sb: "", bb: "", marks: [null, null] });
		// Not an amount above zero: nothing to fill in with.
		for (const text of ["0", "abc", "1,5", "-5", "1.5"])
			expect(blinds(setBlind(t, "sb", text))).toEqual({
				sb: text,
				bb: "",
				marks: [null, null],
			});
		// Typing again fills it again.
		expect(blinds(setBlind(cleared, "sb", "40"))).toMatchObject({
			bb: "80",
			marks: [null, "twice"],
		});
		// Twice an amount too large to hold is not filled in.
		expect(setBlind(t, "sb", "9007199254740991").bb).toBe("");
	});

	test("a filled blind is the same change to the hand as typing that amount", () => {
		const typedBoth = (d: Draft, sb: string, bb: string) =>
			setField(setField(d, "sb", sb), "bb", bb);
		const same = (filled: Draft, typed: Draft) => {
			const [a, b] = [compile(filled), compile(typed)];
			expect(a.record).toEqual(b.record);
			expect(a.shown).toEqual(b.shown);
			expect(a.problems).toEqual(b.problems);
			expect(a.posts).toEqual(b.posts);
		};
		const cash = newDraft();
		same(setBlind(cash, "sb", "2"), typedBoth(cash, "2", "4"));
		// One hand typed two ways: each new hand has a tournament id of its own.
		const t = tournament();
		same(setBlind(t, "bb", "25"), typedBoth(t, "12", "25"));
		// A new hand's forced posts are the usual ones for the filled amounts.
		expect(
			compile(setBlind(tournament(), "sb", "300")).record?.actions,
		).toEqual([
			{ seat: 2, street: "preflop", type: "post", kind: "sb", amount: 300 },
			{ seat: 3, street: "preflop", type: "post", kind: "bb", amount: 600 },
		]);
		// With actions already entered: under the gun raised to 300 at 50/100.
		// At 100/200, filled in or typed, the engine refuses that raise alike.
		const played = addAction(tournament(), {
			seat: 4,
			street: "preflop",
			type: "raise",
			amount: 300,
		});
		expect(compile(played).problems).toEqual([]);
		const filled = setBlind(played, "sb", "100");
		expect(filled.bb).toBe("200");
		same(filled, typedBoth(played, "100", "200"));
		expect(compile(filled).problems).toEqual([
			{
				at: { tab: "actions", id: "action-0" },
				message: "This amount isn't allowed here.",
			},
		]);
	});

	test("a blind the user typed is never changed by the other one", () => {
		// Both typed, in either order, then anything typed in either.
		const texts = ["", "0", "1", "7", "25", "0.05", "abc", "1,5", "100000"];
		for (const first of ["sb", "bb"] as const) {
			const second = first === "sb" ? "bb" : "sb";
			for (const start of [newDraft(), tournament()]) {
				const mine = setBlind(setBlind(start, first, "30"), second, "70");
				expect(mine[first]).toBe("30");
				for (const text of texts) {
					// Empty, a blind may be filled in again; typed, never.
					expect(setBlind(mine, "sb", text).bb).toBe(mine.bb);
					expect(setBlind(mine, "bb", text).sb).toBe(mine.sb);
				}
			}
		}
	});

	test("typing a blind again as it was changes nothing", () => {
		const d = newDraft();
		expect(setBlind(d, "sb", "0.50")).toBe(d);
		expect(setBlind(d, "bb", "1")).toBe(d);
	});

	test("the amount and the mark stay through a change of currency or of game", () => {
		const cash = setBlind(newDraft(), "sb", "0.25");
		expect(blinds(cash)).toEqual({
			sb: "0.25",
			bb: "0.50",
			marks: [null, "twice"],
		});
		const chips = setGame(cash, "tournament");
		expect(blinds(chips)).toEqual({
			sb: "25",
			bb: "50",
			marks: [null, "twice"],
		});
		expect(blinds(setField(cash, "currency", "chips"))).toEqual(blinds(chips));
		expect(blinds(setGame(chips, "cash"))).toEqual(blinds(cash));
		// Still following, in the new unit.
		expect(setBlind(chips, "sb", "30").bb).toBe("60");
	});

	test("what the form shows stacks in, and the stacks, are not its business", () => {
		const d = setBlind(setStackUnit(newDraft(), "chips"), "sb", "2");
		expect(d.seats).toEqual(setStackUnit(newDraft(), "chips").seats);
		// Stacks typed in big blinds follow a filled big blind as a typed one.
		expect(
			compile(setBlind(newDraft(), "sb", "2")).record?.seats[0].stack,
		).toBe(40000);
	});
});

describe("a loaded hand's blinds are its own", () => {
	test.each(imported)(
		"$name: typing one blind leaves the other exactly as it was",
		({ record }) => {
			const d = frozen(draftFromRecord(record));
			expect(d.untyped).toBeUndefined();
			expect([blindMark(d, "sb"), blindMark(d, "bb")]).toEqual([null, null]);
			for (const text of ["", "1", "3", "77", "0.05", "abc", "999999"]) {
				const small = setBlind(d, "sb", text);
				expect(small.bb).toBe(d.bb);
				expect(blindMark(small, "bb")).toBeNull();
				const big = setBlind(d, "bb", text);
				expect(big.sb).toBe(d.sb);
				expect(blindMark(big, "sb")).toBeNull();
				// Both typed over, one after the other: still nothing is filled in.
				expect(setBlind(small, "bb", text).sb).toBe(text);
				// It is the change `setField` makes, and nothing more.
				expect({ ...small, untyped: undefined }).toEqual({
					...setField(d, "sb", text),
					untyped: undefined,
				});
				expect({ ...big, untyped: undefined }).toEqual({
					...setField(d, "bb", text),
					untyped: undefined,
				});
			}
			// Typed back as it was, the hand is the hand that was loaded.
			const back = setBlind(setBlind(d, "sb", "77"), "sb", d.sb);
			expect(compile(back).record).toEqual(compile(d).record);
		},
	);

	test("only a blind emptied or filled in during this visit is filled in", () => {
		const record = imported.find(({ record }) => !record.tournament)?.record;
		if (!record) throw new Error("No cash hand among the imported ones");
		const d = draftFromRecord(record);
		// The user empties the big blind, then types a small blind.
		const emptied = setBlind(d, "bb", "");
		expect(emptied.sb).toBe(d.sb);
		const filled = setBlind(emptied, "sb", "0.10");
		expect(blinds(filled)).toEqual({
			sb: "0.10",
			bb: "0.20",
			marks: [null, "twice"],
		});
		// It follows, as on a new hand, until it is typed into.
		expect(setBlind(filled, "sb", "0.15").bb).toBe("0.30");
		expect(
			setBlind(setBlind(filled, "bb", "0.25"), "sb", "0.01"),
		).toMatchObject({ sb: "0.01", bb: "0.25" });
	});

	test("a hand whose own posts are kept: a typed blind replaces them as before, and putting them back makes both blinds the hand's again", () => {
		const kept = imported.filter(
			({ record }) => compile(draftFromRecord(record)).posts.kind === "kept",
		);
		expect(kept.length).toBeGreaterThan(0);
		for (const { record } of kept) {
			const d = draftFromRecord(record);
			const typed = setBlind(d, "sb", "0.03");
			expect(typed.bb).toBe(d.bb);
			expect(compile(typed).posts).toEqual({
				kind: "replaced",
				by: ["the small blind"],
			});
			expect(compile(typed).posts).toEqual(
				compile(setField(d, "sb", "0.03")).posts,
			);
			// A big blind filled in is a changed big blind, and is named.
			const filled = setBlind(setBlind(d, "bb", ""), "sb", "0.03");
			expect(blindMark(filled, "bb")).toBe("twice");
			expect(compile(filled).posts).toEqual({
				kind: "replaced",
				by: ["the small blind", "the big blind"],
			});
			const back = restorePosts(filled);
			expect(blinds(back)).toEqual({ sb: d.sb, bb: d.bb, marks: [null, null] });
			expect(compile(back).record).toEqual(compile(d).record);
			// The hand's own again: typing one no longer fills the other.
			expect(setBlind(back, "sb", "0.04").bb).toBe(d.bb);
		}
	});
});

describe("More settings", () => {
	const both = (d: Draft) => ({
		blinds: moreSet(d, "blinds"),
		tournament: moreSet(d, "tournament"),
	});

	test("a new hand has nothing set behind it, and its row names what it holds", () => {
		expect(both(newDraft())).toEqual({ blinds: [], tournament: [] });
		expect(both(tournament())).toEqual({ blinds: [], tournament: [] });
		expect(moreNames(newDraft(), "blinds")).toBe("Ante, straddle and rake");
		// A tournament has no rake.
		expect(moreNames(tournament(), "blinds")).toBe("Ante and straddle");
		expect(moreNames(tournament(), "tournament")).toBe(
			"Buy-in, level, players left and payouts",
		);
	});

	test("closed, it says every value that is set, as its field has it", () => {
		let d = setField(newDraft(), "anteType", "bb");
		d = setField(d, "ante", "0.25");
		expect(both(d).blinds).toEqual(["big blind ante 0.25"]);
		d = setField(d, "straddle", " 2 ");
		d = setField(d, "rake", "1,250.50");
		expect(both(d).blinds).toEqual([
			"big blind ante 0.25",
			"straddle 2",
			"rake 1,250.50",
		]);
		d = setField(d, "anteType", "each");
		expect(both(d).blinds[0]).toBe("everyone antes 0.25");
		// "No ante" is what a new hand has; the amount left in the draft is not in the hand.
		d = setField(d, "anteType", "none");
		expect(both(d).blinds).toEqual(["straddle 2", "rake 1,250.50"]);
		expect(compile(d).base?.ante).toBe(0);
		// A tournament has no rake, so none is said.
		expect(both(setGame(d, "tournament")).blinds).toEqual(["straddle 200"]);

		let t = tournament();
		t = setTournament(t, "name", "Sunday Major");
		expect(both(t).tournament).toEqual([]);
		t = setTournament(t, "buyIn", "11");
		t = setTournament(t, "level", "12");
		t = setTournament(t, "playersLeft", "45");
		t = setTournament(t, "payouts", "1000, 600; 400");
		expect(both(t).tournament).toEqual([
			"buy-in 11",
			"level 12",
			"players left 45",
			"3 payouts",
		]);
		// As many payouts as the record gets.
		expect(compile(t).record?.tournament?.payouts).toHaveLength(3);
		expect(both(setTournament(t, "payouts", "500")).tournament.at(-1)).toBe(
			"1 payout",
		);
		// Level 1 is what a new hand has.
		expect(both(setTournament(t, "level", "1")).tournament).not.toContain(
			"level 1",
		);
		// A cash game has no tournament section.
		expect(both(setGame(t, "cash")).tournament).toEqual([]);
	});

	test("every problem the engine or the form points at a field inside it holds it open", () => {
		const held = (d: Draft) => {
			const places = compile(d)
				.problems.filter((p) => p.at.tab === "setup")
				.map((p) => p.at.id);
			return {
				places,
				blinds: places.some((id) => moreHolds("blinds", id)),
				tournament: places.some((id) => moreHolds("tournament", id)),
			};
		};
		const cash = newDraft();
		const none = { blinds: false, tournament: false };
		expect(held(cash)).toEqual({ places: [], ...none });
		// Problems outside it leave it as it is.
		expect(held(setField(cash, "bb", "0.25"))).toMatchObject(none);
		expect(held(setField(cash, "sb", ""))).toMatchObject(none);
		const inBlinds: [string, Draft][] = [
			// An ante with no amount.
			["ante", setField(cash, "anteType", "bb")],
			["ante", setField(setField(cash, "anteType", "each"), "ante", "1,5")],
			// The engine: a straddle is at least twice the big blind.
			["straddle", setField(cash, "straddle", "1.50")],
			["straddle", setField(cash, "straddle", "x")],
			// No straddle heads-up.
			["straddle", setTableSize(setField(cash, "straddle", "2"), 2)],
			["rake", setField(cash, "rake", "abc")],
			// The rake has to fit in the pot so far.
			["rake", setField(cash, "rake", "50")],
		];
		for (const [place, d] of inBlinds)
			expect(held(d)).toEqual({ places: [place], ...none, blinds: true });
		const t = tournament();
		for (const [field, place] of [
			["buyIn", "tournament-buyIn"],
			["level", "tournament-level"],
			["playersLeft", "tournament-playersLeft"],
			["payouts", "tournament-payouts"],
		] as const)
			expect(held(setTournament(t, field, "x,"))).toEqual({
				places: [place],
				...none,
				tournament: true,
			});
		// The name is not behind it.
		expect(moreHolds("tournament", "tournament-name")).toBe(false);
		for (const outside of ["sb", "bb", "currency", "posts", "players"])
			expect(moreHolds("blinds", outside)).toBe(false);
		// Players: only who the hero is (issue #152).
		expect(moreHolds("players", "hero")).toBe(true);
		for (const outside of ["tableSize", "button", "players", "seat-2-name"])
			expect(moreHolds("players", outside)).toBe(false);
	});

	test("Players' More settings holds who the hero is, and says when there is none", () => {
		const d = newDraft();
		expect(moreNames(d, "players")).toBe("Who the hero is");
		expect(moreSet(d, "players")).toEqual([]);
		expect(moreSet({ ...d, heroSeat: 4 }, "players")).toEqual([]);
		expect(moreSet({ ...d, heroSeat: null }, "players")).toEqual(["no hero"]);
	});

	test.each(imported)(
		"$name: reading what it holds changes nothing, and the hand's blinds, ante, straddle and rake are what they were",
		({ record }) => {
			// A write to the draft would throw: it is read-only all the way down.
			const d = frozen(draftFromRecord(record));
			const before = JSON.stringify(d);
			// Everything the form reads to draw the two disclosures and the
			// blinds, open or closed.
			for (const which of [
				"blinds",
				"tournament",
				"players",
			] satisfies More[]) {
				moreNames(d, which);
				moreSet(d, which);
			}
			blindMark(d, "sb");
			blindMark(d, "bb");
			expect(JSON.stringify(d)).toBe(before);
			const again = compile(d).record as HandRecord;
			for (const key of [
				"sb",
				"bb",
				"ante",
				"anteType",
				"straddle",
				"rake",
				"tournament",
			] as const)
				expect(again[key]).toEqual(record[key]);
			// What a closed row says is what the record has.
			const said = moreSet(d, "blinds").join(", ");
			expect(said.includes("ante")).toBe(record.anteType !== "none");
			expect(said.includes("straddle")).toBe(record.straddle !== undefined);
			expect(said.includes("rake")).toBe(!record.tournament && record.rake > 0);
		},
	);

	test("the hands to check include an ante, a straddle, a rake and a tournament's details", () => {
		const said = imported.map(({ record }) => {
			const d = draftFromRecord(record);
			return [...moreSet(d, "blinds"), ...moreSet(d, "tournament")].join(", ");
		});
		for (const word of ["ante", "straddle", "rake", "buy-in", "level"])
			expect(said.some((line) => line.includes(word))).toBe(true);
	});
});

describe("the record the editor writes is the one it wrote before", () => {
	test("a tournament with an ante, a straddle and its details set through More settings", () => {
		let d = tournament();
		d = setBlind(d, "sb", "100");
		// The big blind was filled in: 200.
		d = setField(d, "anteType", "bb");
		d = setField(d, "ante", "25");
		d = setField(d, "straddle", "400");
		d = setTournament(d, "name", "Sunday Major");
		d = setTournament(d, "buyIn", "11");
		d = setTournament(d, "level", "12");
		d = setTournament(d, "playersLeft", "45");
		d = setTournament(d, "payouts", "1000, 600, 400");
		const c = compile(d);
		expect(c.problems).toEqual([]);
		expect(validate(c.record as HandRecord)).toEqual([]);
		// The hero is "Hero", and the players with no name are named in
		// seat order (issue #152).
		const seat = (n: number) => ({
			seat: n,
			name: n === 1 ? "Hero" : `Villain ${n - 1}`,
			stack: 20000,
		});
		expect(c.record).toEqual({
			version: 2,
			schemaVersion: 2,
			game: "NLHE",
			tableSize: 8,
			sb: 100,
			bb: 200,
			ante: 25,
			anteType: "bb",
			straddle: 400,
			currency: "chips",
			seats: [1, 2, 3, 4, 5, 6, 7, 8].map(seat),
			buttonSeat: 1,
			heroSeat: 1,
			actions: [
				{ seat: 3, street: "preflop", type: "post", kind: "ante", amount: 25 },
				{ seat: 2, street: "preflop", type: "post", kind: "sb", amount: 100 },
				{ seat: 3, street: "preflop", type: "post", kind: "bb", amount: 200 },
				{
					seat: 4,
					street: "preflop",
					type: "post",
					kind: "straddle",
					amount: 400,
				},
			],
			board: {},
			rake: 0,
			tournament: {
				// The id the new hand was made with (issue #168).
				id: d.tournament.id,
				name: "Sunday Major",
				buyIn: 1100,
				level: 12,
				playersLeft: 45,
				payouts: [100000, 60000, 40000],
			},
		});
		// How a blind got its text is no part of the record.
		expect(compile({ ...d, untyped: undefined }).record).toEqual(c.record);
	});

	test("a cash game with an ante of 25 cents and a rake", () => {
		let d = setField(newDraft(), "anteType", "each");
		d = setField(d, "ante", "0.25");
		d = setField(d, "rake", "0.05");
		const c = compile(d);
		expect(c.problems).toEqual([]);
		expect(c.record).toMatchObject({
			sb: 50,
			bb: 100,
			ante: 25,
			anteType: "each",
			currency: "USD",
			rake: 5,
		});
		expect(c.record).not.toHaveProperty("straddle");
		expect(c.record).not.toHaveProperty("tournament");
		expect(c.record?.actions).toEqual([
			...[1, 2, 3, 4, 5, 6, 7, 8].map((seat) => ({
				seat,
				street: "preflop",
				type: "post",
				kind: "ante",
				amount: 25,
			})),
			{ seat: 2, street: "preflop", type: "post", kind: "sb", amount: 50 },
			{ seat: 3, street: "preflop", type: "post", kind: "bb", amount: 100 },
		]);
	});
});
