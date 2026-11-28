import { evaluate } from "../evaluator";
import type { Action, Board, Card, HandRecord } from "../hand";
import type { ExportOptions } from "../pokerstars";
import { awardPots, type Pot, replay, validate } from "../rules";
import { describeHand, formatAmount, formatTime, parseAmount } from "./format";

const STREETS = ["flop", "turn", "river"] as const;
type Later = (typeof STREETS)[number];
const MARKERS = { flop: "FLOP", turn: "TURN", river: "RIVER" } as const;
const STREET_NAMES = { flop: "Flop", turn: "Turn", river: "River" } as const;
const ORDER = ["preflop", "flop", "turn", "river"] as const;

/** FNV-1a, for synthetic ids that stay the same for the same hand. */
function hash(text: string, seed: number): number {
	let h = seed >>> 0;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 16777619) >>> 0;
	}
	return h;
}

function syntheticId(record: HandRecord, salt: string): string {
	const { source: _source, notes: _notes, ...hand } = record;
	const text = salt + JSON.stringify(hand);
	const a = hash(text, 2166136261) % 100000;
	const b = hash(text, 3735928559) % 100000;
	return `9${String(a * 100000 + b).padStart(10, "0")}`.slice(0, 10);
}

function clockwise(seats: number[], after: number): number[] {
	const sorted = [...seats].sort((a, b) => a - b);
	return [
		...sorted.filter((n) => n > after),
		...sorted.filter((n) => n <= after),
	];
}

const cardsOf = (b: Board | undefined, upTo: number): Card[] =>
	[
		...(upTo >= 1 ? (b?.flop ?? []) : []),
		...(upTo >= 2 && b?.turn ? [b.turn] : []),
		...(upTo >= 3 && b?.river ? [b.river] : []),
	] as Card[];

/**
 * The share of the deductions each side pot pays: in proportion to its size,
 * rounded down, with the main pot taking what is left. That matches most real
 * raked GGPoker side-pot hands, but not all; GGPoker's rule is not published.
 */
function splitRake(pots: Pot[], rake: number): number[] {
	const total = pots.reduce((sum, p) => sum + p.amount, 0);
	const shares = pots.map((p, k) =>
		k === 0 || total === 0 ? 0 : Math.floor((rake * p.amount) / total),
	);
	shares[0] = rake - shares.slice(1).reduce((a, b) => a + b, 0);
	return shares;
}

/**
 * Writes a hand in GGPoker's hand-history layout, the one GTO Wizard imported
 * in docs/research/gtow/ggpoker_mtt_8max.txt: a `Dealt to` line for every
 * seat, the shows lines before `*** SHOWDOWN ***`, and a summary with
 * Jackpot, Bingo, Fortune and Tax. A tournament level is written without the
 * ante, as in `Level12(600/1,200)`.
 *
 * A record parsed from GGPoker keeps its hand id, table name and the parts of
 * its total-pot line; any other record gets a synthetic id and table name.
 * Throws for a record that fails `validate`, has not finished, or uses
 * something this layout can't write.
 */
export function exportGGPoker(
	record: HandRecord,
	options: ExportOptions = {},
): string {
	const errors = validate(record);
	if (errors.length)
		throw new Error(
			`Invalid hand: ${errors.map((e) => `${e.path}: ${e.reason}`).join("; ")}`,
		);
	const states = replay(record);
	const final = states[states.length - 1];
	if (final.toAct !== null) throw new Error("The hand has not finished");
	const contenders = final.players.filter((p) => !p.folded).map((p) => p.seat);
	const showdown = contenders.length > 1;
	const second = record.secondBoard;
	if (showdown && cardsOf(record.board, 3).length < 5)
		throw new Error("The hand has not finished: the board is incomplete");
	if (second && (!showdown || cardsOf(second, 3).length < 5))
		throw new Error(
			"A second board needs a showdown and five cards on each board",
		);
	// The street from which the board was run twice.
	const split = second
		? STREETS.findIndex(
				(_s, k) =>
					cardsOf(second, k + 1).join() !== cardsOf(record.board, k + 1).join(),
			)
		: -1;
	const lastStreet = Math.max(
		0,
		...record.actions.map((a) => ORDER.indexOf(a.street)),
	);
	if (second && (split < 0 || split + 1 <= lastStreet))
		throw new Error(
			"The second board must differ from the first only after the betting ended",
		);
	const cash = !record.tournament;
	if (cash && record.currency !== "USD")
		throw new Error(
			`GGPoker export does not support the currency ${record.currency}`,
		);
	const entries = record.showdown ?? [];
	const seatInfo = new Map(record.seats.map((s) => [s.seat, s]));
	// The shows line has the showdown entry's cards, and the summary the
	// seat's, when both are known: GGPoker sometimes orders them differently.
	const holeOf = (seat: number) =>
		entries.find((e) => e.seat === seat)?.cards ??
		seatInfo.get(seat)?.cards ??
		undefined;
	const summaryHole = (seat: number) =>
		seatInfo.get(seat)?.cards ?? holeOf(seat);
	for (const e of entries)
		if (e.type === "show" && !holeOf(e.seat))
			throw new Error(`Seat ${e.seat} shows but has no cards`);
	if (showdown)
		for (const seat of contenders)
			if (!entries.some((e) => e.seat === seat))
				throw new Error(
					`Seat ${seat} reaches showdown but neither shows nor mucks`,
				);
	const playedAt =
		record.source?.playedAt ?? options.playedAt ?? new Date().toISOString();
	if (Number.isNaN(Date.parse(playedAt)))
		throw new Error(`Invalid playedAt "${playedAt}"`);

	const fmt = (n: number) => formatAmount(n, cash);
	const name = (seat: number) => seatInfo.get(seat)?.name as string;

	// Facts the hand record doesn't model come from the original text.
	const fromGG = record.source?.site === "GGPoker";
	const raw = fromGG ? (record.source?.rawText ?? "").split(/\r?\n/) : [];
	const t = record.tournament;
	const prefix = t ? "TM" : "HD";
	const original = record.source?.originalHandId ?? "";
	const handId =
		fromGG && /^[A-Z]{2}\d+$/.test(original)
			? original
			: `${prefix}${syntheticId(record, "hand")}`;
	const table =
		/^Table '(.+)' \d+-max /.exec(raw[1] ?? "")?.[1] ?? (t ? "1" : "Replayer");

	const out: string[] = [];
	const time = formatTime(playedAt);
	if (t) {
		const tournamentId = /^\d+$/.test(t.id)
			? t.id
			: syntheticId(record, "tournament");
		const title =
			t.name.trim() === t.name && /^[^\r\n]+$/.test(t.name)
				? t.name
				: t.buyIn > 0
					? formatAmount(t.buyIn, true)
					: "Tournament";
		out.push(
			`Poker Hand #${handId}: Tournament #${tournamentId}, ${title} Hold'em No Limit - Level${Math.max(1, t.level)}(${fmt(record.sb)}/${fmt(record.bb)}) - ${time}`,
		);
	} else
		out.push(
			`Poker Hand #${handId}: Hold'em No Limit (${fmt(record.sb)}/${fmt(record.bb)}) - ${time}`,
		);
	out.push(
		`Table '${table}' ${record.tableSize}-max Seat #${record.buttonSeat} is the button`,
	);
	const seats = [...record.seats].sort((a, b) => a.seat - b.seat);
	for (const s of seats)
		out.push(`Seat ${s.seat}: ${s.name} (${fmt(s.stack)} in chips)`);

	// Actions street by street, with uncalled bets returned as each round closes.
	const stack = new Map(record.seats.map((s) => [s.seat, s.stack]));
	let bets = new Map<number, number>();
	let currentBet = 0;
	let street: Action["street"] = "preflop";
	let dealt = false;
	const deal = () => {
		if (dealt) return;
		dealt = true;
		currentBet = Math.max(record.bb, record.straddle ?? 0, ...bets.values());
		out.push("*** HOLE CARDS ***");
		const hero =
			record.heroSeat === undefined ? undefined : seatInfo.get(record.heroSeat);
		// Every seat gets a line; only the hero's has cards. The others end in a
		// space, as in the file GTO Wizard accepted and in real cash files.
		for (const s of seats)
			out.push(
				s === hero && s.cards
					? `Dealt to ${s.name} [${s.cards.join(" ")}]`
					: `Dealt to ${s.name} `,
			);
	};
	const closeRound = () => {
		const sorted = [...bets.entries()].sort((a, b) => b[1] - a[1]);
		const excess = (sorted[0]?.[1] ?? 0) - (sorted[1]?.[1] ?? 0);
		if (excess > 0)
			out.push(
				`Uncalled bet (${fmt(excess)}) returned to ${name(sorted[0][0])}`,
			);
		bets = new Map();
	};
	const shown: Card[] = [];
	const marker = (to: Later, b: Board, run: "" | "FIRST " | "SECOND ") => {
		const k = STREETS.indexOf(to);
		const before = cardsOf(b, k).join(" ");
		const added = cardsOf(b, k + 1).slice(cardsOf(b, k).length);
		out.push(
			`*** ${run}${MARKERS[to]} *** ${before ? `[${before}] ` : ""}[${added.join(" ")}]`,
		);
	};
	const nextStreet = (to: Later) => {
		closeRound();
		currentBet = 0;
		street = to;
		marker(to, record.board, "");
		shown.splice(0, shown.length, ...cardsOf(record.board, ORDER.indexOf(to)));
	};
	const pay = (seat: number, n: number, live: boolean) => {
		stack.set(seat, (stack.get(seat) ?? 0) - n);
		if (live) bets.set(seat, (bets.get(seat) ?? 0) + n);
		return stack.get(seat) === 0 ? " and is all-in" : "";
	};
	for (const a of record.actions) {
		if (a.type !== "post") deal();
		while (ORDER.indexOf(a.street) > ORDER.indexOf(street))
			nextStreet(ORDER[ORDER.indexOf(street) + 1] as Later);
		const who = `${name(a.seat)}: `;
		if (a.type === "post") {
			const allIn = pay(
				a.seat,
				a.amount,
				a.kind !== "ante" && a.kind !== "dead",
			);
			const what =
				a.kind === "ante"
					? "posts the ante"
					: a.kind === "sb"
						? "posts small blind"
						: a.kind === "dead"
							? "posts missed blind"
							: a.kind === "straddle"
								? "straddle"
								: "posts big blind";
			// A straddle line gives the seat's whole bet so far.
			const written =
				a.kind === "straddle" ? (bets.get(a.seat) ?? 0) : a.amount;
			out.push(`${who}${what} ${fmt(written)}${allIn}`);
		} else if (a.type === "fold") out.push(`${who}folds`);
		else if (a.type === "check") out.push(`${who}checks`);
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
	closeRound();

	// Shows come as soon as the betting is over, described with the board so
	// far, which has no words before the flop. The rest of the board follows.
	// When cards are still to come, a player who folded and shows does so
	// after the last card.
	const toCome = !!second || cardsOf(record.board, 3).length > shown.length;
	const late = new Set(
		toCome ? final.players.filter((p) => p.folded).map((p) => p.seat) : [],
	);
	const writeShows = (after: boolean) => {
		for (const e of entries) {
			if (late.has(e.seat) !== after) continue;
			if (e.type === "muck") {
				out.push(`${name(e.seat)}: mucks hand`);
				continue;
			}
			const hole = holeOf(e.seat) as readonly [Card, Card];
			const words =
				shown.length >= 3
					? ` (${describeHand(evaluate([...hole, ...shown]).value)})`
					: "";
			out.push(`${name(e.seat)}: shows [${hole.join(" ")}]${words}`);
		}
	};
	writeShows(false);
	for (const [k, to] of STREETS.entries()) {
		const upTo = cardsOf(record.board, k + 1);
		if (upTo.length <= shown.length) continue;
		// With two runs, the streets from the split are written once per run.
		if (second && k >= split) break;
		marker(to, record.board, "");
		shown.splice(0, shown.length, ...upTo);
	}
	if (second) {
		for (const to of STREETS.slice(split)) marker(to, record.board, "FIRST ");
		for (const to of STREETS.slice(split)) marker(to, second, "SECOND ");
	}

	writeShows(true);

	// Awards: each pot to its best shown hand, run by run, the first run taking
	// the odd chip. GGPoker labels every pot "pot" and lists the main pot first.
	const boards = second ? [record.board, second] : [record.board];
	const value = (seat: number, b: Board) => {
		const hole = holeOf(seat);
		return hole ? evaluate([...hole, ...cardsOf(b, 3)]).value : -1;
	};
	const rank = (b: Board) => (seat: number) =>
		entries.find((e) => e.seat === seat)?.type === "show" ? value(seat, b) : -1;
	const rakes = splitRake(final.pots, record.rake);
	const won = boards.map(() => new Map<number, number>());
	const potLines = boards.map((b, run) =>
		final.pots.flatMap((pot, k) => {
			const net = pot.amount - rakes[k];
			const share = second
				? run === 0
					? Math.ceil(net / 2)
					: Math.floor(net / 2)
				: net;
			const awards = awardPots(
				{ ...final, pots: [{ ...pot, amount: share }] },
				{ rank: rank(b) },
			);
			// Winners of a split pot are listed clockwise from the button, as in
			// 319 of 334 real split pots; the odd chip goes to the first of them.
			return clockwise(Object.keys(awards).map(Number), record.buttonSeat)
				.filter((seat) => awards[seat] > 0)
				.map((seat) => {
					won[run].set(seat, (won[run].get(seat) ?? 0) + awards[seat]);
					return `${name(seat)} collected ${fmt(awards[seat])} from pot`;
				});
		}),
	);
	if (second) {
		out.push("*** FIRST SHOWDOWN ***", ...potLines[0]);
		out.push("*** SECOND SHOWDOWN ***", ...potLines[1]);
	} else out.push("*** SHOWDOWN ***", ...potLines[0]);

	out.push("*** SUMMARY ***");
	const total = final.pots.reduce((sum, p) => sum + p.amount, 0);
	// A GGPoker hand keeps the parts of its total-pot line while they still add
	// up to the record's rake.
	const rawParts = raw
		.find((l) => l.startsWith("Total pot "))
		?.trimEnd()
		.split(" | ")
		.slice(1);
	const rawSum = rawParts?.reduce(
		(sum, part) => {
			const n = /^(?:Rake|Jackpot|Bingo|Fortune|Tax) (\S+)$/.exec(part)?.[1];
			const value = n === undefined ? null : parseAmount(n, cash);
			return sum === null || value === null ? null : sum + value;
		},
		0 as number | null,
	);
	const parts =
		rawParts && rawSum === record.rake
			? rawParts
			: [
					`Rake ${fmt(record.rake)}`,
					...["Jackpot", "Bingo", "Fortune", "Tax"].map(
						(p) => `${p} ${fmt(0)}`,
					),
				];
	out.push([`Total pot ${fmt(total)}`, ...parts].join(" | "));
	if (second) {
		out.push("Hand was run two times");
		out.push(`FIRST Board [${cardsOf(record.board, 3).join(" ")}]`);
		out.push(
			`SECOND Board [${cardsOf(second, 3).slice(cardsOf(second, split).length).join(" ")}]`,
		);
	} else if (record.board.flop)
		out.push(`Board [${cardsOf(record.board, 3).join(" ")}]`);

	const posts = record.actions.filter((a) => a.type === "post");
	const sbSeat = posts.find((a) => a.kind === "sb")?.seat;
	const bbSeat = posts.find((a) => a.kind === "bb")?.seat;
	const describe = (seat: number, b: Board) => describeHand(value(seat, b));
	for (const s of seats) {
		// Heads-up the button is the small blind, and only that is written.
		const position =
			(s.seat === record.buttonSeat && s.seat !== sbSeat ? " (button)" : "") +
			(s.seat === sbSeat ? " (small blind)" : "") +
			(s.seat === bbSeat ? " (big blind)" : "");
		const fold = record.actions.find(
			(a) => a.seat === s.seat && a.type === "fold",
		);
		const entry = entries.find((e) => e.seat === s.seat);
		const hole = summaryHole(s.seat);
		const amountWon = (run: number) => won[run].get(s.seat) ?? 0;
		let outcome: string;
		if (fold) {
			// Antes count as money put in: GGPoker writes "(didn't bet)" only for
			// a player who put in nothing at all.
			const putIn = record.actions.some(
				(a) => a.seat === s.seat && "amount" in a,
			);
			outcome =
				fold.street === "preflop"
					? `folded before Flop${putIn ? "" : " (didn't bet)"}`
					: `folded on the ${STREET_NAMES[fold.street]}`;
		} else if (!showdown) {
			// "won" once there is a board, "collected" before the flop, as in
			// every real uncontested pot checked.
			const word = record.board.flop ? "won" : "collected";
			const shows = entry?.type === "show" && hole;
			const words =
				shows && record.board.flop
					? ` with ${describe(s.seat, record.board)}`
					: "";
			outcome = `${shows ? `showed [${hole.join(" ")}] and ` : ""}${word} (${fmt(amountWon(0))})${words}`;
		} else if (entry?.type === "show" && hole) {
			const first =
				amountWon(0) > 0
					? `won (${fmt(amountWon(0))}) with ${describe(s.seat, record.board)}`
					: `lost with ${describe(s.seat, record.board)}`;
			// The second run has hand words only when it was dealt from the flop:
			// true of all 189 real run-it-twice hands checked.
			const words =
				split === 0 ? ` with ${describe(s.seat, second ?? {})}` : "";
			const rest = second
				? `, and ${amountWon(1) > 0 ? `won (${fmt(amountWon(1))})` : "lost"}${words}`
				: "";
			outcome = `showed [${hole.join(" ")}] and ${first}${rest}`;
		} else outcome = s.cards ? `mucked [${s.cards.join(" ")}]` : "mucked";
		out.push(`Seat ${s.seat}: ${s.name}${position} ${outcome}`);
	}
	return `${out.join("\n")}\n`;
}
