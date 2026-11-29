import { readFileSync } from "node:fs";
import { type HandRecord, parsePokerStars } from "@hand-replayer/engine";
import { describe, expect, it } from "vitest";
import {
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
		// Cards that aren't two cards are left out, not shown.
		for (const cards of [["As"], ["As", "Kd", "Qc"], ["Zz", "Kd"], "AsKd", 5])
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
});

describe("the order of the list", () => {
	it("is newest first by the last save, then the hands with no date yet, the one saved last first", () => {
		const at = (savedAt: number): Summary => ({
			title: "t",
			detail: "",
			savedAt,
			checkedAt: 0,
		});
		const tokens = JSON.stringify(
			Object.fromEntries(
				["old", "undated1", "new", "undated2", "middle"].map((id) => [id, id]),
			),
		);
		const summaries = JSON.stringify({
			old: at(100),
			new: at(300),
			middle: at(200),
		});
		expect(savedHandsIn(tokens, summaries).map((h) => h.publicId)).toEqual([
			"new",
			"middle",
			"old",
			"undated2",
			"undated1",
		]);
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
