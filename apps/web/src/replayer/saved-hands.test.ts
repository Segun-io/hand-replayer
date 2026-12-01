import { readFileSync } from "node:fs";
import { type HandRecord, parsePokerStars } from "@hand-replayer/engine";
import { describe, expect, it } from "vitest";
import {
	contentOf,
	type Store,
	type Summary,
	savedHandsIn,
	savedHandsOf,
	summarize,
} from "./saved-hands";

// What the browser keeps about the hands it saved (issue #102): the edit
// tokens under the key and in the shape the app has always used, and beside
// them, under a key of their own, the words the start screen's list shows.

const TOKENS = "hand-replayer.editTokens";
const SUMMARIES = "hand-replayer.savedHands";

const sample = (file: string): HandRecord =>
	parsePokerStars(
		readFileSync(
			new URL(`../../../../docs/research/samples/${file}`, import.meta.url),
			"utf8",
		),
	).hands[0];
const mtt = sample("pokerstars_mtt.txt");
const cash = sample("pokerstars_cash.txt");

/** A localStorage of the test's own, which also says what was written when. */
function memory(initial: Record<string, string> = {}) {
	const data: Record<string, string> = { ...initial };
	const writes: string[] = [];
	const store: Store = {
		getItem: (key) => data[key] ?? null,
		setItem(key, value) {
			writes.push(key);
			data[key] = value;
		},
	};
	return { store, data, writes };
}

// The app before this change, word for word (`saved-hands.ts` at 4259ccd):
// what a tab that was opened before a deploy still runs.
function olderApp(store: Store) {
	function readAll(): Record<string, string> {
		try {
			const value: unknown = JSON.parse(store.getItem(TOKENS) ?? "{}");
			if (typeof value !== "object" || value === null || Array.isArray(value))
				return {};
			return Object.fromEntries(
				Object.entries(value).filter(
					(entry): entry is [string, string] => typeof entry[1] === "string",
				),
			);
		} catch {
			return {};
		}
	}
	function writeAll(tokens: Record<string, string>) {
		try {
			store.setItem(TOKENS, JSON.stringify(tokens));
		} catch {}
	}
	return {
		readAll,
		rememberToken(publicId: string, editToken: string) {
			writeAll({ ...readAll(), [publicId]: editToken });
		},
		forgetToken(publicId: string) {
			const { [publicId]: _gone, ...rest } = readAll();
			writeAll(rest);
		},
	};
}

const A = "aaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbb";
const C = "cccccccccccccccc";
const tokenOf = (publicId: string) => `${publicId[0]}-token-`.padEnd(43, "x");
const ids = (store: Store) =>
	savedHandsOf(store)
		.list()
		.map((hand) => hand.publicId);

describe("the stored shape, between this app and the one before it", () => {
	it("keeps the tokens under the old key in the old shape, whatever this app writes: an older tab still finds every token", () => {
		const { store, data } = memory();
		const hands = savedHandsOf(store);
		hands.remember(A, tokenOf(A), mtt);
		hands.remember(B, tokenOf(B), cash);
		hands.edited(A, cash);
		hands.heard(B, { record: cash, updatedAt: 5 });
		// Exactly `{ [publicId]: editToken }`, and nothing else in it.
		expect(JSON.parse(data[TOKENS])).toEqual({
			[A]: tokenOf(A),
			[B]: tokenOf(B),
		});
		expect(olderApp(store).readAll()).toEqual({
			[A]: tokenOf(A),
			[B]: tokenOf(B),
		});
		hands.forget(A);
		expect(olderApp(store).readAll()).toEqual({ [B]: tokenOf(B) });
	});

	it("takes the old shape: tokens with no summaries are the list, the hand saved last first", () => {
		const { store } = memory({
			[TOKENS]: JSON.stringify({ [A]: tokenOf(A), [B]: tokenOf(B) }),
		});
		expect(savedHandsOf(store).list()).toEqual([
			{ publicId: B, editToken: tokenOf(B) },
			{ publicId: A, editToken: tokenOf(A) },
		]);
		expect(savedHandsOf(store).token(A)).toBe(tokenOf(A));
	});

	it("loses nothing when an older tab saves or deletes beside it", () => {
		const { store, data } = memory();
		const hands = savedHandsOf(store);
		hands.remember(A, tokenOf(A), mtt);
		hands.remember(B, tokenOf(B), cash);
		const older = olderApp(store);

		// The older tab saves a hand: it writes the tokens back whole.
		older.rememberToken(C, tokenOf(C));
		const listed = hands.list();
		// The new hand has no date yet, so it stands after the dated ones.
		expect(listed.map((hand) => hand.publicId).sort()).toEqual([A, B, C]);
		expect(listed.find((hand) => hand.publicId === C)).toEqual({
			publicId: C,
			editToken: tokenOf(C),
		});
		// The hands this app saved keep their tokens and their words.
		expect(listed.find((hand) => hand.publicId === A)).toMatchObject({
			editToken: tokenOf(A),
			summary: { title: "$3.00+$3.00+$0.60 USD" },
		});
		expect(listed.find((hand) => hand.publicId === B)).toMatchObject({
			editToken: tokenOf(B),
			summary: { title: "$0.02/$0.05 cash game" },
		});

		// The older tab deletes one: its summary is left behind, never shown,
		// and gone at the next write.
		older.forgetToken(A);
		expect(ids(store).sort()).toEqual([B, C]);
		expect(Object.keys(JSON.parse(data[SUMMARIES]))).toContain(A);
		hands.heard(C, { record: mtt, updatedAt: 7 });
		expect(Object.keys(JSON.parse(data[SUMMARIES])).sort()).toEqual([B, C]);
	});

	it("never puts an edit token in a summary", () => {
		const { store, data } = memory();
		const hands = savedHandsOf(store);
		hands.remember(A, tokenOf(A), mtt);
		hands.edited(A, cash);
		hands.heard(A, { record: mtt, updatedAt: 9 });
		expect(data[SUMMARIES]).not.toContain(tokenOf(A));
		expect(data[SUMMARIES]).not.toContain("token");
	});

	it("writes a new hand's summary before its token, so another tab never has the hand without its words", () => {
		const { store, writes } = memory();
		savedHandsOf(store).remember(A, tokenOf(A), mtt);
		expect(writes).toEqual([SUMMARIES, TOKENS]);
	});
});

describe("storage that can't be used", () => {
	const refused = () => {
		throw new DOMException("Access is denied.", "SecurityError");
	};
	const full = () => {
		throw new DOMException(
			"The quota has been exceeded.",
			"QuotaExceededError",
		);
	};

	it("gives the empty list and throws nothing where the browser refuses storage", () => {
		const hands = savedHandsOf({ getItem: refused, setItem: refused });
		expect(hands.list()).toEqual([]);
		expect(hands.token(A)).toBeUndefined();
		expect(() => hands.remember(A, tokenOf(A), mtt)).not.toThrow();
		expect(() => hands.edited(A, mtt)).not.toThrow();
		expect(() => hands.forget(A)).not.toThrow();
		expect(hands.heard(A, null)).toBe("not held");
	});

	it("throws nothing where storage is full, and keeps what it had", () => {
		const { store, data } = memory({
			[TOKENS]: JSON.stringify({ [A]: tokenOf(A) }),
		});
		const hands = savedHandsOf({ getItem: store.getItem, setItem: full });
		expect(() => hands.remember(B, tokenOf(B), mtt)).not.toThrow();
		expect(() => hands.heard(A, { record: mtt, updatedAt: 3 })).not.toThrow();
		expect(JSON.parse(data[TOKENS])).toEqual({ [A]: tokenOf(A) });
		expect(ids(store)).toEqual([A]);
	});

	it("gives the empty list for anything else under the tokens' key", () => {
		for (const value of [
			"not json",
			"{",
			"null",
			"true",
			"12",
			'"text"',
			"[]",
			'["a","b"]',
			'{"a":1,"b":null,"c":{"token":"x"},"d":["x"]}',
			"",
		])
			expect(savedHandsIn(value, null), value).toEqual([]);
		// A token among other things is still a token.
		expect(savedHandsIn(`{"x":1,"${A}":"${tokenOf(A)}"}`, "nonsense")).toEqual([
			{ publicId: A, editToken: tokenOf(A) },
		]);
		// Text under a key that isn't a public id (16 letters and digits) is
		// no hand: the server makes no such id and has no hand for one.
		for (const key of [
			"x",
			"a".repeat(15),
			"a".repeat(17),
			`${"a".repeat(15)}-`,
		])
			expect(
				savedHandsIn(
					JSON.stringify({ [key]: tokenOf(A), [A]: tokenOf(A) }),
					null,
				),
				key,
			).toEqual([{ publicId: A, editToken: tokenOf(A) }]);
	});

	it("lists a hand without its words when its summary is something else, and never throws", () => {
		const tokens = JSON.stringify({ [A]: tokenOf(A), [B]: tokenOf(B) });
		const good: Summary = {
			title: "A title",
			cards: ["As", "Kd"],
			detail: "9 players",
			savedAt: 10,
			checkedAt: 20,
		};
		for (const value of [
			"not json",
			"[]",
			"null",
			`{"${A}":"text"}`,
			`{"${A}":null}`,
			`{"${A}":{"title":1,"detail":"","savedAt":1,"checkedAt":1}}`,
			`{"${A}":{"title":"t","detail":"","savedAt":"1","checkedAt":1}}`,
			`{"${A}":{"title":"t","detail":"","savedAt":1}}`,
			`{"${A}":{"title":"t","detail":"","savedAt":null,"checkedAt":1}}`,
			// A number, a truth value or a list where a summary should be.
			`{"${A}":7,"${B}":true}`,
			`{"${A}":[1,2],"${B}":["t","d",1,1]}`,
			// A title with nothing in it.
			`{"${A}":{"title":"","detail":"","savedAt":1,"checkedAt":1}}`,
			`{"${A}":{"title":"  ","detail":"","savedAt":1,"checkedAt":1}}`,
			// A detail line that isn't text.
			`{"${A}":{"title":"t","detail":4,"savedAt":1,"checkedAt":1}}`,
			`{"${A}":{"title":"t","savedAt":1,"checkedAt":1}}`,
			// Times no date can hold: a `Date` made of one throws when asked
			// for its text.
			`{"${A}":{"title":"t","detail":"","savedAt":1e300,"checkedAt":1}}`,
			`{"${A}":{"title":"t","detail":"","savedAt":-1e300,"checkedAt":1}}`,
			`{"${A}":{"title":"t","detail":"","savedAt":8640000000000001,"checkedAt":1}}`,
			`{"${A}":{"title":"t","detail":"","savedAt":1,"checkedAt":1e300}}`,
			`{"${A}":{"title":"t","detail":"","savedAt":"2026-11-29","checkedAt":1}}`,
			`{"${A}":{"title":"t","detail":"","savedAt":{},"checkedAt":1}}`,
			`{"${A}":{"title":"t","detail":"","savedAt":true,"checkedAt":1}}`,
		])
			expect(
				savedHandsIn(tokens, value).map((hand) => hand.summary),
				value,
			).toEqual([undefined, undefined]);
		// One good summary beside a bad one.
		expect(
			savedHandsIn(tokens, JSON.stringify({ [A]: good, [B]: { title: 3 } })),
		).toEqual([
			{ publicId: A, editToken: tokenOf(A), summary: good },
			{ publicId: B, editToken: tokenOf(B) },
		]);
		// Cards that aren't two cards are left out, not shown: one, three, a
		// card there is no such, the same card twice, text, a number.
		for (const cards of [
			["As"],
			["As", "Kd", "Qc"],
			["Zz", "Kd"],
			["As", "As"],
			[1, 2],
			"AsKd",
			5,
		])
			expect(
				savedHandsIn(tokens, JSON.stringify({ [A]: { ...good, cards } }))[0]
					.summary,
			).toEqual({ ...good, cards: undefined });
		// A title of any length is cut, never the row's shape.
		expect(
			savedHandsIn(
				tokens,
				JSON.stringify({ [A]: { ...good, title: "t".repeat(5000) } }),
			)[0].summary?.title,
		).toHaveLength(80);
	});

	it("lets through only a summary a row can draw: a title with something in it and a time that is a date", () => {
		const tokens = JSON.stringify({ [A]: tokenOf(A) });
		const dates = new Intl.DateTimeFormat(undefined, {
			dateStyle: "medium",
			timeStyle: "short",
		});
		// The latest and the earliest times there are, and a time with a part
		// of a millisecond, are dates; one past them is not.
		for (const [savedAt, kept] of [
			[8.64e15, true],
			[-8.64e15, true],
			[1_700_000_000_000.5, true],
			[0, true],
			[8.64e15 + 2, false],
			[-8.64e15 - 2, false],
			[Number.MAX_VALUE, false],
		] as const) {
			const [hand] = savedHandsIn(
				tokens,
				JSON.stringify({
					[A]: { title: "t", detail: "", savedAt, checkedAt: 0 },
				}),
			);
			expect(hand.summary !== undefined, String(savedAt)).toBe(kept);
			// What the row does with the time (saved-list.tsx).
			if (hand.summary) {
				const at = hand.summary.savedAt;
				expect(() => new Date(at).toISOString()).not.toThrow();
				expect(() => dates.format(at)).not.toThrow();
			}
		}
		// The same times, kept out, are what would throw there.
		expect(() => new Date(8.64e15 + 2).toISOString()).toThrow(RangeError);
		expect(() => dates.format(1e300)).toThrow(RangeError);
	});

	it("never keeps a title that is blank once cut to its length", () => {
		const tokens = JSON.stringify({ [A]: tokenOf(A) });
		const at = (title: string) =>
			savedHandsIn(
				tokens,
				JSON.stringify({
					[A]: { title, detail: "", savedAt: 0, checkedAt: 0 },
				}),
			)[0].summary;
		expect(at(`${" ".repeat(80)}t`)).toBeUndefined();
		expect(at(`${" ".repeat(79)}t`)?.title.trim()).toBe("t");
	});
});

describe("keys named like what every object has", () => {
	// `__proto__`, `constructor` and the rest are members of every plain
	// object: looked up on one, they answer for a key nobody stored.
	const NAMES = [
		"__proto__",
		"constructor",
		"toString",
		"hasOwnProperty",
		"valueOf",
		"toLocaleString",
		"isPrototypeOf",
		"propertyIsEnumerable",
		"__defineGetter__",
		"__lookupSetter__",
	];
	/** JSON text with these keys, each written as a key of its own. */
	const text = (entries: [string, unknown][]) =>
		`{${entries.map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`).join(",")}}`;
	const good: Summary = {
		title: "A title",
		detail: "9 players",
		savedAt: 10,
		checkedAt: 20,
	};

	it("are no hands under the tokens' key, alone or beside a hand", () => {
		for (const name of NAMES) {
			expect(savedHandsIn(text([[name, "x"]]), null), name).toEqual([]);
			expect(savedHandsIn(text([[name, "x"]]), text([[name, good]]))).toEqual(
				[],
			);
			// The hand beside it is listed, with its own summary or with none:
			// never with one that came from the object's prototype.
			expect(
				savedHandsIn(
					text([
						[name, "x"],
						[A, tokenOf(A)],
					]),
					null,
				),
				name,
			).toEqual([{ publicId: A, editToken: tokenOf(A) }]);
			expect(
				savedHandsIn(
					text([
						[A, tokenOf(A)],
						[name, "x"],
					]),
					text([
						[name, good],
						[A, good],
					]),
				),
				name,
			).toEqual([{ publicId: A, editToken: tokenOf(A), summary: good }]);
		}
		// All of them at once.
		expect(
			savedHandsIn(
				text([
					...NAMES.map((name): [string, unknown] => [name, "x"]),
					[A, tokenOf(A)],
				]),
				text(NAMES.map((name): [string, unknown] => [name, good])),
			),
		).toEqual([{ publicId: A, editToken: tokenOf(A) }]);
	});

	it("give no token and are never taken for a hand this browser holds", () => {
		// Nothing stored at all, then the names stored as keys.
		const stored: Record<string, string>[] = [
			{},
			{ [TOKENS]: text(NAMES.map((name): [string, unknown] => [name, "x"])) },
		];
		for (const initial of stored) {
			const { store, data, writes } = memory(initial);
			const before = { ...data };
			const hands = savedHandsOf(store);
			for (const name of NAMES) {
				expect(hands.token(name), name).toBeUndefined();
				expect(hands.heard(name, null), name).toBe("not held");
				expect(hands.heard(name, { record: mtt, updatedAt: 1 }), name).toBe(
					"not held",
				);
				hands.edited(name, mtt);
			}
			expect(hands.list()).toEqual([]);
			expect(writes).toEqual([]);
			expect(data).toEqual(before);
		}
	});

	it("stay keys when the tokens are written back, and set nothing on any object", () => {
		const junk = NAMES.map((name): [string, unknown] => [name, "x"]);
		const { store, data } = memory({
			[TOKENS]: text([...junk, [A, tokenOf(A)]]),
			[SUMMARIES]: text(NAMES.map((name): [string, unknown] => [name, good])),
		});
		const hands = savedHandsOf(store);
		// A save, an edit, an answer from the server and a delete: every write.
		hands.remember(B, tokenOf(B), cash);
		hands.edited(A, mtt);
		hands.heard(A, { record: mtt, updatedAt: 5 });
		hands.forget(B);
		// The tokens' key: what it held, as keys of its own, and the hand.
		const stored = JSON.parse(data[TOKENS]);
		expect(Object.keys(stored)).toEqual([...NAMES, A]);
		for (const name of NAMES) {
			expect(Object.hasOwn(stored, name), name).toBe(true);
			expect(stored[name], name).toBe("x");
		}
		// An older tab reads the same.
		expect(olderApp(store).readAll()[A]).toBe(tokenOf(A));
		// The summaries' key holds the hand's alone.
		expect(Object.keys(JSON.parse(data[SUMMARIES]))).toEqual([A]);
		expect(ids(store)).toEqual([A]);
		// No object got a member from any of it.
		const plain: Record<string, unknown> = {};
		expect(plain.title).toBeUndefined();
		expect(Object.getPrototypeOf(plain)).toBe(Object.prototype);
		expect(typeof plain.toString).toBe("function");
	});

	it("are stored as keys, and are no hands, even when given as a hand's id", () => {
		const { store, data } = memory();
		const hands = savedHandsOf(store);
		for (const name of NAMES) {
			expect(() => hands.remember(name, tokenOf(A), mtt)).not.toThrow();
			expect(() => hands.forget(name)).not.toThrow();
		}
		hands.remember("__proto__", tokenOf(A), mtt);
		expect(Object.keys(JSON.parse(data[TOKENS]))).toEqual(["__proto__"]);
		expect(hands.list()).toEqual([]);
		expect(hands.token("__proto__")).toBeUndefined();
	});
});

describe("the order of the list", () => {
	it("is newest first by the last save, then the hands with no date yet, the one saved last first", () => {
		const at = (savedAt: number): Summary => ({
			title: "t",
			detail: "",
			savedAt,
			checkedAt: 0,
		});
		// Ids of the form the server makes, each named for its place.
		const id = (name: string) => name.padEnd(16, "0");
		const tokens = JSON.stringify(
			Object.fromEntries(
				["old", "undated1", "new", "undated2", "middle"].map((name) => [
					id(name),
					name,
				]),
			),
		);
		const summaries = JSON.stringify({
			[id("old")]: at(100),
			[id("new")]: at(300),
			[id("middle")]: at(200),
		});
		expect(savedHandsIn(tokens, summaries).map((h) => h.publicId)).toEqual(
			["new", "middle", "old", "undated2", "undated1"].map(id),
		);
	});

	it("puts a hand at the top when it is saved again", () => {
		const { store, data } = memory();
		const hands = savedHandsOf(store);
		hands.remember(A, tokenOf(A), mtt);
		hands.remember(B, tokenOf(B), cash);
		// Two saves in the same millisecond: the one made last is first.
		const summaries = JSON.parse(data[SUMMARIES]);
		summaries[A].savedAt = summaries[B].savedAt = 1000;
		data[SUMMARIES] = JSON.stringify(summaries);
		expect(ids(store)).toEqual([B, A]);
		summaries[A].savedAt = 2000;
		data[SUMMARIES] = JSON.stringify(summaries);
		expect(ids(store)).toEqual([A, B]);
	});
});

describe("what the server says about a hand", () => {
	it("forgets a hand, token and words, only when the server says there is none", () => {
		const { store, data } = memory();
		let changes = 0;
		const hands = savedHandsOf(store, () => {
			changes += 1;
		});
		hands.remember(A, tokenOf(A), mtt);
		hands.remember(B, tokenOf(B), cash);
		changes = 0;
		expect(hands.heard(A, null)).toBe("gone");
		expect(changes).toBe(1);
		expect(JSON.parse(data[TOKENS])).toEqual({ [B]: tokenOf(B) });
		expect(Object.keys(JSON.parse(data[SUMMARIES]))).toEqual([B]);
	});

	it("keeps the summary of a hand the server has, dated by the server", () => {
		const { store } = memory({
			[TOKENS]: JSON.stringify({ [A]: tokenOf(A) }),
		});
		const hands = savedHandsOf(store);
		const before = Date.now();
		expect(hands.heard(A, { record: mtt, updatedAt: 1_700_000_000_000 })).toBe(
			"kept",
		);
		const [hand] = hands.list();
		expect(hand).toMatchObject({
			publicId: A,
			editToken: tokenOf(A),
			summary: {
				title: "$3.00+$3.00+$0.60 USD",
				cards: ["Ac", "Kd"],
				detail: "PokerStars · Level 16 · Blinds 250/500 · Ante 60 · 9 players",
				savedAt: 1_700_000_000_000,
			},
		});
		expect(hand.summary?.checkedAt).toBeGreaterThanOrEqual(before);
	});

	it("keeps nothing about a hand whose token isn't here", () => {
		const { store, writes } = memory();
		const hands = savedHandsOf(store);
		expect(hands.heard(A, { record: mtt, updatedAt: 1 })).toBe("not held");
		expect(hands.heard(A, null)).toBe("not held");
		hands.edited(A, mtt);
		expect(writes).toEqual([]);
	});

	it("leaves a hand as it is when its record is from a newer version of the app", () => {
		const { store, data } = memory();
		const hands = savedHandsOf(store);
		hands.remember(A, tokenOf(A), mtt);
		const before = { ...data };
		const later = { ...mtt, version: 3 } as unknown as HandRecord;
		expect(hands.heard(A, { record: later, updatedAt: 99 })).toBe("unreadable");
		expect(data).toEqual(before);
	});

	it("keeps the token when a record can't be summarized", () => {
		const { store } = memory();
		const hands = savedHandsOf(store);
		const broken = { version: 2 } as unknown as HandRecord;
		expect(() => hands.remember(A, tokenOf(A), broken)).not.toThrow();
		expect(hands.list()).toEqual([{ publicId: A, editToken: tokenOf(A) }]);
		expect(hands.heard(A, { record: broken, updatedAt: 1 })).toBe("unreadable");
		expect(hands.token(A)).toBe(tokenOf(A));
	});
});

describe("the content key of a saved hand (issue #164)", () => {
	it("is the same for the same record, whatever order its keys are in, and differs for another record", async () => {
		const key = await contentOf(mtt);
		expect(key).toMatch(/^[0-9a-f]{64}$/);
		const reordered = Object.fromEntries(
			Object.entries(mtt).reverse(),
		) as unknown as HandRecord;
		expect(await contentOf(reordered)).toBe(key);
		expect(await contentOf(structuredClone(mtt))).toBe(key);
		expect(await contentOf(cash)).not.toBe(key);
		// A record that differs anywhere, its original text included.
		const source = mtt.source;
		if (!source) throw new Error("The fixture has a source");
		const edited = {
			...mtt,
			source: { ...source, rawText: `${source.rawText} ` },
		};
		expect(await contentOf(edited)).not.toBe(key);
	});

	it("holds no hand number, tournament number or name in a form anyone can read", async () => {
		const { store, data } = memory();
		savedHandsOf(store).remember(A, tokenOf(A), mtt, await contentOf(mtt));
		const stored = data[SUMMARIES];
		expect(stored).toContain(await contentOf(mtt));
		for (const secret of [
			mtt.source?.originalHandId,
			mtt.tournament?.id,
			...mtt.seats.map((s) => s.name),
		])
			expect(stored).not.toContain(secret);
	});

	it("finds the hand this browser saved last with the same record, and only while it holds its token", async () => {
		const { store } = memory();
		const hands = savedHandsOf(store);
		const key = await contentOf(mtt);
		if (!key) throw new Error("No key");
		expect(hands.savedBefore(key)).toBeUndefined();
		hands.remember(A, tokenOf(A), mtt, key);
		hands.remember(B, tokenOf(B), cash, await contentOf(cash));
		expect(hands.savedBefore(key)).toBe(A);
		// A second copy, saved later, is the one offered.
		hands.remember(C, tokenOf(C), mtt, key);
		expect(hands.savedBefore(key)).toBe(C);
		hands.forget(C);
		expect(hands.savedBefore(key)).toBe(A);
		hands.forget(A);
		expect(hands.savedBefore(key)).toBeUndefined();
	});

	it("is kept when the server confirms the hand, and goes when the hand is edited", async () => {
		const { store } = memory();
		const hands = savedHandsOf(store);
		const key = await contentOf(mtt);
		if (!key) throw new Error("No key");
		hands.remember(A, tokenOf(A), mtt, key);
		expect(hands.heard(A, { record: mtt, updatedAt: 5 }, key)).toBe("kept");
		expect(hands.list()[0].summary?.content).toBe(key);
		expect(hands.savedBefore(key)).toBe(A);
		hands.edited(A, cash);
		expect(hands.list()[0].summary?.content).toBeUndefined();
		expect(hands.savedBefore(key)).toBeUndefined();
	});

	it("goes when the server gives another record, edited since in some way this browser didn't hear of", async () => {
		const { store } = memory();
		const hands = savedHandsOf(store);
		const key = await contentOf(mtt);
		if (!key) throw new Error("No key");
		hands.remember(A, tokenOf(A), mtt, key);
		// The server has `cash` now: saved over in another tab, or by an edit
		// whose answer was lost.
		expect(
			hands.heard(A, { record: cash, updatedAt: 5 }, await contentOf(cash)),
		).toBe("kept");
		expect(hands.list()[0].summary?.title).toBe(summarize(cash).title);
		expect(hands.list()[0].summary?.content).toBeUndefined();
		expect(hands.savedBefore(key)).toBeUndefined();
		// Nor is the key of the server's record taken on: that record was
		// never saved as it is from here.
		expect(hands.savedBefore((await contentOf(cash)) ?? "")).toBeUndefined();

		// A read with no key for its record (no `crypto.subtle`) keeps none.
		hands.remember(B, tokenOf(B), mtt, key);
		hands.heard(B, { record: mtt, updatedAt: 6 });
		expect(hands.savedBefore(key)).toBeUndefined();
	});

	it("is dropped when it isn't a key, and the hand is listed all the same", async () => {
		const key = await contentOf(mtt);
		const summary = (content: unknown) =>
			JSON.stringify({
				[A]: { title: "Hand", detail: "", savedAt: 1, checkedAt: 1, content },
			});
		for (const content of [42, "", "abc", `${key}0`, key?.toUpperCase()]) {
			const [hand] = savedHandsIn(
				JSON.stringify({ [A]: tokenOf(A) }),
				summary(content),
			);
			expect(hand.summary).toEqual({
				title: "Hand",
				detail: "",
				savedAt: 1,
				checkedAt: 1,
			});
		}
	});

	it("leaves an older summary without it listed, and never matched", async () => {
		const key = await contentOf(mtt);
		if (!key) throw new Error("No key");
		const older: Summary = {
			...summarize(mtt),
			savedAt: 10,
			checkedAt: 10,
		};
		const { store } = memory({
			[TOKENS]: JSON.stringify({ [A]: tokenOf(A) }),
			[SUMMARIES]: JSON.stringify({ [A]: older }),
		});
		const hands = savedHandsOf(store);
		expect(hands.list()).toEqual([
			{ publicId: A, editToken: tokenOf(A), summary: older },
		]);
		expect(hands.savedBefore(key)).toBeUndefined();
	});

	it("is lost, harmlessly, when a tab of the app before it writes the summaries back", async () => {
		const key = await contentOf(mtt);
		if (!key) throw new Error("No key");
		const { store, data } = memory();
		savedHandsOf(store).remember(A, tokenOf(A), mtt, key);
		// The app before this change keeps a summary's known fields only: its
		// `asSummary` builds each one from them, and every write of the key
		// writes back what it read.
		const known = Object.fromEntries(
			Object.entries(JSON.parse(data[SUMMARIES])).map(([id, value]) => {
				const { title, cards, detail, savedAt, checkedAt } = value as Summary;
				return [id, { title, cards, detail, savedAt, checkedAt }];
			}),
		);
		store.setItem(SUMMARIES, JSON.stringify(known));
		const hands = savedHandsOf(store);
		expect(hands.list()).toEqual([
			{
				publicId: A,
				editToken: tokenOf(A),
				summary: known[A],
			},
		]);
		expect(hands.savedBefore(key)).toBeUndefined();
	});
});

describe("a row's words", () => {
	it("are the stakes for a cash hand and the tournament's name for a tournament hand, with the hero's cards", () => {
		expect(summarize(cash)).toEqual({
			title: "$0.02/$0.05 cash game",
			cards: ["Qh", "Jh"],
			detail: "PokerStars · 5 players",
		});
		expect(summarize(mtt)).toEqual({
			title: "$3.00+$3.00+$0.60 USD",
			cards: ["Ac", "Kd"],
			detail: "PokerStars · Level 16 · Blinds 250/500 · Ante 60 · 9 players",
		});
	});

	it('say "Tournament hand" for a tournament with no name, and cut a long one', () => {
		const unnamed = { ...mtt, tournament: { ...mtt.tournament, name: "  " } };
		expect(summarize(unnamed as HandRecord).title).toBe("Tournament hand");
		const long = {
			...mtt,
			tournament: { ...mtt.tournament, name: "n".repeat(300) },
		};
		expect(summarize(long as HandRecord).title).toHaveLength(80);
	});

	it("have no cards for a hand with no hero, or a hero whose cards aren't known", () => {
		const { heroSeat: _hero, ...nobody } = cash;
		expect(summarize(nobody as HandRecord).cards).toBeUndefined();
		const unseen = {
			...cash,
			seats: cash.seats.map(({ cards: _cards, ...seat }) => seat),
		};
		expect(summarize(unseen as HandRecord).cards).toBeUndefined();
	});

	it("hold no player's name, no hand number and no tournament number", () => {
		for (const record of [mtt, cash]) {
			const words = JSON.stringify(summarize(record));
			for (const seat of record.seats) expect(words).not.toContain(seat.name);
			expect(words).not.toContain(record.source?.originalHandId);
			if (record.tournament) expect(words).not.toContain(record.tournament.id);
			if (record.tableName) expect(words).not.toContain(record.tableName);
		}
		// The hero is named "Hero" in the tournament sample: the word is in no row.
		expect(mtt.seats.map((seat) => seat.name)).toContain("Hero");
	});
});
