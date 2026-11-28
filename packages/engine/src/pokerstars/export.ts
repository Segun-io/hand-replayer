import { evaluate } from "../evaluator";
import {
	type Action,
	type Card,
	fingerprint,
	type HandRecord,
	syntheticDigits,
} from "../hand";
import { awardPots, replay, validate } from "../rules";
import {
	describeHand,
	describeHole,
	formatAmount,
	formatStake,
	formatTime,
	parseTime,
	symbolFor,
	toRoman,
} from "./format";

export interface ExportOptions {
	/**
	 * When the hand was played, as an ISO 8601 string, for a record without a
	 * `source`. Defaults to the current time.
	 */
	playedAt?: string;
}

const MARKERS = { flop: "FLOP", turn: "TURN", river: "RIVER" } as const;
const STREET_NAMES = { flop: "Flop", turn: "Turn", river: "River" } as const;

function clockwise(seats: number[], after: number): number[] {
	const sorted = [...seats].sort((a, b) => a - b);
	return [
		...sorted.filter((n) => n > after),
		...sorted.filter((n) => n <= after),
	];
}

/**
 * Writes a hand in PokerStars' hand-history layout, which trackers and GTO
 * Wizard import. Cash lines that PokerStars ends with a space keep it.
 *
 * A record parsed from PokerStars keeps its hand id while it is unedited (its
 * `source.fingerprint` still matches) and its header time while that still
 * reads as `playedAt`. Any other record, an edited one included, gets a
 * numeric 12-digit hand id derived from its content. The table name is the
 * record's, or a made-up one when it comes from another site's cash table;
 * another site's tournament table is written in PokerStars' form. Throws for
 * a record that fails `validate`, has not finished, or uses something
 * PokerStars can't write (straddles, run it twice).
 */
export function exportPokerStars(
	record: HandRecord,
	options: ExportOptions = {},
): string {
	const errors = validate(record);
	if (errors.length)
		throw new Error(
			`Invalid hand: ${errors.map((e) => `${e.path}: ${e.reason}`).join("; ")}`,
		);
	if (record.secondBoard)
		throw new Error("PokerStars export does not support run it twice");
	if (
		record.straddle ||
		record.actions.some((a) => a.type === "post" && a.kind === "straddle")
	)
		throw new Error("PokerStars export does not support straddles");
	const states = replay(record);
	const final = states[states.length - 1];
	if (final.toAct !== null) throw new Error("The hand has not finished");
	const contenders = final.players.filter((p) => !p.folded).map((p) => p.seat);
	const fullBoard = [
		...(record.board.flop ?? []),
		...(record.board.turn ? [record.board.turn] : []),
		...(record.board.river ? [record.board.river] : []),
	] as Card[];
	if (contenders.length > 1 && fullBoard.length < 5)
		throw new Error("The hand has not finished: the board is incomplete");

	const cash = !record.tournament;
	if (cash && record.currency !== "chips" && symbolFor(record.currency) === "")
		throw new Error(
			`PokerStars export does not support the currency ${record.currency}`,
		);
	for (const e of record.showdown ?? [])
		if (
			e.type === "show" &&
			!e.cards &&
			!record.seats.find((s) => s.seat === e.seat)?.cards
		)
			throw new Error(`Seat ${e.seat} shows but has no cards`);
	const money = cash && symbolFor(record.currency) !== "";
	const sp = cash ? " " : "";
	const fmt = (n: number) => formatAmount(n, record.currency, money);
	const seatInfo = new Map(record.seats.map((s) => [s.seat, s]));
	const name = (seat: number) => seatInfo.get(seat)?.name as string;

	const source = record.source;
	const fromStars = source?.site === "PokerStars";
	const playedAt =
		source?.playedAt ?? options.playedAt ?? new Date().toISOString();
	if (Number.isNaN(Date.parse(playedAt)))
		throw new Error(`Invalid playedAt "${playedAt}"`);
	const headerTime = fromStars ? source?.headerTime : undefined;
	const time =
		headerTime && parseTime(headerTime) === new Date(playedAt).toISOString()
			? headerTime
			: formatTime(playedAt);
	// An imported hand keeps its id only while it is unedited: a tracker or GTO
	// Wizard may take a repeated id for the same hand.
	const handId =
		fromStars &&
		/^\d+$/.test(source?.originalHandId ?? "") &&
		source?.fingerprint === fingerprint(record)
			? (source?.originalHandId as string)
			: syntheticDigits(record, 12, "hand");
	const t = record.tournament;
	const tournamentId =
		t && /^\d+$/.test(t.id) ? t.id : syntheticDigits(record, 10, "tournament");
	// A table name from another site is written in PokerStars' form, which
	// for a tournament is "<tournament id> <table number>": GGPoker's number
	// alone goes after the id. A cash name from another site, or one that
	// can't be put in that form, is made up as for a hand with no name.
	const named = source && !fromStars && !t ? undefined : record.tableName;
	const table = !t
		? (named ?? "Replayer")
		: named !== undefined && (fromStars || /^\d+ \d+$/.test(named))
			? named
			: `${tournamentId} ${named !== undefined && /^\d+$/.test(named) ? named : "1"}`;

	const out: string[] = [];
	if (t) {
		// Any buy-in text the header can carry is written as it is, with or
		// without a currency code (2009 headers have none).
		const buyIn =
			/^(?:[$€£]?\d+(?:\.\d{2})?(?:\+[$€£]?\d+(?:\.\d{2})?)*(?: [A-Z]{3})?|Freeroll)$/.test(
				t.name,
			)
				? t.name
				: t.buyIn > 0
					? `${formatStake(t.buyIn, "USD")} USD`
					: "Freeroll";
		out.push(
			`PokerStars Hand #${handId}: Tournament #${tournamentId}, ${buyIn} Hold'em No Limit - Level ${toRoman(Math.max(1, t.level))} (${record.sb}/${record.bb}) - ${time}`,
		);
	} else {
		const stakes = money
			? `${formatStake(record.sb, record.currency)}/${formatStake(record.bb, record.currency)} ${record.currency}`
			: `${record.sb}/${record.bb}`;
		out.push(
			`PokerStars Hand #${handId}:  Hold'em No Limit (${stakes}) - ${time}`,
		);
	}
	out.push(
		`Table '${table}' ${record.tableSize}-max Seat #${record.buttonSeat} is the button`,
	);
	const seats = [...record.seats].sort((a, b) => a.seat - b.seat);
	for (const s of seats)
		out.push(`Seat ${s.seat}: ${s.name} (${fmt(s.stack)} in chips)${sp}`);

	// Actions, street by street, with uncalled bets returned as each round closes.
	const stack = new Map(record.seats.map((s) => [s.seat, s.stack]));
	let bets = new Map<number, number>();
	let currentBet = 0;
	let street: Action["street"] = "preflop";
	let dealt = false;
	const deal = () => {
		if (dealt) return;
		dealt = true;
		currentBet = Math.max(record.bb, ...bets.values());
		out.push("*** HOLE CARDS ***");
		const hero =
			record.heroSeat === undefined ? undefined : seatInfo.get(record.heroSeat);
		if (hero?.cards)
			out.push(`Dealt to ${hero.name} [${hero.cards.join(" ")}]`);
	};
	const closeRound = () => {
		const sorted = [...bets.entries()].sort((a, b) => b[1] - a[1]);
		const excess = (sorted[0]?.[1] ?? 0) - (sorted[1]?.[1] ?? 0);
		if (excess > 0)
			out.push(
				`Uncalled bet (${fmt(excess)}) returned to ${name(sorted[0][0])}`,
			);
	};
	const shown: Card[] = [];
	const nextStreet = (to: "flop" | "turn" | "river") => {
		closeRound();
		bets = new Map();
		currentBet = 0;
		street = to;
		const before = shown.join(" ");
		const added =
			to === "flop"
				? [...(record.board.flop ?? [])]
				: [(to === "turn" ? record.board.turn : record.board.river) as Card];
		shown.push(...added);
		out.push(
			`*** ${MARKERS[to]} *** ${before ? `[${before}] ` : ""}[${added.join(" ")}]`,
		);
	};
	const order = ["preflop", "flop", "turn", "river"] as const;
	const pay = (seat: number, n: number, live: boolean) => {
		stack.set(seat, (stack.get(seat) ?? 0) - n);
		if (live) bets.set(seat, (bets.get(seat) ?? 0) + n);
		return stack.get(seat) === 0 ? " and is all-in" : "";
	};
	const actions = record.actions;
	for (let i = 0; i < actions.length; i++) {
		const a = actions[i];
		if (a.type !== "post") deal();
		while (order.indexOf(a.street) > order.indexOf(street))
			nextStreet(order[order.indexOf(street) + 1] as "flop" | "turn" | "river");
		const who = `${name(a.seat)}: `;
		if (a.type === "post") {
			const next = actions[i + 1];
			if (
				(a.kind === "bb" || a.kind === "extraBb") &&
				next?.type === "post" &&
				next.kind === "dead" &&
				next.seat === a.seat
			) {
				pay(a.seat, a.amount, true);
				const allIn = pay(a.seat, next.amount, false);
				out.push(
					`${who}posts small & big blinds ${fmt(a.amount + next.amount)}${allIn}`,
				);
				i++;
				continue;
			}
			const allIn = pay(
				a.seat,
				a.amount,
				a.kind !== "ante" && a.kind !== "dead",
			);
			const what =
				a.kind === "ante"
					? "the ante"
					: a.kind === "sb" || a.kind === "dead"
						? "small blind"
						: "big blind";
			out.push(`${who}posts ${what} ${fmt(a.amount)}${allIn}`);
		} else if (a.type === "fold") out.push(`${who}folds${sp}`);
		else if (a.type === "check") out.push(`${who}checks${sp}`);
		else if (a.type === "call")
			out.push(`${who}calls ${fmt(a.amount)}${pay(a.seat, a.amount, true)}`);
		else if ("amount" in a) {
			const allIn = pay(a.seat, a.amount - (bets.get(a.seat) ?? 0), true);
			out.push(
				a.type === "bet"
					? `${who}bets ${fmt(a.amount)}${allIn}`
					: `${who}raises ${fmt(a.amount - currentBet)} to ${fmt(a.amount)}${allIn}`,
			);
			currentBet = a.amount;
		}
	}
	deal();
	for (const to of ["flop", "turn", "river"] as const)
		if (
			order.indexOf(to) > order.indexOf(street) &&
			(to === "flop" ? record.board.flop : record.board[to])
		)
			nextStreet(to);
	closeRound();

	// Awards: each pot to its best shown hand, rake taken from the main pot first.
	const entries = record.showdown ?? [];
	const holeOf = (seat: number) =>
		entries.find((e) => e.seat === seat)?.cards ??
		seatInfo.get(seat)?.cards ??
		undefined;
	const value = (seat: number) => {
		const hole = holeOf(seat);
		return hole ? evaluate([...hole, ...fullBoard]).value : -1;
	};
	const describe = (seat: number) => {
		const hole = holeOf(seat) as readonly [Card, Card];
		return fullBoard.length >= 3
			? describeHand(value(seat))
			: describeHole(hole);
	};
	const showdown = contenders.length > 1;
	if (showdown)
		for (const seat of contenders)
			if (!entries.some((e) => e.seat === seat))
				throw new Error(
					`Seat ${seat} reaches showdown but neither shows nor mucks`,
				);
	const rank = (seat: number) =>
		entries.find((e) => e.seat === seat)?.type === "show" ? value(seat) : -1;
	let rake = record.rake;
	const won = new Map<number, number>();
	const potLines: string[][] = [];
	const pots = final.pots;
	pots.forEach((pot, k) => {
		const potRake = Math.min(rake, pot.amount);
		rake -= potRake;
		const awards = awardPots(
			{ ...final, pots: [pot] },
			{ rank, rake: potRake },
		);
		const label =
			pots.length === 1
				? "pot"
				: k === 0
					? "main pot"
					: pots.length === 2
						? "side pot"
						: `side pot-${k}`;
		const lines: string[] = [];
		for (const seat of clockwise(
			Object.keys(awards).map(Number),
			record.buttonSeat,
		))
			if (awards[seat] > 0) {
				won.set(seat, (won.get(seat) ?? 0) + awards[seat]);
				lines.push(
					`${name(seat)} collected ${fmt(awards[seat])} from ${label}`,
				);
			}
		potLines.push(lines);
	});
	// The top side pot is collected first.
	const collected = [...potLines].reverse().flat();

	const showLine = (e: (typeof entries)[number]) => {
		if (e.type === "muck") return `${name(e.seat)}: mucks hand${sp}`;
		const words = describe(e.seat);
		const kicker = entries.some(
			(o) =>
				o.type === "show" &&
				o.seat !== e.seat &&
				value(o.seat) > value(e.seat) &&
				describe(o.seat) === words,
		);
		return `${name(e.seat)}: shows [${holeOf(e.seat)?.join(" ")}] (${words}${kicker ? " - lower kicker" : ""})`;
	};
	if (showdown) {
		out.push("*** SHOW DOWN ***");
		// PokerStars settles the top side pot first: its players show, it is
		// collected, then the players who are only in the next pot show, and so on
		// down to the main pot.
		const written = new Set<number>();
		for (let k = pots.length - 1; k >= 0; k--) {
			for (const e of entries)
				if (!written.has(e.seat) && pots[k].eligible.includes(e.seat)) {
					written.add(e.seat);
					out.push(showLine(e));
				}
			out.push(...potLines[k]);
		}
		for (const e of entries) if (!written.has(e.seat)) out.push(showLine(e));
	} else {
		out.push(...collected);
		if (!entries.some((e) => e.seat === contenders[0]))
			out.push(`${name(contenders[0])}: doesn't show hand${sp}`);
		for (const e of entries)
			out.push(
				e.type === "muck"
					? `${name(e.seat)}: mucks hand${sp}`
					: `${name(e.seat)}: shows [${holeOf(e.seat)?.join(" ")}] (${describe(e.seat)})`,
			);
	}

	out.push("*** SUMMARY ***");
	const total = pots.reduce((sum, p) => sum + p.amount, 0);
	const split =
		pots.length > 1
			? ` Main pot ${fmt(pots[0].amount)}.${pots
					.slice(1)
					.map(
						(p, k) =>
							` Side pot${pots.length > 2 ? `-${k + 1}` : ""} ${fmt(p.amount)}.`,
					)
					.join("")}`
			: "";
	out.push(`Total pot ${fmt(total)}${split} | Rake ${fmt(record.rake)}${sp}`);
	if (fullBoard.length) out.push(`Board [${fullBoard.join(" ")}]`);
	const posts = actions.filter((a) => a.type === "post");
	const sbSeat = posts.find((a) => a.kind === "sb")?.seat;
	const bbSeat = posts.find((a) => a.kind === "bb")?.seat;
	for (const s of seats) {
		const position =
			(s.seat === record.buttonSeat ? " (button)" : "") +
			(s.seat === sbSeat ? " (small blind)" : "") +
			(s.seat === bbSeat ? " (big blind)" : "");
		const fold = actions.find((a) => a.seat === s.seat && a.type === "fold");
		const entry = entries.find((e) => e.seat === s.seat);
		const amountWon = won.get(s.seat) ?? 0;
		let outcome: string;
		if (fold) {
			const bet = actions.some(
				(a) =>
					a.seat === s.seat &&
					(a.type === "call" ||
						a.type === "bet" ||
						a.type === "raise" ||
						(a.type === "post" && a.kind !== "ante")),
			);
			outcome =
				fold.street === "preflop"
					? `folded before Flop${bet ? "" : " (didn't bet)"}`
					: `folded on the ${STREET_NAMES[fold.street]}`;
		} else if (!showdown) outcome = `collected (${fmt(amountWon)})`;
		else if (entry?.type === "show")
			outcome = `showed [${holeOf(s.seat)?.join(" ")}] and ${
				amountWon > 0 ? `won (${fmt(amountWon)})` : "lost"
			} with ${describe(s.seat)}`;
		else outcome = s.cards ? `mucked [${s.cards.join(" ")}]` : "mucked";
		out.push(`Seat ${s.seat}: ${s.name}${position} ${outcome}`);
	}
	return `${out.join("\n")}\n`;
}
