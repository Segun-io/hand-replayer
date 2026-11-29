import type { Action, HandRecord, Street } from "@hand-replayer/engine";

/**
 * Hands written directly as records, for the dev route, the unit tests and
 * the screenshot tests. They don't come from a parser, so they don't change
 * when the parsers do.
 */

type PostKind = Extract<Action, { type: "post" }>["kind"];
const post = (seat: number, kind: PostKind, amount: number): Action => ({
	seat,
	street: "preflop",
	type: "post",
	kind,
	amount,
});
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
const pre = on("preflop");
const flop = on("flop");
const turn = on("turn");
const river = on("river");

/**
 * Six-handed tournament hand with a big blind ante. The big blind check-calls
 * the flop with a set and shoves the turn; the hero turns a smaller set and
 * gets it in against aces. The big blind wins the main pot and the hero the
 * side pot.
 */
export const sidePotShowdown: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 6,
	sb: 500,
	bb: 1000,
	ante: 1000,
	anteType: "bb",
	currency: "chips",
	seats: [
		{ seat: 1, name: "Marlow", stack: 42300 },
		{ seat: 2, name: "quietstorm", stack: 18750 },
		{ seat: 3, name: "Ines_R", stack: 61200 },
		{ seat: 4, name: "NightOwl88", stack: 55400, cards: ["7s", "7c"] },
		{ seat: 5, name: "db_cooper", stack: 24900 },
		{ seat: 6, name: "Okonkwo", stack: 14300 },
	],
	buttonSeat: 4,
	heroSeat: 4,
	actions: [
		post(5, "sb", 500),
		post(6, "bb", 1000),
		post(6, "ante", 1000),
		pre.fold(1),
		pre.fold(2),
		pre.raise(3, 2200),
		pre.call(4, 2200),
		pre.fold(5),
		pre.call(6, 1200),
		flop.check(6),
		flop.bet(3, 3600),
		flop.call(4, 3600),
		flop.call(6, 3600),
		turn.bet(6, 7500),
		turn.raise(3, 21000),
		turn.raise(4, 49600),
		turn.call(3, 28600),
	],
	board: { flop: ["Kh", "9s", "4s"], turn: "7d", river: "2c" },
	showdown: [
		{ seat: 6, type: "show", cards: ["9c", "9d"] },
		{ seat: 3, type: "show", cards: ["Ad", "Ac"] },
		{ seat: 4, type: "show", cards: ["7s", "7c"] },
	],
	rake: 0,
	tournament: {
		id: "3491207755",
		name: "Sunday Deepstack",
		buyIn: 5500,
		level: 12,
		playersLeft: 84,
		payouts: [],
	},
	notes: {
		6: "55 BB deep on the button with sevens. I flat to keep the blinds in.",
		15: "The turn gives me a set. A raise over the short stack's shove looks like an overpair isolating, so I get it in.",
	},
};

/**
 * Heads-up cash hand at $1/$2 that ends on the turn without a showdown: the
 * button bets, the big blind folds, and the uncalled bet goes back. Rake is
 * taken from the pot.
 */
export const headsUpCash: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 2,
	sb: 100,
	bb: 200,
	ante: 0,
	anteType: "none",
	currency: "USD",
	seats: [
		{ seat: 1, name: "Vesper", stack: 24350, cards: ["As", "Qs"] },
		{ seat: 2, name: "tilt_proof", stack: 20000 },
	],
	buttonSeat: 1,
	heroSeat: 1,
	actions: [
		post(1, "sb", 100),
		post(2, "bb", 200),
		pre.raise(1, 500),
		pre.raise(2, 1800),
		pre.call(1, 1300),
		flop.bet(2, 1200),
		flop.raise(1, 3400),
		flop.call(2, 2200),
		turn.check(2),
		turn.bet(1, 6500),
		turn.fold(2),
	],
	board: { flop: ["Qh", "8d", "3c"], turn: "5s" },
	rake: 300,
};

/**
 * Nine-handed tournament hand with an ante from every seat. The hero
 * squeezes, gets two callers, and calls a flop shove; the board runs out and
 * queens hold. One name is too long for its plate and the note runs past
 * three lines.
 */
export const nineHanded: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 9,
	sb: 200,
	bb: 400,
	ante: 50,
	anteType: "each",
	currency: "chips",
	seats: [
		{ seat: 1, name: "Rasmussen", stack: 21400 },
		{ seat: 2, name: "kiwi_grinder", stack: 33050 },
		{ seat: 3, name: "Adaeze", stack: 45600 },
		{ seat: 4, name: "TheMightyQuinnOfKent", stack: 12800 },
		{ seat: 5, name: "polarbear", stack: 27300 },
		{ seat: 6, name: "Lucía M.", stack: 38900, cards: ["As", "Js"] },
		{ seat: 7, name: "Dmitri_K", stack: 19950 },
		{ seat: 8, name: "Bao_Tran", stack: 17500 },
		{ seat: 9, name: "ShipIt!", stack: 51200 },
	],
	buttonSeat: 9,
	heroSeat: 6,
	actions: [
		...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((seat) => post(seat, "ante", 50)),
		post(1, "sb", 200),
		post(2, "bb", 400),
		pre.raise(3, 900),
		pre.fold(4),
		pre.call(5, 900),
		pre.raise(6, 3200),
		pre.fold(7),
		pre.call(8, 3200),
		pre.fold(9),
		pre.fold(1),
		pre.call(2, 2800),
		pre.call(3, 2300),
		pre.fold(5),
		flop.check(2),
		flop.check(3),
		flop.bet(6, 5500),
		flop.raise(8, 14250),
		flop.fold(2),
		flop.fold(3),
		flop.call(6, 8750),
	],
	board: { flop: ["Jc", "7h", "2s"], turn: "Kd", river: "4h" },
	showdown: [
		{ seat: 6, type: "show", cards: ["As", "Js"] },
		{ seat: 8, type: "show", cards: ["Qc", "Qh"] },
	],
	rake: 0,
	tournament: {
		id: "3502214410",
		name: "Bounty Builder",
		buyIn: 2200,
		level: 7,
		playersLeft: 212,
		payouts: [],
	},
	notes: {
		14: "Squeezing over an early open and a flat. Ace-jack suited works as a three-bet here because both players are capped, I block the strongest hands that continue, and I have position on everyone but the cutoff and the button, who still have to get through the blinds and the original raiser before they see a flop.",
	},
};

/**
 * Eight-handed final table with stacks in the millions. The big blind shoves
 * before the flop, and the hero and the button get the rest in on the flop,
 * so seven-figure bets, an eight-figure pot and a side pot are on the table
 * together. The hero's flush wins both pots.
 */
export const finalTable: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 8,
	sb: 40000,
	bb: 80000,
	ante: 80000,
	anteType: "bb",
	currency: "chips",
	seats: [
		{ seat: 1, name: "Castellanos", stack: 3240000 },
		{ seat: 2, name: "Fitzgerald_J", stack: 1485000 },
		{ seat: 3, name: "moonshot", stack: 6120000 },
		{ seat: 4, name: "Yevgenia", stack: 2875000 },
		{ seat: 5, name: "T. Nakamura", stack: 9460000 },
		{ seat: 6, name: "Oyelaran", stack: 12350000, cards: ["Ah", "Kh"] },
		{ seat: 7, name: "big_slick_al", stack: 4015000 },
		{ seat: 8, name: "Henrique", stack: 7700000 },
	],
	buttonSeat: 8,
	heroSeat: 6,
	actions: [
		post(1, "sb", 40000),
		post(2, "bb", 80000),
		post(2, "ante", 80000),
		pre.raise(3, 175000),
		pre.fold(4),
		pre.call(5, 175000),
		pre.raise(6, 725000),
		pre.fold(7),
		pre.call(8, 725000),
		pre.fold(1),
		pre.raise(2, 1405000),
		pre.fold(3),
		pre.fold(5),
		pre.call(6, 680000),
		pre.call(8, 680000),
		flop.bet(6, 1250000),
		flop.raise(8, 6295000),
		flop.call(6, 5045000),
	],
	board: { flop: ["Kd", "8h", "3h"], turn: "2s", river: "Qh" },
	showdown: [
		{ seat: 6, type: "show", cards: ["Ah", "Kh"] },
		{ seat: 8, type: "show", cards: ["8c", "8s"] },
		{ seat: 2, type: "show", cards: ["Jc", "Jd"] },
	],
	rake: 0,
	tournament: {
		id: "3518840027",
		name: "Sunday Million",
		buyIn: 21500,
		level: 41,
		playersLeft: 8,
		payouts: [],
	},
};

/**
 * Three-handed cash hand at $5/$10, as the editor leaves it when only the
 * hero's cards and the betting were entered. The hero shoves the river and
 * is called; the record has no showdown, so it does not say who won.
 */
export const winnerNotRecorded: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 3,
	sb: 500,
	bb: 1000,
	ante: 0,
	anteType: "none",
	currency: "USD",
	seats: [
		{ seat: 1, name: "Halloran", stack: 185050, cards: ["Qd", "Jd"] },
		{ seat: 2, name: "reg_at_5", stack: 100000 },
		{ seat: 3, name: "Mbeki", stack: 243275 },
	],
	buttonSeat: 1,
	heroSeat: 1,
	actions: [
		post(2, "sb", 500),
		post(3, "bb", 1000),
		pre.raise(1, 3000),
		pre.fold(2),
		pre.call(3, 2000),
		flop.check(3),
		flop.bet(1, 4500),
		flop.call(3, 4500),
		turn.check(3),
		turn.bet(1, 12000),
		turn.call(3, 12000),
		river.check(3),
		river.bet(1, 165550),
		river.call(3, 165550),
	],
	board: { flop: ["Td", "9c", "4d"], turn: "2h", river: "As" },
	rake: 0,
};

/**
 * Six-handed cash hand at $1/$2, run twice from the turn. The big blind
 * three-bets and shoves the flop with top pair and the nut flush draw; the
 * hero calls with a set. Both runs share the flop. The flush comes in on the
 * first run, and the board pairs on the second, so each wins one. The pot
 * less the rake is an odd number of cents, and the first run pays the odd one.
 */
export const runTwice: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 6,
	sb: 100,
	bb: 200,
	ante: 0,
	anteType: "none",
	currency: "USD",
	seats: [
		{ seat: 1, name: "Brannigan", stack: 21800 },
		{ seat: 2, name: "saltmarsh", stack: 20000 },
		{ seat: 3, name: "Odalys_V", stack: 31450 },
		{ seat: 4, name: "Tindall", stack: 24350, cards: ["Qs", "Qc"] },
		{ seat: 5, name: "low_tide", stack: 18600 },
		{ seat: 6, name: "Ferreira", stack: 20000 },
	],
	buttonSeat: 4,
	heroSeat: 4,
	actions: [
		post(5, "sb", 100),
		post(6, "bb", 200),
		pre.fold(1),
		pre.fold(2),
		pre.fold(3),
		pre.raise(4, 500),
		pre.fold(5),
		pre.raise(6, 1800),
		pre.call(4, 1300),
		flop.bet(6, 1200),
		flop.raise(4, 3600),
		flop.raise(6, 18200),
		flop.call(4, 14600),
	],
	board: { flop: ["Kc", "Qd", "5d"], turn: "8d", river: "2s" },
	secondBoard: { flop: ["Kc", "Qd", "5d"], turn: "5s", river: "Jd" },
	showdown: [
		{ seat: 6, type: "show", cards: ["Ad", "Kd"] },
		{ seat: 4, type: "show", cards: ["Qs", "Qc"] },
	],
	rake: 325,
	notes: {
		12: "Middle set against a range full of flush draws. We agree to run it twice.",
	},
};

/**
 * Nine-handed cash hand at $2/$5 with three players all in before the flop,
 * so the whole board is run twice and there is a side pot. The short stack's
 * jacks make a set on the first run and take the main pot; the hero's aces
 * take the side pot on that run and both pots on the second. The rake comes
 * off the main pot, which leaves it an odd number of cents.
 */
export const runTwicePreflop: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 9,
	sb: 200,
	bb: 500,
	ante: 0,
	anteType: "none",
	currency: "USD",
	seats: [
		{ seat: 1, name: "Abernathy", stack: 50000 },
		{ seat: 2, name: "mossgrove", stack: 61250 },
		{ seat: 3, name: "Quill_J", stack: 4175 },
		{ seat: 4, name: "Petrakis", stack: 48300 },
		{ seat: 5, name: "NorthPier", stack: 112400 },
		{ seat: 6, name: "Ilse_B", stack: 37950 },
		{ seat: 7, name: "Castaño", stack: 52300, cards: ["As", "Ah"] },
		{ seat: 8, name: "tumbleweed", stack: 50000 },
		{ seat: 9, name: "Hjalmar", stack: 78925 },
	],
	buttonSeat: 5,
	heroSeat: 7,
	actions: [
		post(6, "sb", 200),
		post(7, "bb", 500),
		pre.fold(8),
		pre.raise(9, 1500),
		pre.fold(1),
		pre.fold(2),
		pre.raise(3, 4175),
		pre.fold(4),
		pre.fold(5),
		pre.fold(6),
		pre.raise(7, 15000),
		pre.raise(9, 78925),
		pre.call(7, 37300),
	],
	board: { flop: ["Js", "8c", "4d"], turn: "2h", river: "9s" },
	secondBoard: { flop: ["Qd", "7s", "3c"], turn: "Td", river: "6h" },
	showdown: [
		{ seat: 3, type: "show", cards: ["Jc", "Jd"] },
		{ seat: 7, type: "show", cards: ["As", "Ah"] },
		{ seat: 9, type: "show", cards: ["Kh", "Kc"] },
	],
	rake: 500,
};

/**
 * Four-handed cash hand at $0.50/$1 with every way a hand can be shown or
 * not. The small blind gives up on the turn and shows the nut flush draw as
 * it folds; the big blind calls down, loses to the hero's set and mucks, with
 * its cards known as a history's summary gives them; the first player folds
 * before the flop and is never known.
 */
export const foldShows: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 6,
	sb: 50,
	bb: 100,
	ante: 0,
	anteType: "none",
	currency: "USD",
	seats: [
		{ seat: 1, name: "Brannigan", stack: 12000, cards: ["9h", "9c"] },
		{ seat: 2, name: "Okafor", stack: 10450, cards: ["As", "Ks"] },
		{ seat: 3, name: "Lindqvist", stack: 9800, cards: ["Qd", "Js"] },
		{ seat: 5, name: "Maro", stack: 15000 },
	],
	buttonSeat: 1,
	heroSeat: 1,
	actions: [
		post(2, "sb", 50),
		post(3, "bb", 100),
		pre.fold(5),
		pre.raise(1, 250),
		pre.raise(2, 900),
		pre.call(3, 800),
		pre.call(1, 650),
		flop.bet(2, 1300),
		flop.call(3, 1300),
		flop.call(1, 1300),
		turn.check(2),
		turn.check(3),
		turn.bet(1, 4200),
		turn.fold(2),
		turn.call(3, 4200),
		river.check(3),
		river.bet(1, 3400),
		river.call(3, 3400),
	],
	board: { flop: ["9d", "7s", "2s"], turn: "Qc", river: "3h" },
	showdown: [
		{ seat: 2, type: "show", cards: ["As", "Ks"] },
		{ seat: 1, type: "show", cards: ["9h", "9c"] },
		{ seat: 3, type: "muck" },
	],
	rake: 300,
};

/**
 * `foldShows` as a hand imported from GGPoker, whose text lists a folded
 * player's `shows` line after the betting, with the showdown's, where
 * PokerStars writes the cards on the fold. The small blind's cards turn up
 * on the showdown step, not on the turn. The id and the time are made up.
 */
export const foldShowsLate: HandRecord = {
	...foldShows,
	showdown: [
		{ seat: 1, type: "show", cards: ["9h", "9c"] },
		{ seat: 3, type: "muck" },
		{ seat: 2, type: "show", cards: ["As", "Ks"] },
	],
	source: {
		site: "GGPoker",
		originalHandId: "HD4600000046",
		playedAt: "2026-11-29T12:00:00.000Z",
	},
};

/**
 * Nine-handed cash hand at 1/2 Swiss francs, a currency written with its
 * code after the amount (`236.50 CHF`), so that every stack is a long one.
 * The hero four-bets the hijack's open with kings, bets a set on the flop
 * and shoves the turn; the hijack calls it off with aces. Both hands are
 * turned over on the turn, with a card to come.
 */
export const francs: HandRecord = {
	version: 2,
	schemaVersion: 2,
	game: "NLHE",
	tableSize: 9,
	sb: 100,
	bb: 200,
	ante: 0,
	anteType: "none",
	currency: "CHF",
	seats: [
		{ seat: 1, name: "Zellweger", stack: 20080 },
		{ seat: 2, name: "alpen_ace", stack: 41260 },
		{ seat: 3, name: "Brunner_M", stack: 8740 },
		{ seat: 4, name: "Tschudi", stack: 120450 },
		{ seat: 5, name: "Rosalind", stack: 23650, cards: ["Kh", "Kd"] },
		{ seat: 6, name: "nightferry", stack: 20000 },
		{ seat: 7, name: "Okwuosa", stack: 31575 },
		{ seat: 8, name: "Vandersee", stack: 19920 },
		{ seat: 9, name: "Liesl_K", stack: 26400 },
	],
	buttonSeat: 7,
	heroSeat: 5,
	actions: [
		post(8, "sb", 100),
		post(9, "bb", 200),
		pre.fold(1),
		pre.fold(2),
		pre.fold(3),
		pre.raise(4, 600),
		pre.raise(5, 2000),
		pre.fold(6),
		pre.fold(7),
		pre.fold(8),
		pre.fold(9),
		pre.call(4, 1400),
		flop.check(4),
		flop.bet(5, 2500),
		flop.call(4, 2500),
		turn.check(4),
		turn.bet(5, 19150),
		turn.call(4, 19150),
	],
	board: { flop: ["Kc", "7d", "2s"], turn: "9h", river: "3c" },
	showdown: [
		{ seat: 5, type: "show", cards: ["Kh", "Kd"] },
		{ seat: 4, type: "show", cards: ["Ac", "As"] },
	],
	rake: 0,
};

export interface Fixture {
	id: string;
	title: string;
	record: HandRecord;
}

export const fixtures: Fixture[] = [
	{
		id: "side-pot",
		title: "Six-handed, side pot and showdown",
		record: sidePotShowdown,
	},
	{ id: "heads-up", title: "Heads-up cash, no showdown", record: headsUpCash },
	{
		id: "nine-handed",
		title: "Nine-handed, all-in on the flop",
		record: nineHanded,
	},
	{
		id: "final-table",
		title: "Eight-handed, stacks in the millions",
		record: finalTable,
	},
	{
		id: "francs",
		title: "Nine-handed cash in Swiss francs, all-in on the turn",
		record: francs,
	},
	{
		id: "no-winner",
		title: "Three-handed cash, winner not recorded",
		record: winnerNotRecorded,
	},
	{
		id: "fold-shows",
		title: "Four-handed cash, a fold that shows and a muck",
		record: foldShows,
	},
	{
		id: "fold-shows-late",
		title: "Four-handed cash from GGPoker, a folded player shows at the end",
		record: foldShowsLate,
	},
	{
		id: "run-twice",
		title: "Six-handed cash, turn and river run twice",
		record: runTwice,
	},
	{
		id: "run-twice-preflop",
		title: "Nine-handed cash, whole board run twice, side pot",
		record: runTwicePreflop,
	},
];
