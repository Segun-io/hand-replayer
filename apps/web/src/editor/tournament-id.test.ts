import {
	exportGGPoker,
	exportPokerStars,
	type HandRecord,
	parseGGPoker,
	parsePokerStars,
} from "@hand-replayer/engine";
import { afterEach, describe, expect, test, vi } from "vitest";
import { handTitle } from "../replayer/hand-text";
import {
	addAction,
	compile,
	type Draft,
	draftFromRecord,
	newDraft,
	type PlayAction,
	recordToSave,
	setAmount,
	setGame,
	setTournament,
} from "./model";
import { newTournamentId } from "./tournament-id";

// Issue #168: a new tournament gets an id of its own, so its hands export
// under one tournament number.

const FORM = /^9\d{9}$/;
type Tournament = NonNullable<HandRecord["tournament"]>;

/** The record the page saves for a draft, as "Save & share" sends it. */
const saved = (draft: Draft): HandRecord => {
	const { record, problems } = compile(draft);
	expect(problems).toEqual([]);
	return recordToSave(record as HandRecord);
};

/** A finished tournament hand: under the gun raises, and everyone folds. */
function played(raise = 300): Draft {
	let d = setTournament(
		setGame(newDraft(), "tournament"),
		"name",
		"Sunday Major",
	);
	d = addAction(d, {
		seat: 4,
		street: "preflop",
		type: "raise",
		amount: raise,
	});
	for (const seat of [5, 6, 7, 8, 1, 2, 3])
		d = addAction(d, { seat, street: "preflop", type: "fold" } as PlayAction);
	return d;
}

const EXPORTS = [
	{
		site: "PokerStars",
		write: exportPokerStars,
		read: parsePokerStars,
		number: /Tournament #(\d+),/,
	},
	{
		site: "GGPoker",
		write: exportGGPoker,
		read: parseGGPoker,
		number: /Tournament #(\d+),/,
	},
] as const;

afterEach(() => {
	vi.restoreAllMocks();
});

describe("a new tournament's id", () => {
	test("is 9 and nine random digits, in the draft from the start", () => {
		expect(newTournamentId()).toMatch(FORM);
		// A new hand holds one before it is a tournament, and keeps it
		// through cash and back; a cash record has no tournament.
		const d = newDraft();
		expect(d.tournament.id).toMatch(FORM);
		expect(compile(d).record?.tournament).toBeUndefined();
		const back = setGame(
			setGame(setGame(d, "tournament"), "cash"),
			"tournament",
		);
		expect(back.tournament.id).toBe(d.tournament.id);
		// Saved, the hand has it.
		expect(saved(back).tournament?.id).toBe(d.tournament.id);
	});

	test("two new drafts get different ids", () => {
		const ids = new Set(
			Array.from({ length: 200 }, () => newDraft().tournament.id),
		);
		expect(ids.size).toBe(200);
		for (const id of ids) expect(id).toMatch(FORM);
	});

	test("comes from the browser's random source, every nine digits as likely", () => {
		const draws = [4_000_000_000, 4_294_967_295, 3_999_999_999, 7];
		const random = vi
			.spyOn(crypto, "getRandomValues")
			.mockImplementation((array) => {
				(array as Uint32Array)[0] = draws.shift() ?? 0;
				return array;
			});
		// Draws of 4,000,000,000 and above are drawn again; the rest are
		// taken modulo 10^9 and written with their leading zeros.
		expect(newTournamentId()).toBe("9999999999");
		expect(random).toHaveBeenCalledTimes(3);
		expect(newTournamentId()).toBe("9000000007");
	});

	test("is the number both exports write, before and after an action is edited, and comes back on import", () => {
		// One hand, built once, then its raise changed from 300 to 400.
		const draft = played(300);
		const edited = saved(setAmount(draft, 0, 400));
		const id = saved(draft).tournament?.id as string;
		expect(id).toMatch(FORM);
		expect(edited.tournament?.id).toBe(id);

		for (const { site, write, read, number } of EXPORTS) {
			const unedited = write(saved(draft));
			const text = write(edited);
			expect(unedited, site).not.toBe(text);
			expect(number.exec(unedited)?.[1], site).toBe(id);
			expect(number.exec(text)?.[1], site).toBe(id);
			// Round trip: the imported hand has the same tournament id.
			const { hands, errors } = read(text);
			expect(errors, site).toEqual([]);
			expect(hands[0]?.tournament?.id, site).toBe(id);
		}
	});

	test("is kept by an edit of the saved hand and by “Save as a new hand”", () => {
		const first = saved(played());
		const id = first.tournament?.id;
		// Opened in the editor and changed: "Save changes" and "Save as a new
		// hand" both send the record of the draft on the page, so the new hand
		// is in the same tournament.
		const changed = saved(setAmount(draftFromRecord(first), 0, 500));
		expect(changed.actions).toContainEqual(
			expect.objectContaining({ seat: 4, type: "raise", amount: 500 }),
		);
		expect(changed.tournament?.id).toBe(id);
		// Its own setup changed too: still the same tournament.
		const later = saved(setTournament(draftFromRecord(changed), "level", "3"));
		expect(later.tournament?.level).toBe(3);
		expect(later.tournament?.id).toBe(id);
	});

	test("a loaded hand's id is never changed, an empty one included", () => {
		const made = saved(played());
		const old: HandRecord = {
			...made,
			tournament: { ...(made.tournament as Tournament), id: "" },
		};
		const edited = saved(setAmount(draftFromRecord(old), 0, 500));
		expect(edited.tournament?.id).toBe("");
		// And through cash and back.
		const d = draftFromRecord(old);
		const back = setGame(setGame(d, "cash"), "tournament");
		expect(saved(back).tournament?.id).toBe("");
	});

	test("is never shown: a hand built in the editor is titled by its name", () => {
		const record = saved(played());
		expect(handTitle(record).title).toBe("Sunday Major");
		expect(
			handTitle({
				...record,
				tournament: { ...(record.tournament as Tournament), name: "" },
			}).title,
		).toBe("Tournament hand");
		// An imported hand is titled by its site's tournament number.
		const imported = parsePokerStars(exportPokerStars(record)).hands[0];
		expect(handTitle(imported).title).toBe(
			`Tournament #${record.tournament?.id}`,
		);
	});
});
