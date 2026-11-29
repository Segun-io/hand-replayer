// Hands built in code for the tests that ask whether everything drawn has
// room: the most a table has to hold, for any number of seats. The names are
// made up.
import type { Action, Card, HandRecord, Street } from "@hand-replayer/engine";

/** Longer than any plate has room for, some of them all wide letters. */
const NAMES = [
	"Maximiliano_Wojciechowski",
	"WWWWMMMMWWWWMMMMWWWW",
	"Bartholomew-Featherstone",
	"xX_QuietRiverRunner_Xx",
	"Oluwaseun.Adebayo-Clarke",
	"TheLongestNameAtTheTable",
	"Annelise_van_der_Heijden",
	"mmmmmmmmmmmmmmmmmmmmmm",
	"Hyacinth_Bouquet_OfKent",
];
const HANDS: [Card, Card][] = [
	["As", "Ah"],
	["Ks", "Kh"],
	["Ac", "Kd"],
	["Qs", "Qh"],
	["Js", "Jh"],
	["Ts", "Th"],
	["9s", "9h"],
	["8s", "8h"],
	["7s", "7c"],
];
const NOTE =
	"Everyone has a bet in front of them and the short stack is all in for less, so there is a side pot to keep track of. I think about what each player can hold here, and whether the price is right, before the chips go in.";

/** 100.4 big blinds, and the small blind's short stack of 30. */
const STACK = 20080;
const SHORT = 6000;

/**
 * A cash hand at $1/$2 for `seats` players (2 to 9) that puts as much on the
 * table as a hand can: every name too long for its plate, stacks of 100.4
 * big blinds, a bet in front of every seat, and everyone but one player all
 * in on `allIn`, the small blind for less, so there is a side pot (from four
 * seats). The big blind folds to the all-in and shows, so its cards stay on
 * its plate, muted, over a `FOLD` tag; every other hand is turned over at
 * the showdown except the last seat's, which is mucked. With `twice` the
 * rest of the board is run twice. The all-in has a long note.
 *
 * The hero has the button on seat 1, at the bottom of the table; pass
 * `button` to give it to another seat, whose plate then has it on the corner
 * its tag hangs from when it sits along the top.
 */
export function crowdedHand(
	seats: number,
	allIn: Street & ("preflop" | "flop" | "turn"),
	twice: boolean,
	button = 1,
): HandRecord {
	const on = (street: Street) => ({
		fold: (seat: number): Action => ({ seat, street, type: "fold" }),
		check: (seat: number): Action => ({ seat, street, type: "check" }),
		call: (seat: number, amount: number): Action => ({
			seat,
			street,
			type: "call",
			amount,
		}),
		bet: (seat: number, amount: number): Action => ({
			seat,
			street,
			type: "bet",
			amount,
		}),
		raise: (seat: number, amount: number): Action => ({
			seat,
			street,
			type: "raise",
			amount,
		}),
	});
	// Seats by their place after the button: 0 is the button itself.
	const at = (place: number) => ((button - 1 + place) % seats) + 1;
	const [sb, bb] = seats === 2 ? [at(0), at(1)] : [at(1), at(2)];
	const folder = seats >= 3 ? bb : null;
	const short = seats >= 4 ? sb : null;
	const mucker = seats >= 4 ? at(seats - 1) : null;
	const stackOf = (seat: number) => (seat === short ? SHORT : STACK);
	const post = (seat: number, kind: "sb" | "bb", amount: number): Action => ({
		seat,
		street: "preflop",
		type: "post",
		kind,
		amount,
	});
	const posted = (seat: number) => (seat === sb ? 100 : seat === bb ? 200 : 0);
	const actions: Action[] = [post(sb, "sb", 100), post(bb, "bb", 200)];
	const pre = on("preflop");
	// Before the flop the first to act is the seat after the big blind (the
	// button, heads-up); after it, the seat after the button.
	const first = seats === 2 ? 0 : 3;
	const preflop = Array.from({ length: seats }, (_, i) => at(first + i));
	const later = Array.from({ length: seats }, (_, i) => at(1 + i));
	let shove = 0;
	if (allIn === "preflop") {
		for (const [i, seat] of preflop.entries()) {
			if (i === 0) {
				shove = actions.length;
				actions.push(pre.raise(seat, STACK));
			} else if (seat === folder) actions.push(pre.fold(seat));
			else actions.push(pre.call(seat, stackOf(seat) - posted(seat)));
		}
	} else {
		for (const [i, seat] of preflop.entries())
			actions.push(
				i === 0 ? pre.raise(seat, 600) : pre.call(seat, 600 - posted(seat)),
			);
		if (allIn === "turn")
			for (const seat of later) actions.push(on("flop").check(seat));
		const street = on(allIn);
		// The small blind is first: it bets its short stack, and the next player
		// still in raises all in; with fewer than four seats it has a full
		// stack and its bet is the all-in.
		const behind = STACK - 600;
		for (const [i, seat] of later.entries()) {
			if (i === 0) {
				shove = actions.length;
				actions.push(street.bet(seat, stackOf(seat) - 600));
			} else if (seat === folder) actions.push(street.fold(seat));
			else if (short && i === 2) {
				shove = actions.length;
				actions.push(street.raise(seat, behind));
			} else actions.push(street.call(seat, behind));
		}
	}
	const flop: [Card, Card, Card] = ["Qd", "8c", "4s"];
	const second = {
		preflop: { flop: ["7h", "6s", "2d"], turn: "Td", river: "5d" },
		flop: { flop, turn: "9d", river: "2c" },
		turn: { flop, turn: "3h", river: "5c" },
	} as const;
	return {
		version: 2,
		schemaVersion: 2,
		game: "NLHE",
		tableSize: seats,
		sb: 100,
		bb: 200,
		ante: 0,
		anteType: "none",
		currency: "USD",
		seats: Array.from({ length: seats }, (_, i) => ({
			seat: i + 1,
			name: NAMES[i],
			stack: stackOf(i + 1),
			...((i === 0 || i + 1 === mucker) && { cards: HANDS[i] }),
		})),
		buttonSeat: button,
		heroSeat: 1,
		actions,
		board: { flop, turn: "3h", river: "Jc" },
		...(twice && {
			secondBoard: {
				...second[allIn],
				flop: [...second[allIn].flop] as [Card, Card, Card],
			},
		}),
		showdown: Array.from({ length: seats }, (_, i) => i + 1).map((seat) =>
			seat === mucker
				? { seat, type: "muck" as const }
				: { seat, type: "show" as const, cards: HANDS[seat - 1] },
		),
		rake: 0,
		notes: { [shove]: NOTE },
	};
}

/**
 * The hand the brief measures the pace of the table's motion by: an ordinary
 * six-handed cash hand at $1/$2 that goes to the river. Two players fold, the
 * cutoff raises, the button and the small blind fold and the big blind
 * calls; the big blind check-calls a bet on the flop, the turn and the
 * river, and both hands are shown. Four folds and eleven other actions, in
 * 21 steps. The hero is the cutoff.
 */
export const typicalHand: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 6,
	sb: 100,
	bb: 200,
	ante: 0,
	anteType: "none",
	currency: "USD",
	seats: ["Ada", "Bram", "Cleo", "Dov", "Edda", "Finn"].map((name, i) => ({
		seat: i + 1,
		name,
		stack: 20000,
		...(i === 2 && { cards: ["As", "Kd"] as [Card, Card] }),
	})),
	buttonSeat: 4,
	heroSeat: 3,
	actions: [
		{ seat: 5, street: "preflop", type: "post", kind: "sb", amount: 100 },
		{ seat: 6, street: "preflop", type: "post", kind: "bb", amount: 200 },
		{ seat: 1, street: "preflop", type: "fold" },
		{ seat: 2, street: "preflop", type: "fold" },
		{ seat: 3, street: "preflop", type: "raise", amount: 500 },
		{ seat: 4, street: "preflop", type: "fold" },
		{ seat: 5, street: "preflop", type: "fold" },
		{ seat: 6, street: "preflop", type: "call", amount: 300 },
		{ seat: 6, street: "flop", type: "check" },
		{ seat: 3, street: "flop", type: "bet", amount: 600 },
		{ seat: 6, street: "flop", type: "call", amount: 600 },
		{ seat: 6, street: "turn", type: "check" },
		{ seat: 3, street: "turn", type: "bet", amount: 1500 },
		{ seat: 6, street: "turn", type: "call", amount: 1500 },
		{ seat: 6, street: "river", type: "check" },
		{ seat: 3, street: "river", type: "bet", amount: 4000 },
		{ seat: 6, street: "river", type: "call", amount: 4000 },
	],
	board: { flop: ["Ah", "8c", "4s"], turn: "Td", river: "2c" },
	showdown: [
		{ seat: 3, type: "show", cards: ["As", "Kd"] },
		{ seat: 6, type: "show", cards: ["Ac", "Jc"] },
	],
	rake: 0,
};
