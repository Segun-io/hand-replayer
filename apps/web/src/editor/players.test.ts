import { readdirSync, readFileSync } from "node:fs";
import {
	contentKey,
	exportGGPoker,
	exportPokerStars,
	fingerprint,
	type HandRecord,
	parseGGPoker,
	parsePokerStars,
	replay,
	validate,
} from "@hand-replayer/engine";
import {
	buildTimeline,
	layoutFor,
	positionNames,
	render,
	sceneAt,
} from "@hand-replayer/table";
import { describe, expect, test } from "vitest";
import {
	addAction,
	addPlayer,
	anchorSeat,
	compile,
	type Draft,
	draftFromRecord,
	GHOST,
	inOrder,
	newDraft,
	type PlayAction,
	positionChoices,
	positionsFor,
	recordToSave,
	removePlayer,
	restorePosts,
	setButton,
	setCards,
	setField,
	setHero,
	setNote,
	setPosition,
	setSeat,
	setShowdown,
	setStackUnit,
	setStreet,
	setTableSize,
	tableOrder,
} from "./model";

// The Players section asks for the hero's position and for no seat number
// (issue #105; `docs/design/editor.md`, "Players: the hero's position, not
// seat numbers"). These tests are of the rule that works the seats and the
// button out, and of the promise that a loaded hand keeps its own.

const root = new URL("../../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const dir = (path: string) =>
	readdirSync(new URL(path, root))
		.filter((name) => name.endsWith(".txt"))
		.map((name) => `${path}/${name}`);

/** Every hand the repo has as text, imported. */
const imported: { name: string; record: HandRecord }[] = [
	...dir("docs/research/samples"),
	...dir("docs/research/gtow"),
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

/** The positions clockwise from the button, as the design's table has them. */
const POSITIONS: Record<number, string[]> = {
	2: ["SB", "BB"],
	3: ["BTN", "SB", "BB"],
	4: ["BTN", "SB", "BB", "CO"],
	5: ["BTN", "SB", "BB", "UTG", "CO"],
	6: ["BTN", "SB", "BB", "UTG", "HJ", "CO"],
	7: ["BTN", "SB", "BB", "UTG", "LJ", "HJ", "CO"],
	8: ["BTN", "SB", "BB", "UTG", "UTG+1", "LJ", "HJ", "CO"],
	9: ["BTN", "SB", "BB", "UTG", "UTG+1", "UTG+2", "LJ", "HJ", "CO"],
};
const COUNTS = [2, 3, 4, 5, 6, 7, 8, 9];
const CARDS = ["As", "Kd", "Qh", "Jc", "Ts", "9d", "8h", "7c", "6s"] as const;
const LOW = ["2s", "2d", "2h", "2c", "3s", "3d", "3h", "3c", "4s"] as const;

/**
 * A new hand as the form builds it: `size` seats at the table, `count`
 * players, each with a name, a stack and cards of their own.
 */
function table(count: number, size = count): Draft {
	let d = setStackUnit(setTableSize(newDraft(), size), "chips");
	while (d.seats.length > count)
		d = removePlayer(d, tableOrder(d).at(-1)?.seat as number);
	for (const [i, s] of tableOrder(d).entries()) {
		d = setSeat(d, s.seat, { name: `P${i + 1}`, stack: `${150 + i}` });
		d = setCards(d, s.seat, [CARDS[i], LOW[i]]);
	}
	return d;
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
	return addAction(draft, { seat, street, type, amount: chips } as PlayAction);
}

/** Everyone folds to the big blind. */
function foldedRound(draft: Draft): Draft {
	let d = draft;
	while (compile(d).next.kind === "act") d = act(d, "fold");
	return d;
}

/** Everyone calls and checks to a showdown, where all show. */
function toShowdown(draft: Draft): Draft {
	let d = draft;
	const streets = [
		["flop", ["Ah", "Kc", "5d"]],
		["turn", ["5h"]],
		["river", ["9c"]],
	] as const;
	for (let street = 0; ; street++) {
		for (let c = compile(d); c.next.kind === "act"; c = compile(d))
			d = act(
				d,
				c.next.legal.some((l) => l.type === "check") ? "check" : "call",
			);
		if (street === streets.length) break;
		d = setStreet(d, streets[street][0], streets[street][1]);
	}
	for (const s of d.seats) d = setShowdown(d, s.seat, "show");
	return d;
}

const PLAYED_AT = "2026-11-29T12:00:00.000Z";
const PARSERS = { pokerstars: parsePokerStars, ggpoker: parseGGPoker };
/** The exporters the replay's "Export text" writes with. */
const EXPORTERS = { pokerstars: exportPokerStars, ggpoker: exportGGPoker };

/** The record exported in `format` and imported again. */
function roundTrip(record: HandRecord, format: keyof typeof PARSERS) {
	const text = EXPORTERS[format](record, { playedAt: PLAYED_AT });
	const { hands, errors } = PARSERS[format](text);
	expect(errors).toEqual([]);
	expect(hands).toHaveLength(1);
	return hands[0];
}

/**
 * A record without what an import adds: where the hand came from, the
 * table's name, which an export has to write and the editor doesn't ask for,
 * and the five parts of a rake of nothing, which GGPoker's text always lists.
 */
function played(record: HandRecord) {
	const { source: _s, tableName: _t, deductions, ...rest } = record;
	return deductions?.some((d) => d.amount > 0) ? { ...rest, deductions } : rest;
}

/** The hand as played, by the engine's own key, whatever the table is called. */
const key = (record: HandRecord) =>
	contentKey({ ...record, tableName: undefined });

describe("the positions on offer", () => {
	test.each(COUNTS)("%i players have the table's own names", (count) => {
		expect(positionsFor(count)).toEqual(POSITIONS[count]);
		// The select lists them in the order they act before the flop.
		const values = positionChoices(count).map((c) => c.value);
		expect([...values].sort()).toEqual([...POSITIONS[count]].sort());
		expect(values.slice(-2)).toEqual(["SB", "BB"]);
		expect(values[0]).toBe(
			count === 2 ? "SB" : count === 3 ? "BTN" : count === 4 ? "CO" : "UTG",
		);
	});

	test("heads-up the button is the small blind, and says so", () => {
		expect(positionChoices(2)).toEqual([
			{ value: "SB", label: "SB (button)" },
			{ value: "BB", label: "BB" },
		]);
	});
});

describe("a hand built from the hero's position", () => {
	const cases = COUNTS.flatMap((count) =>
		POSITIONS[count].flatMap((position, places) =>
			(count === 9 ? [9] : [count, 9]).map((size) => ({
				count,
				position,
				places,
				size,
			})),
		),
	);

	test.each(cases)(
		"$count players at a table of $size, the hero $position: every player has the position shown",
		({ count, position, places, size }) => {
			const before = table(count, size);
			const d = setPosition(before, position);
			// Seated in order: the hero in seat 1, the others clockwise.
			expect(d.seats.map((s) => s.seat)).toEqual(
				Array.from({ length: count }, (_, i) => i + 1),
			);
			expect(d.heroSeat).toBe(1);
			expect(d.tableSize).toBe(size);
			// The button is `places` players before the hero.
			expect(d.buttonSeat).toBe(((count - places) % count) + 1);
			// Only the button moved: every name, stack and card is where it was.
			expect(d.seats).toEqual(before.seats);
			expect(d).toEqual({ ...before, buttonSeat: d.buttonSeat });
			const c = compile(d);
			expect(c.problems).toEqual([]);
			const base = c.base as HandRecord;
			expect(validate(base)).toEqual([]);
			// Each player's position is the one the form shows, and it is the
			// table's own name for that seat.
			const names = POSITIONS[count];
			for (const [i, s] of tableOrder(d).entries())
				expect(c.positions[s.seat], `row ${i + 1}`).toBe(
					names[(places + i) % count],
				);
			expect(c.positions).toEqual(positionNames(base));
			// The forced posts follow the inferred seats.
			const posted = (kind: string) =>
				base.actions.find((a) => a.type === "post" && a.kind === kind)?.seat;
			expect(c.positions[posted("sb") as number]).toBe("SB");
			expect(c.positions[posted("bb") as number]).toBe("BB");
		},
	);

	test.each(COUNTS)(
		"%i players: changing the hero's position moves the button, and no name, stack or card",
		(count) => {
			let d = table(count);
			const { seats, heroSeat } = d;
			for (const position of [...POSITIONS[count], ...POSITIONS[count]]) {
				d = setPosition(d, position);
				expect(d.seats).toBe(seats);
				expect(d.heroSeat).toBe(heroSeat);
				expect(compile(d).positions[1]).toBe(position);
			}
			// The position it has already changes nothing at all.
			expect(setPosition(d, compile(d).positions[1])).toBe(d);
		},
	);

	test("the design's worked examples", () => {
		const seated = (d: Draft) => {
			const c = compile(d);
			return {
				button: d.buttonSeat,
				seats: d.seats.map((s) => `${s.seat} ${c.positions[s.seat]}`),
			};
		};
		expect(seated(setPosition(table(2), "SB"))).toEqual({
			button: 1,
			seats: ["1 SB", "2 BB"],
		});
		expect(seated(setPosition(table(2), "BB"))).toEqual({
			button: 2,
			seats: ["1 BB", "2 SB"],
		});
		expect(seated(setPosition(table(6), "CO"))).toEqual({
			button: 2,
			seats: ["1 CO", "2 BTN", "3 SB", "4 BB", "5 UTG", "6 HJ"],
		});
		expect(seated(setPosition(table(9), "UTG+1"))).toEqual({
			button: 6,
			seats: [
				"1 UTG+1",
				"2 UTG+2",
				"3 LJ",
				"4 HJ",
				"5 CO",
				"6 BTN",
				"7 SB",
				"8 BB",
				"9 UTG",
			],
		});
		// A table of nine with five players: seats 6 to 9 are empty.
		const five = setPosition(table(5, 9), "BB");
		expect(seated(five)).toEqual({
			button: 4,
			seats: ["1 BB", "2 UTG", "3 CO", "4 BTN", "5 SB"],
		});
		for (const write of [exportPokerStars, exportGGPoker]) {
			const text = write(compile(foldedRound(five)).record as HandRecord, {
				playedAt: PLAYED_AT,
			});
			expect(text).toContain("9-max Seat #4 is the button");
			expect(text).toMatch(/^Seat 5: P5 /m);
			expect(text).not.toMatch(/^Seat 6: /m);
		}
	});

	test("exported as PokerStars and as GGPoker text, it imports back to the same record", {
		timeout: 60_000,
	}, () => {
		let hands = 0;
		for (const { count, position, size } of cases) {
			const d = setPosition(table(count, size), position);
			// A hand that ends before the flop, in which only the hero's cards
			// are known, and one that goes to a showdown where everyone shows.
			// (Cards nobody showed are in no hand history: see the next test.)
			let folded = foldedRound(d);
			for (const s of folded.seats)
				if (s.seat !== folded.heroSeat) folded = setCards(folded, s.seat, null);
			// The showdown once for each number of players and position: the
			// table's size changes nothing in it.
			for (const hand of size === count ? [folded, toShowdown(d)] : [folded]) {
				const c = compile(hand);
				expect(c.problems, `${count} ${position}`).toEqual([]);
				const record = c.record as HandRecord;
				expect(validate(record)).toEqual([]);
				expect(() => replay(record)).not.toThrow();
				expect(buildTimeline(record).outcome.kind).toBe("awarded");
				for (const format of ["pokerstars", "ggpoker"] as const) {
					const back = roundTrip(record, format);
					expect(played(back), `${count} ${position} ${format}`).toEqual(
						played(record),
					);
					expect(key(back)).toBe(key(record));
					hands++;
				}
			}
		}
		// 44 positions over 2 to 9 players, each at a table of its own size
		// and, below nine players, at a table of nine: 79 hands folded round
		// and 44 shown down, in two formats.
		expect(hands).toBe((79 + 44) * 2);
	});

	test("cards nobody showed are not in the text, and the hand as played is the same", () => {
		const record = compile(foldedRound(setPosition(table(6), "CO")))
			.record as HandRecord;
		expect(record.seats.every((s) => s.cards)).toBe(true);
		for (const format of ["pokerstars", "ggpoker"] as const) {
			const back = roundTrip(record, format);
			expect(back.seats.filter((s) => s.cards).map((s) => s.seat)).toEqual([1]);
			expect(played(back)).toEqual({
				...played(record),
				seats: record.seats.map(({ cards, ...s }) =>
					s.seat === 1 ? { ...s, cards } : s,
				),
			});
			expect(key(back)).toBe(key(record));
		}
	});

	test("a tournament hand built this way imports back too", {
		timeout: 60_000,
	}, () => {
		for (const count of [2, 6, 9]) {
			let d = table(count);
			d = { ...d, game: "tournament" };
			d = setField(setField(d, "sb", "1"), "bb", "2");
			d = setField(setField(d, "anteType", "bb"), "ante", "2");
			for (const position of POSITIONS[count]) {
				const record = compile(toShowdown(setPosition(d, position)))
					.record as HandRecord;
				expect(validate(record)).toEqual([]);
				for (const format of ["pokerstars", "ggpoker"] as const) {
					const back = roundTrip(record, format);
					const { tournament: _a, ...rest } = played(back);
					const { tournament: _b, ...built } = played(record);
					// A tournament's id and name are written by the exporter.
					expect(rest, `${count} ${position} ${format}`).toEqual(built);
				}
			}
		}
	});
});

describe("the table draws the hero at the bottom centre", () => {
	/** A 2D context that writes down every text it is asked to draw. */
	function recorder() {
		const texts: { text: string; x: number; y: number }[] = [];
		let font = "";
		const ctx = new Proxy(
			{},
			{
				get(_, name: string) {
					if (name === "letterSpacing") return "0px";
					if (name === "measureText")
						return (text: string) => {
							const size = Number(/(\d+(\.\d+)?)px/.exec(font)?.[1] ?? 10);
							return { width: text.length * size * 0.45 };
						};
					if (name === "fillText")
						return (text: string, x: number, y: number) => {
							texts.push({ text, x, y });
						};
					return () => {};
				},
				set(_, name: string, value: unknown) {
					if (name === "font") font = String(value);
					return true;
				},
				has: () => true,
			},
		) as unknown as Parameters<typeof render>[0];
		return { ctx, texts };
	}
	const options = { width: 1200, height: 800 };

	test.each(COUNTS)(
		"%i players, every hero position: the hero below, the dealer button on the BTN",
		(count) => {
			for (const [places, position] of POSITIONS[count].entries()) {
				const d = setPosition(table(count), position);
				const record = compile(d).base as HandRecord;
				const scene = sceneAt(buildTimeline(record), 0);
				const layout = layoutFor(scene, options);
				const { ctx, texts } = recorder();
				render(ctx, scene, options);
				const inside = (
					t: { x: number; y: number },
					r: { x: number; y: number; w: number; h: number },
				) => t.x >= r.x && t.x <= r.x + r.w && t.y >= r.y && t.y <= r.y + r.h;
				// The first slot is the bottom centre: the lowest plate, in the
				// middle of the canvas.
				const [bottom, ...others] = layout.seats;
				expect(bottom.plate.x + bottom.plate.w / 2).toBeCloseTo(600, 0);
				for (const slot of others)
					expect(slot.plate.y).toBeLessThan(bottom.plate.y);
				// The hero's name is drawn on it, and nobody else's.
				const names = texts.filter((t) => /^P\d$/.test(t.text));
				expect(names.map((t) => t.text).sort()).toEqual(
					d.seats.map((s) => s.name).sort(),
				);
				expect(
					names.filter((t) => inside(t, bottom.plate)).map((t) => t.text),
				).toEqual(["P1"]);
				// Each player after the hero is on the next slot clockwise.
				for (const [i, s] of tableOrder(d).entries()) {
					const name = names.find((t) => t.text === s.name);
					expect(name && inside(name, layout.seats[i].plate), s.name).toBe(
						true,
					);
				}
				// The dealer button is beside the player on the button.
				const dealer = texts.filter((t) => t.text === "D");
				expect(dealer).toHaveLength(1);
				const slot = (count - places) % count;
				const nearest = layout.seats
					.map((s, i) => ({
						i,
						far: Math.hypot(s.button.x - dealer[0].x, s.button.y - dealer[0].y),
					}))
					.sort((a, b) => a.far - b.far)[0];
				expect(nearest.i, position).toBe(slot);
				expect(nearest.far).toBeLessThan(layout.u);
				expect(compile(d).positions[tableOrder(d)[slot].seat]).toBe(
					count === 2 ? "SB" : "BTN",
				);
			}
		},
	);
});

describe("adding and removing players", () => {
	test("a hand built here stays seated in order, and the hero keeps their position", () => {
		for (const count of [3, 4, 5, 6, 7, 8, 9])
			for (const position of POSITIONS[count]) {
				const d = setPosition(table(count), position);
				for (const s of d.seats) {
					const without = removePlayer(d, s.seat);
					expect(inOrder(without)).toBe(true);
					expect(without.seats.map((p) => p.name)).toEqual(
						d.seats.filter((p) => p.seat !== s.seat).map((p) => p.name),
					);
					const c = compile(without);
					expect(c.problems).toEqual([]);
					// The hero is still the hero, in seat 1, and keeps the position
					// while the players left have one of that name.
					if (s.seat === 1) {
						expect(without.heroSeat).toBeNull();
						continue;
					}
					expect(without.heroSeat).toBe(1);
					if (POSITIONS[count - 1].includes(position))
						expect(c.positions[1], `${count} ${position} -${s.seat}`).toBe(
							position,
						);
				}
				// One more player is the last row, and the hero's position stays.
				if (count < 9) {
					const more = addPlayer({ ...d, tableSize: 9 });
					expect(more.seats.map((p) => p.seat).at(-1)).toBe(count + 1);
					expect(more.seats.slice(0, count)).toEqual(d.seats);
					expect(compile(more).positions[1]).toBe(
						count === 2 && position === "SB" ? "BTN" : position,
					);
				}
			}
	});

	test("a position the new number of players hasn't got: the button stays with its player", () => {
		// Six players, the hero in the hijack; five players have no hijack.
		const d = setPosition(table(6), "HJ");
		const button = d.seats.find((s) => s.seat === d.buttonSeat)?.name;
		const without = removePlayer(d, 2);
		expect(without.seats.find((s) => s.seat === without.buttonSeat)?.name).toBe(
			button,
		);
		// From the button: BTN, SB, BB, UTG, and the hero, who is the cutoff now.
		expect(compile(without).positions[1]).toBe("CO");
		// The player on the button leaves: it passes to the next player.
		const passed = removePlayer(d, d.buttonSeat);
		expect(passed.seats.find((s) => s.seat === passed.buttonSeat)?.name).toBe(
			tableOrder(d)[
				(tableOrder(d).findIndex((s) => s.seat === d.buttonSeat) + 1) % 6
			].name,
		);
	});

	test("heads-up, the hero on the button is on the button of three, and back", () => {
		const two = setPosition(table(2, 3), "SB");
		const three = addPlayer(two);
		expect(compile(three).positions[1]).toBe("BTN");
		expect(compile(removePlayer(three, 3)).positions[1]).toBe("SB");
		const blind = addPlayer(setPosition(table(2, 3), "BB"));
		expect(compile(blind).positions[1]).toBe("BB");
	});

	test("seats at the table: more seats bring players, fewer take the last rows", () => {
		let d = setPosition(table(6), "CO");
		d = setTableSize(d, 9);
		expect(d.seats.map((s) => s.seat)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
		expect(d.seats.slice(0, 6).map((s) => s.name)).toEqual(
			[1, 2, 3, 4, 5, 6].map((n) => `P${n}`),
		);
		expect(compile(d).positions[1]).toBe("CO");
		d = setTableSize(d, 4);
		expect(d.seats.map((s) => s.name)).toEqual(["P1", "P2", "P3", "P4"]);
		expect(d.heroSeat).toBe(1);
		expect(compile(d).positions[1]).toBe("CO");
		expect(compile(d).problems).toEqual([]);
		// With seats to spare, "Add player" fills the next one.
		const spare = addPlayer(setTableSize(table(3), 9));
		expect(inOrder(spare)).toBe(true);
	});

	test("with no hero the form asks for the button, which stays with its player", () => {
		let d = setHero(table(6), null);
		expect(anchorSeat(d)).toBe(1);
		d = setButton(d, 4);
		const on = (x: Draft) => x.seats.find((s) => s.seat === x.buttonSeat)?.name;
		expect(on(d)).toBe("P4");
		expect(on(removePlayer(d, 2))).toBe("P4");
		expect(on(addPlayer({ ...d, tableSize: 9 }))).toBe("P4");
		// The rows start from the lowest seat, which the table draws below.
		expect(tableOrder(d).map((s) => s.name)[0]).toBe("P1");
		// Another hero changes only who the hero is; the rows start from them.
		const other = setHero(d, 3);
		expect(other).toEqual({ ...d, heroSeat: 3 });
		expect(tableOrder(other).map((s) => s.name)).toEqual([
			"P3",
			"P4",
			"P5",
			"P6",
			"P1",
			"P2",
		]);
	});
});

describe("actions stay with their players", () => {
	test("a new position for the hero deletes nothing: what can't happen is a problem", () => {
		let d = setPosition(table(6), "BTN");
		d = act(d, "raise"); // under the gun
		d = act(d, "fold");
		const actions = d.actions;
		const moved = setPosition(d, "CO");
		expect(moved.actions).toBe(actions);
		const c = compile(moved);
		// The first to act is somebody else now.
		expect(c.problems).toEqual([
			{
				at: { tab: "actions", id: "action-0" },
				message: "It isn't this player's turn here.",
			},
		]);
		expect(c.applied).toBe(0);
		// And back: the hand is as it was.
		expect(setPosition(moved, "BTN")).toEqual(d);
		expect(compile(setPosition(moved, "BTN")).problems).toEqual([]);
	});

	test("a player who leaves keeps their actions, and a new player doesn't inherit them", () => {
		let d = setPosition(table(6, 9), "BTN");
		d = act(d, "fold"); // P4, under the gun
		d = act(d, "raise"); // P5
		const raiser = d.actions[1].seat;
		const folder = d.actions[0].seat;
		const without = removePlayer(d, folder);
		// The players after them moved down a seat, and so did their actions.
		expect(without.actions[1].seat).toBe(raiser - 1);
		expect(without.seats.find((s) => s.seat === raiser - 1)?.name).toBe("P5");
		// The one who left is under a number no seat has.
		expect(without.actions[0].seat).toBeGreaterThanOrEqual(GHOST);
		expect(without.kept.unseated?.[without.actions[0].seat].name).toBe("P4");
		expect(compile(without).problems).toEqual([
			{
				at: { tab: "actions", id: "action-0" },
				message: "This player is no longer at the table.",
			},
		]);
		const again = addPlayer(without);
		expect(again.actions).toEqual(without.actions);
		expect(compile(again).problems).toEqual(compile(without).problems);
	});
});

/** A built hand with gaps between its seats, as an imported one can have. */
function withGaps(): { built: HandRecord; gapped: HandRecord; to: number[] } {
	let d = setPosition(table(5), "CO");
	d = toShowdown(d);
	d = setNote(d, 0, "The first to act.");
	d = setNote(d, 7, "On the flop.");
	const built = compile(d).record as HandRecord;
	// Seats 1 to 5 as seats 5, 7, 9, 2 and 4 of a table of nine: the same
	// players in the same order round the table, the hero in seat 5.
	const to = [0, 5, 7, 9, 2, 4];
	const gapped: HandRecord = {
		...built,
		tableSize: 9,
		seats: built.seats
			.map((s) => ({ ...s, seat: to[s.seat] }))
			.sort((a, b) => a.seat - b.seat),
		buttonSeat: to[built.buttonSeat],
		heroSeat: to[built.heroSeat as number],
		actions: built.actions.map((a) => ({ ...a, seat: to[a.seat] })),
		showdown: built.showdown?.map((e) => ({ ...e, seat: to[e.seat] })),
	};
	expect(validate(gapped)).toEqual([]);
	return { built, gapped, to };
}

describe("a loaded hand keeps its own seats", () => {
	test("there are loaded hands with gaps, with no hero, and seated in order", () => {
		const drafts = imported.map(({ record }) => draftFromRecord(record));
		expect(imported.length).toBeGreaterThan(30);
		expect(drafts.some((d) => !inOrder(d))).toBe(true);
		expect(drafts.some((d) => inOrder(d))).toBe(true);
		expect(drafts.some((d) => d.heroSeat !== null && d.heroSeat !== 1)).toBe(
			true,
		);
	});

	/** The record as the editor spells it: seats in seat order. */
	const spelled = (record: HandRecord): HandRecord => ({
		...record,
		seats: [...record.seats].sort((a, b) => a.seat - b.seat),
	});

	test.each(imported)(
		"$name: opened and saved with nothing changed, it is the identical record",
		({ record }) => {
			const d = draftFromRecord(record);
			const c = compile(d);
			expect(c.problems).toEqual([]);
			const saved = recordToSave(c.record as HandRecord);
			expect(saved).toEqual(spelled(record));
			expect(fingerprint(saved)).toBe(fingerprint(record));
			expect(fingerprint(saved)).toBe(record.source?.fingerprint);
			// It is shown by position, the hero's row first.
			const rows = tableOrder(d);
			expect(rows[0].seat).toBe(
				record.heroSeat ?? Math.min(...rows.map((s) => s.seat)),
			);
			expect(rows.map((s) => s.seat).sort((a, b) => a - b)).toEqual(
				record.seats.map((s) => s.seat).sort((a, b) => a - b),
			);
			expect(c.positions).toEqual(positionNames(record));
		},
	);

	test.each(imported)(
		"$name: an edit that doesn't concern seats renumbers nothing",
		({ record }) => {
			const d = draftFromRecord(record);
			const before = compile(d).record as HandRecord;
			const first = d.seats[0].seat;
			const hero = d.seats.find((s) => s.seat === d.heroSeat);
			/** What names a seat, in the draft and in the record it compiles to. */
			const seating = (x: Draft) => ({
				seats: x.seats.map((s) => s.seat),
				button: x.buttonSeat,
				hero: x.heroSeat,
				size: x.tableSize,
				actions: x.actions.map((a) => a.seat),
				showdown: x.showdown.map((e) => e.seat),
			});
			const edits: [name: string, edit: (x: Draft) => Draft][] = [
				["a name", (x) => setSeat(x, first, { name: "Somebody else" })],
				[
					"a stack",
					(x) => setSeat(x, first, { stack: `${x.seats[0].stack}0` }),
				],
				["a note", (x) => setNote(x, 0, "A note on the first action.")],
				["stacks in big blinds", (x) => setStackUnit(x, "bb")],
				...(hero?.cards
					? ([
							[
								"the hero's cards, picked again",
								(x) => setCards(x, hero.seat, hero.cards),
							],
						] as [string, (x: Draft) => Draft][])
					: []),
				["the hero, chosen again", (x) => setHero(x, x.heroSeat)],
				[
					"the hero's position, chosen again",
					(x) => setPosition(x, compile(x).positions[anchorSeat(x)]),
				],
			];
			for (const [name, edit] of edits) {
				const edited = edit(d);
				expect(seating(edited), name).toEqual(seating(d));
				const after = compile(edited);
				// The hand as far as it can still happen has the same seats.
				const shown = after.shown ?? after.base;
				if (shown) {
					expect(
						shown.seats.map((s) => s.seat),
						name,
					).toEqual(before.seats.map((s) => s.seat));
					expect(shown.buttonSeat, name).toBe(before.buttonSeat);
					expect(shown.heroSeat, name).toBe(before.heroSeat);
					expect(shown.tableSize, name).toBe(before.tableSize);
				}
			}
			// A name and a note change nothing else in the record.
			const named = compile(setSeat(d, first, { name: "Somebody else" }))
				.record as HandRecord;
			expect(named).toEqual({
				...before,
				seats: before.seats.map((s) =>
					s.seat === first ? { ...s, name: "Somebody else" } : s,
				),
			});
			// A note is on an action and names no seat: the fingerprint stays.
			const noted = compile(setNote(d, 0, "A note.")).record as HandRecord;
			expect(fingerprint(noted)).toBe(fingerprint(record));
			expect({ ...noted, notes: before.notes }).toEqual(before);
			// What changes nothing in the record at all.
			for (const same of [
				setStackUnit(d, "bb"),
				setHero(d, d.heroSeat),
				setPosition(d, compile(d).positions[anchorSeat(d)]),
				setSeat(setSeat(d, first, { name: "x" }), first, {
					name: d.seats[0].name,
				}),
			])
				expect(compile(same).record).toEqual(before);
		},
	);

	test.each(imported)(
		"$name: the hero's position moves the button and no seat",
		({ record }) => {
			const d = draftFromRecord(record);
			const anchor = anchorSeat(d);
			for (const { value } of positionChoices(d.seats.length)) {
				const moved = setPosition(d, value);
				expect(moved.seats).toBe(d.seats);
				expect(moved.actions).toBe(d.actions);
				expect(moved.heroSeat).toBe(d.heroSeat);
				expect(moved.tableSize).toBe(d.tableSize);
				// The hero has the position asked for, as the hand is then played.
				const c = compile(moved);
				expect(c.positions[anchor], value).toBe(value);
			}
		},
	);

	test.each(imported)(
		"$name: a player added or removed moves nobody else, and the table can be put back",
		({ record }) => {
			const d = draftFromRecord(record);
			const before = compile(d).record;
			const ordered = inOrder(d);
			for (const s of d.seats) {
				if (d.seats.length === 2) continue;
				const without = removePlayer(d, s.seat);
				const others = d.seats.filter((p) => p.seat !== s.seat);
				// The others keep their seats, unless the hand is seated in order
				// and closes the gap; either way they keep their order.
				expect(without.seats.map((p) => p.name)).toEqual(
					others.map((p) => p.name),
				);
				if (!ordered)
					expect(without.seats.map((p) => p.seat)).toEqual(
						others.map((p) => p.seat),
					);
				else expect(inOrder(without)).toBe(true);
				// Everything is back exactly, whatever was renumbered.
				expect(compile(restorePosts(without)).record).toEqual(before);
				// A player added to the gap is a new player; putting the table
				// back gives the seat to the one the hand had.
				const filled = addPlayer(without);
				expect(compile(restorePosts(filled)).record).toEqual(before);
			}
			if (d.seats.length < d.tableSize) {
				const more = addPlayer(d);
				expect(more.seats.filter((p) => !d.seats.includes(p))).toHaveLength(1);
				for (const p of d.seats) expect(more.seats).toContain(p);
				expect(compile(restorePosts(more)).record).toEqual(before);
			}
		},
	);

	test.each(imported)(
		"$name: a table made smaller than a seat in use seats the players in order, and can be put back",
		({ record }) => {
			const d = draftFromRecord(record);
			const before = compile(d).record;
			const count = d.seats.length;
			const small = setTableSize(d, count);
			// Nobody leaves: there is a seat for everyone.
			expect(small.seats.map((s) => s.name)).toEqual(
				d.seats.map((s) => s.name),
			);
			expect(inOrder(small)).toBe(true);
			expect(small.tableSize).toBe(count);
			// A table that still has every seat in use renumbers nothing.
			const highest = Math.max(...d.seats.map((s) => s.seat));
			if (highest < d.tableSize)
				expect(setTableSize(d, highest).seats).toBe(d.seats);
			const c = compile(small);
			if (c.record) expect(validate(c.record)).toEqual([]);
			if (highest > count)
				// Put back, everyone is in the seat the hand had them in.
				expect(compile(restorePosts(small)).record).toEqual(before);
			// Nobody had to move: only the table's size changed.
			else expect(c.record).toEqual({ ...before, tableSize: count });
		},
	);

	test("renumbering follows the players: actions, posts, showdown, button, hero and notes", () => {
		const { built, gapped } = withGaps();
		const d = draftFromRecord(gapped);
		expect(compile(d).record).toEqual(gapped);
		expect(tableOrder(d).map((s) => s.name)).toEqual([
			"P1",
			"P2",
			"P3",
			"P4",
			"P5",
		]);
		// Six seats: seats 7 and 9 are gone, so the players are seated in
		// order: 2, 4, 5, 7, 9 become 1, 2, 3, 4, 5.
		const small = setTableSize(d, 6);
		expect(small.seats.map((s) => `${s.seat} ${s.name}`)).toEqual([
			"1 P4",
			"2 P5",
			"3 P1",
			"4 P2",
			"5 P3",
		]);
		const record = compile(small).record as HandRecord;
		expect(compile(small).problems).toEqual([]);
		// The same hand, every seat number moved with its player.
		const now: Record<number, number> = { 2: 1, 4: 2, 5: 3, 7: 4, 9: 5 };
		expect(record).toEqual({
			...gapped,
			tableSize: 6,
			seats: gapped.seats.map((s) => ({ ...s, seat: now[s.seat] })),
			buttonSeat: now[gapped.buttonSeat],
			heroSeat: now[gapped.heroSeat as number],
			actions: gapped.actions.map((a) => ({ ...a, seat: now[a.seat] })),
			showdown: gapped.showdown?.map((e) => ({ ...e, seat: now[e.seat] })),
		});
		expect(record.notes).toEqual(built.notes);
		// It replays to the same end, player for player.
		const end = (r: HandRecord) =>
			Object.fromEntries(
				(replay(r).at(-1)?.players ?? []).map((p) => [
					r.seats.find((s) => s.seat === p.seat)?.name,
					p.stack,
				]),
			);
		expect(end(record)).toEqual(end(built));
		expect(buildTimeline(record).outcome).toEqual(
			expect.objectContaining({ kind: "awarded" }),
		);
		// And the hero is still the first row, on the same position.
		expect(tableOrder(small).map((s) => s.name)).toEqual(
			tableOrder(d).map((s) => s.name),
		);
		expect(compile(small).positions[small.heroSeat as number]).toBe("CO");
	});

	test.each([
		"straddle_button",
		"straddle_cutoff",
		"straddle_big_blind",
		"restraddle",
	])(
		"%s: blinds posted another way stay as they were posted, by the same players, when seats are renumbered",
		(file) => {
			const record = imported.find(({ name }) => name.startsWith(file))?.record;
			if (!record) throw new Error(`No imported hand from ${file}`);
			expect(record.seats.map((s) => s.seat)).toEqual([1, 2, 3, 4, 5, 6]);
			// The same hand at a table of nine, with empty seats between its players.
			const to = [0, 1, 3, 4, 6, 7, 9];
			const gapped: HandRecord = {
				...record,
				tableSize: 9,
				seats: record.seats.map((s) => ({ ...s, seat: to[s.seat] })),
				buttonSeat: to[record.buttonSeat],
				heroSeat: to[record.heroSeat as number],
				actions: record.actions.map((a) => ({ ...a, seat: to[a.seat] })),
				showdown: record.showdown?.map((e) => ({ ...e, seat: to[e.seat] })),
			};
			expect(validate(gapped)).toEqual([]);
			const d = draftFromRecord(gapped);
			expect(compile(d).posts).toEqual({ kind: "kept" });
			expect(compile(d).record).toEqual(gapped);
			// Six seats: everyone moves down, and the hand is the one it was made
			// from, post for post, with its own posts still its own.
			const small = compile(setTableSize(d, 6));
			expect(small.posts).toEqual({ kind: "kept" });
			expect(small.problems).toEqual([]);
			expect(small.record).toEqual(record);
			expect(small.positions).toEqual(positionNames(record));
		},
	);

	test("a dead blind, with an empty seat between the players: the posts move with the players when the gap is closed", () => {
		const record = imported.find(({ name }) =>
			name.startsWith("dead_blind_sitting_out"),
		)?.record;
		if (!record) throw new Error("No hand with a dead blind");
		expect(record.seats.map((s) => s.seat)).toEqual([1, 2, 3, 4, 6]);
		const d = draftFromRecord(record);
		expect(compile(d).posts).toEqual({ kind: "kept" });
		// Five seats: the player in seat 6 moves to seat 5, with their posts.
		const small = compile(setTableSize(d, 5));
		expect(small.posts).toEqual({ kind: "kept" });
		expect(small.problems).toEqual([]);
		const now = (seat: number) => (seat === 6 ? 5 : seat);
		expect(small.record).toEqual({
			...record,
			tableSize: 5,
			seats: record.seats.map((s) => ({ ...s, seat: now(s.seat) })),
			buttonSeat: now(record.buttonSeat),
			heroSeat: now(record.heroSeat as number),
			actions: record.actions.map((a) => ({ ...a, seat: now(a.seat) })),
			...(record.showdown
				? {
						showdown: record.showdown.map((e) => ({
							...e,
							seat: now(e.seat),
						})),
					}
				: {}),
		});
		expect(compile(restorePosts(setTableSize(d, 5))).record).toEqual(record);
	});

	test("a button on an empty seat goes to the player before it when seats are renumbered, and nobody's position changes", () => {
		const { gapped } = withGaps();
		// The button on seat 8, which is empty, between the button's player in
		// seat 7 and the small blind in seat 9: the same hand, with a dead button.
		const dead: HandRecord = { ...gapped, buttonSeat: 8 };
		expect(validate(dead)).toEqual([]);
		const d = draftFromRecord(dead);
		expect(compile(d).record).toEqual(dead);
		const byName = (x: Draft) => {
			const c = compile(x);
			return Object.fromEntries(
				x.seats.map((s) => [s.name, c.positions[s.seat]]),
			);
		};
		const before = byName(d);
		expect(before).toEqual({
			P1: "CO",
			P2: "BTN",
			P3: "SB",
			P4: "BB",
			P5: "UTG",
		});
		// Six seats: the players move down, and the button is on P2, who was
		// the last before it.
		const small = setTableSize(d, 6);
		expect(small.seats.find((s) => s.seat === small.buttonSeat)?.name).toBe(
			"P2",
		);
		expect(byName(small)).toEqual(before);
		expect(compile(small).problems).toEqual([]);
		expect(validate(compile(small).record as HandRecord)).toEqual([]);
		// The table as it was, dead button and all.
		expect(compile(restorePosts(small)).record).toEqual(dead);
		// A table that only loses the button's empty seat: nobody is renumbered.
		const inOrderDead: HandRecord = {
			...(compile(setTableSize(draftFromRecord(gapped), 5))
				.record as HandRecord),
			tableSize: 9,
		};
		// Its button is on seat 4's player; put it on the empty seat after them.
		const last = draftFromRecord({
			...inOrderDead,
			buttonSeat: 9,
			// Seat 5 is the last player, so seat 9 is between them and seat 1.
		});
		const lastSmall = setTableSize(last, 6);
		expect(lastSmall.seats).toBe(last.seats);
		expect(lastSmall.buttonSeat).toBe(5);
		expect(lastSmall.tableSize).toBe(6);
	});

	test("a hand with gaps: a new player takes the nearest empty seat to the hero's right", () => {
		const { gapped } = withGaps();
		const d = draftFromRecord(gapped);
		// Players in 2, 4, 5 (the hero), 7 and 9. Going round from the hero's
		// right, seat 4 has the hero after it; seat 2 has seat 3, which is empty.
		const more = addPlayer(d);
		expect(more.seats.map((s) => s.seat)).toEqual([2, 3, 4, 5, 7, 9]);
		expect(tableOrder(more).map((s) => s.name)).toEqual([
			"P1",
			"P2",
			"P3",
			"P4",
			"Player 6",
			"P5",
		]);
		// The hero keeps the cutoff: the button is still on the next player.
		expect(compile(more).positions[5]).toBe("CO");
	});
});
