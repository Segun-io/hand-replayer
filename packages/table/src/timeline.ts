import {
	boardCards,
	type Card,
	type Estimate,
	type HandRecord,
	holeCards,
	mucks,
	type Payout,
	type Pot,
	payout,
	rankShowdown,
	replay,
	type State,
	type Street,
} from "@hand-replayer/engine";
import { clockwiseFrom, positionNames } from "./positions";
import { type TurnStats, turnStats } from "./turn";

/**
 * What a step shows:
 * - `deal`: hole cards go out, before any chip moves.
 * - `posts`: every blind, ante and straddle, together.
 * - `action`: one fold, check, call, bet or raise.
 * - `street`: bets go to the pot and the flop, turn or river is dealt.
 * - `showdown`: hands are shown or mucked.
 * - `award`: the pot goes to the winner or winners.
 *
 * A hand run twice (see `Timeline.runs`) has the same kinds: after the first
 * run's `award` come the `street` steps that deal the second run, and then a
 * second `award`. The steps of one run name it in `Frame.run`.
 */
export type StepKind =
	| "deal"
	| "posts"
	| "action"
	| "street"
	| "showdown"
	| "award";

/** A place chips can be: a seat's stack, the bet in front of a seat, the pot. */
export type Anchor = { at: "stack" | "bet"; seat: number } | { at: "pot" };

/**
 * One animation between two steps. `begin` and `finish` are fractions of the
 * frame's tween, from 0 at `frame.start` to 1 at `frame.settled`, so each is
 * a moment on the timeline: `start + begin * (settled - start)`, and the same
 * with `finish`. They are the moments a card touches down or a pot leaves,
 * where a sound would hang (issue #109).
 */
export type Tween = { begin: number; finish: number } & (
	| { type: "chips"; from: Anchor; to: Anchor; amount: number }
	| { type: "dealHole" | "flip" | "muck"; seat: number }
	/** `run` is 2 for a card of the second run of a hand run twice. */
	| { type: "dealBoard"; index: number; run?: 2 }
	/**
	 * In a hand run twice: the board's one row parts into a row for each run,
	 * while the hands are turned over.
	 */
	| { type: "fork" }
);

export interface Frame {
	/** Index of this step; `timeline.frames[step]` is this frame. */
	step: number;
	kind: StepKind;
	street: Street;
	/**
	 * When the move into this step starts, in ms at normal speed. From this
	 * moment the step's action is announced: its tag is up, and the chips it
	 * moves have left their stack.
	 */
	start: number;
	/**
	 * When every tween has finished and the step stands still: `INSTANT` after
	 * `start` for a fold, a betting action or the blinds.
	 */
	settled: number;
	/** When the next step starts. */
	end: number;
	/**
	 * Index into `timeline.states` of the engine state this step shows, for
	 * asking the engine about the step, for example its `stats`.
	 */
	state: number;
	/** Indices into `record.actions` this step shows; several for `posts`. */
	actions: number[];
	/**
	 * In a hand run twice, the run a step belongs to when it belongs to one:
	 * the `street` steps that deal a run's own cards, and the run's `award`.
	 * Left out on every other step (the streets both runs share among them),
	 * and on every step of a hand that was not run twice.
	 */
	run?: 1 | 2;
	/** The note on this step's action, from `record.notes`. */
	note: string | null;
	/**
	 * How long the step stands still once it has settled so that its note can
	 * be read, in ms of real time at any speed (see `readingTime`); 0 when the
	 * step has no note. See `holdLength`.
	 */
	read: number;
	tweens: Tween[];
}

export interface Tag {
	/** "Raise", "Call", "All-in", "Wins" and so on. */
	label: string;
	tone: "plain" | "muted" | "danger" | "win";
	/** Shown after the label, for "Wins". */
	amount?: number;
	/** True when the tag belongs to the action of the current step. */
	fresh: boolean;
	/**
	 * On "Wins" in a hand run twice: the runs the seat won or shared, in
	 * order. `amount` is then what the seat has won on those runs together.
	 */
	runs?: (1 | 2)[];
}

/** How one seat looks when a step has settled. */
interface SeatStill {
	stack: number;
	bet: number;
	cards: "none" | "down" | "up";
	folded: boolean;
	allIn: boolean;
	tag: Tag | null;
}

/** How the table looks when a step has settled. */
interface Still {
	seats: Record<number, SeatStill>;
	board: number;
	/**
	 * In a hand run twice: how many slots of the second run's board are filled,
	 * counting the cards it shares with the first; 0 until its first own card.
	 */
	second: number;
	/** In a hand run twice: whether the board has parted into a row for each run. */
	fork: boolean;
	pots: Pot[];
	/** Chips already in the middle: the pot without the bets still in front of seats. */
	potChips: number;
	toAct: number | null;
}

/**
 * How the hand ended, as far as the record tells:
 * - `unfinished`: the betting or the board is not complete (the editor's
 *   case). The timeline stops at the last action.
 * - `awarded`: every pot has a winner. `awards` is what each seat collects,
 *   and the last step pushes the pots. In a hand run twice `runs` is what
 *   each run pays, first then second; the two add up to `awards`, and each
 *   run has its own award step.
 * - `undecided`: the hand is over, but the record does not say who won every
 *   pot and the known cards can't settle it. No pot is pushed and nobody is
 *   named winner; the last step's scene has `undecided` set.
 */
export type Outcome =
	| { kind: "unfinished" }
	| {
			kind: "awarded";
			awards: Record<number, number>;
			runs?: [Record<number, number>, Record<number, number>];
			/**
			 * Set when the amounts are the engine's estimate of what the site
			 * paid, which the history may pay otherwise: why, as
			 * `Payout.estimates` says (never empty).
			 */
			estimates?: Estimate[];
	  }
	| { kind: "undecided" };

/**
 * Every bet size and every set of pots the hand shows at some step, and the
 * to-act figures of every step. The renderer keeps room for the widest of
 * them, so the table is laid out once for the hand and does not move when a
 * large bet appears, nor when the to-act callout is drawn or hidden.
 */
export interface HandAmounts {
	/** Each amount that stands in front of a seat at some step. */
	bets: number[];
	/** Each list of main and side pot amounts the hand goes through. */
	pots: number[][];
	/**
	 * The figures the to-act callout shows on each step (`turnStats`). The
	 * layout keeps the callout's room beside every seat from them whether or
	 * not the callout is drawn (issue #161).
	 */
	turn: TurnStats;
}

export interface Timeline {
	record: HandRecord;
	/** The engine's states for the record, from `replay`. */
	states: State[];
	/** One frame per step, in order. */
	frames: Frame[];
	/** Length of the whole replay in ms at normal speed. */
	duration: number;
	outcome: Outcome;
	/**
	 * Set when the hand was run twice: it went to a showdown and the record
	 * has a second board of five cards, which is when the engine splits the
	 * pots between two runs. `boards` are the five cards of each run and
	 * `shared` is how many of them, from the flop on, the two have in common:
	 * the cards dealt before the hand was run twice. Left out for every other
	 * hand, whose timeline is the same as if the record had no second board.
	 */
	runs?: { shared: number; boards: [Card[], Card[]] };
	amounts: HandAmounts;
	/** Settled looks, one per frame. Read them through `sceneAt`. */
	stills: Still[];
	/** Hole cards known for each seat, from the seat or from the showdown. */
	known: Record<number, readonly [Card, Card] | null>;
	/**
	 * The step at which the record shows each seat's cards: the showdown step
	 * that turns a hand over, and for a seat that folds and shows, its fold or
	 * the step after the betting (see `showsLate`). A seat the record never
	 * shows has no entry. It is what the hand showed, so it is the same
	 * whatever `showCards` is.
	 */
	shownAt: Record<number, number>;
	/**
	 * The first step on which each seat's cards are face up in this view, or
	 * null when they never are. From that step on the cards have been seen, so
	 * a number may rest on them. With `showCards` at `known` it is step 0 for
	 * every hand the record knows; at `shown` it is step 0 for the hero and
	 * `shownAt` for everyone else.
	 */
	faceUpFrom: Record<number, number | null>;
	positions: Record<number, string>;
}

/**
 * Which hole cards are face up, and from when:
 * - `shown`: the hand as it was seen at the table. The hero's cards are face
 *   up from the deal; another seat's turn up at the step where the record
 *   shows them (`Timeline.shownAt`), and a hand that was mucked or never
 *   shown stays face down, also when the record knows it.
 * - `known`: every hand the record knows is face up from the deal, for study.
 *
 * Only the cards differ: the steps, their times, the chips and the awards are
 * the same in both.
 */
export type ShowCards = "shown" | "known";

export interface TimelineOptions {
	/** `shown` when left out. */
	showCards?: ShowCards;
}

/**
 * Whether a player of this hand who folded and showed did so after the
 * betting, not as they folded. The record keeps a fold and a `show` entry
 * for both, so the site the hand was imported from decides:
 * - GGPoker writes such a player's `shows` line after the last action, and
 *   after the last card when the board was still to come. So the cards turn
 *   up on the showdown that ends the hand, or else on the step that pays the
 *   pot (the last one, in a hand run twice).
 * - PokerStars writes the cards on the fold's own line (`folds [As Ks]`),
 *   and a hand with no source (one built in the editor) has no later moment
 *   to give, so the cards turn up on the fold.
 */
export const showsLate = (record: HandRecord) =>
	record.source?.site === "GGPoker";

/**
 * What sets a step's times: its kind, and for an action step whether it is a
 * fold, or a step on which the record shows a hand (a fold that shows its
 * cards). See `timingAt`.
 */
export type Timing = StepKind | "fold" | "show";

/**
 * How long anything moved by a fold, a betting action or the blinds takes, in
 * ms at normal speed: the "instant" of the table's brief (`docs/design/table.md`,
 * "Motion"), long enough to see where a chip came from and over before it can
 * be watched.
 */
export const INSTANT = 100;

/**
 * Tween and hold time of each kind of step, in ms at normal speed: the motion
 * table of the brief, which `motion.test.ts` reads and compares. The moves
 * are short, so the hold sets the pace: how long a step stands to be read.
 */
export const DURATIONS: Record<Timing, { tween: number; hold: number }> = {
	deal: { tween: 500, hold: 300 },
	posts: { tween: INSTANT, hold: 600 },
	fold: { tween: INSTANT, hold: 500 },
	action: { tween: INSTANT, hold: 1500 },
	show: { tween: 300, hold: 700 },
	street: { tween: 600, hold: 700 },
	showdown: { tween: 400, hold: 1100 },
	award: { tween: 500, hold: 1500 },
};

/**
 * Which of `DURATIONS` times step `step`. It follows from the record alone,
 * not from which way up the cards are drawn (`showCards`), so both views of
 * a hand run on the same clock: an action step is a `show` when the record
 * shows a hand on it (`shownAt`), a `fold` when its action is a fold, and an
 * `action` otherwise.
 */
export function timingAt(
	{ record, frames, shownAt }: Pick<Timeline, "record" | "frames" | "shownAt">,
	step: number,
): Timing {
	const frame = frames[step];
	if (frame.kind !== "action") return frame.kind;
	if (Object.values(shownAt).includes(step)) return "show";
	return record.actions[frame.actions[0]]?.type === "fold" ? "fold" : "action";
}

/**
 * How far towards the middle of the table cards go as they leave, as a share
 * of the way: a fold's, which are gone in `INSTANT`, and a hand mucked at
 * the showdown, which has the showdown's time.
 */
const LEAVES = { fold: 0.2, muck: 0.6 };

/**
 * The reading time of a note: a floor, then so much a character, up to a cap.
 * A note shown a page at a time gives each page at least `page` of it.
 */
export const READING = {
	floor: 2000,
	base: 1000,
	perChar: 50,
	cap: 15000,
	page: 1000,
};

/**
 * How long a note stays on screen once its step has settled, in ms of real
 * time: 1 s and 50 ms a character (20 characters a second, an ordinary
 * reading pace), at least 2 s and at most 15 s, in whole tenths of a second.
 * It is the viewer's time to read, so the replay's speed does not shorten it.
 */
export function readingTime(note: string | null): number {
	const chars = Array.from(note?.trim() ?? "").length;
	// A note of only white space has nothing to read, and isn't drawn.
	if (!chars) return 0;
	const ms = READING.base + READING.perChar * chars;
	return (
		Math.ceil(Math.min(READING.cap, Math.max(READING.floor, ms)) / 100) * 100
	);
}

const sum = (ns: readonly number[]) => ns.reduce((a, b) => a + b, 0);
const potTotal = (pots: readonly Pot[]) => sum(pots.map((p) => p.amount));
const plain = (label: string): Tag => ({ label, tone: "plain", fresh: true });
const ALL_IN: Tag = { label: "All-in", tone: "danger", fresh: true };
/** The quiet tag of a folded seat whose shown cards are still on it. */
const FOLDED: Tag = { label: "Fold", tone: "muted", fresh: false };

const POST_LABELS = {
	straddle: "Straddle",
	bb: "BB",
	sb: "SB",
	extraBb: "Post",
	dead: "Post",
	ante: null,
} as const;

/**
 * Turns a hand record into frames, one per step, with the tweens that lead
 * into each. Every amount, pot and turn comes from the engine's `replay`;
 * nothing here decides poker rules. Throws what `replay` throws when the
 * record is not valid.
 *
 * A hand that is not finished (the editor's case) ends at its last action,
 * with no showdown or award step.
 *
 * At a showdown the pots go where the record says: a player who mucks gives
 * up the pot, a pot with one player left goes to that player whether or not
 * they showed, and a pot with several players left goes to the best hand
 * only when all of their hands are known. A hand the record happens to know
 * is never compared with one it doesn't: such a hand ends `undecided`, with
 * no award step. See `Outcome`.
 */
export function buildTimeline(
	record: HandRecord,
	options: TimelineOptions = {},
): Timeline {
	const states = replay(record);
	const seatNumbers = record.seats.map((s) => s.seat);
	const known: Timeline["known"] = {};
	for (const s of record.seats)
		known[s.seat] = holeCards(record, s.seat) ?? null;
	const all = options.showCards === "known";
	const shownFromDeal = (seat: number) =>
		!!known[seat] && (all || seat === record.heroSeat);
	/** Whether the record says the seat showed its cards, and knows them. */
	const shows = (seat: number) =>
		!!known[seat] &&
		!!record.showdown?.some((e) => e.seat === seat && e.type === "show");
	const shownAt: Timeline["shownAt"] = {};
	const late = showsLate(record);
	/** Folded seats that show after the betting, in the order they folded. */
	const showLater: number[] = [];

	const frames: Frame[] = [];
	const stills: Still[] = [];
	/** The engine state the step being built shows. */
	let stateIndex = 0;
	const push = (
		kind: StepKind,
		still: Still,
		tweens: Tween[],
		street: Street,
		actions: number[] = [],
		run?: 1 | 2,
	) => {
		const notes = actions
			.map((i) => record.notes?.[i])
			.filter((n): n is string => !!n);
		const note = notes.length ? notes.join(" ") : null;
		frames.push({
			step: frames.length,
			kind,
			street,
			// The times are set once every step is known: see below.
			start: 0,
			settled: 0,
			end: 0,
			state: stateIndex,
			actions,
			note,
			read: readingTime(note),
			tweens,
			...(run && { run }),
		});
		stills.push(still);
	};
	const last = () => stills[stills.length - 1];

	/** The settled look of an engine state, keeping cards and tags from before. */
	const fromState = (s: State, before: Still): Still => {
		const seats: Still["seats"] = {};
		for (const p of s.players) {
			const was = before.seats[p.seat];
			seats[p.seat] = {
				stack: p.stack,
				bet: p.bet,
				// A hand that was shown at its fold stays on the folded seat.
				cards:
					p.folded && !(was.folded && was.cards === "up") ? "none" : was.cards,
				folded: p.folded,
				allIn: p.allIn,
				tag: was.tag && { ...was.tag, fresh: false },
			};
		}
		const total = potTotal(s.pots);
		return {
			seats,
			board: s.board.length,
			second: before.second,
			fork: before.fork,
			pots: s.pots,
			potChips: total - sum(s.players.map((p) => p.bet)),
			toAct: s.toAct,
		};
	};

	/** Chip flights that explain how stacks and bets changed between two looks. */
	const chipMoves = (before: Still, after: Still): Tween[] => {
		const moves: Tween[] = [];
		const chips = (from: Anchor, to: Anchor, amount: number) => {
			if (amount > 0)
				moves.push({ type: "chips", from, to, amount, begin: 0, finish: 1 });
		};
		for (const seat of seatNumbers) {
			const a = before.seats[seat];
			const b = after.seats[seat];
			const paid = a.stack - b.stack;
			const toBet = b.bet - a.bet;
			if (paid > 0) {
				chips(
					{ at: "stack", seat },
					{ at: "bet", seat },
					Math.min(paid, toBet),
				);
				// Antes and dead blinds go straight to the pot.
				chips({ at: "stack", seat }, { at: "pot" }, paid - Math.max(toBet, 0));
			} else chips({ at: "bet", seat }, { at: "stack", seat }, -paid);
		}
		return moves;
	};

	/** Flights that carry every bet on the table into the pot. */
	const collect = (before: Still, finish: number): Tween[] =>
		seatNumbers
			.filter((seat) => before.seats[seat].bet > 0)
			.map((seat) => ({
				type: "chips",
				from: { at: "bet", seat },
				to: { at: "pot" },
				amount: before.seats[seat].bet,
				begin: 0,
				finish,
			}));

	// Step 0: the deal.
	const dealOrder = clockwiseFrom(seatNumbers, record.buttonSeat);
	const dealt: Still = {
		seats: Object.fromEntries(
			states[0].players.map((p) => [
				p.seat,
				{
					stack: p.stack,
					bet: 0,
					cards: shownFromDeal(p.seat) ? "up" : "down",
					folded: false,
					allIn: false,
					tag: null,
				} satisfies SeatStill,
			]),
		),
		board: 0,
		second: 0,
		fork: false,
		pots: [],
		potChips: 0,
		toAct: null,
	};
	push(
		"deal",
		dealt,
		dealOrder.map((seat, i) => ({
			type: "dealHole",
			seat,
			begin: (i / dealOrder.length) * 0.6,
			finish: (i / dealOrder.length) * 0.6 + 0.4,
		})),
		"preflop",
	);

	// Step 1: blinds, antes and straddles, together.
	const firstAction = record.actions.findIndex((a) => a.type !== "post");
	const postCount = firstAction < 0 ? record.actions.length : firstAction;
	let actionIndex = 0;
	if (postCount > 0) {
		stateIndex = postCount;
		const still = fromState(states[postCount], last());
		const rank = Object.keys(POST_LABELS);
		for (const seat of seatNumbers) {
			const kinds = record.actions
				.slice(0, postCount)
				.flatMap((a) => (a.type === "post" && a.seat === seat ? [a.kind] : []))
				.sort((a, b) => rank.indexOf(a) - rank.indexOf(b));
			const label = kinds.length ? POST_LABELS[kinds[0]] : null;
			still.seats[seat].tag = still.seats[seat].allIn
				? ALL_IN
				: label
					? plain(label)
					: null;
		}
		push(
			"posts",
			still,
			chipMoves(last(), still),
			"preflop",
			Array.from({ length: postCount }, (_, i) => i),
		);
		actionIndex = postCount;
	}

	const final = states[states.length - 1];
	const contenders = final.players.filter((p) => !p.folded).map((p) => p.seat);
	const ended =
		postCount > 0 &&
		final.toAct === null &&
		(contenders.length === 1 || final.board.length === 5);
	const isShowdown = ended && contenders.length > 1;
	const mucked = (seat: number) => mucks(record, seat);

	// A hand run twice: the same test the engine splits the pots by (a second
	// board of five cards, see `rankShowdown`), at a showdown.
	const boards: [Card[], Card[]] = [
		boardCards(record.board),
		boardCards(record.secondBoard),
	];
	const twice = isShowdown && boards[1].length === 5;
	/** The cards both runs have, dealt before the hand was run twice. */
	let shared = 0;
	while (twice && shared < 5 && boards[0][shared] === boards[1][shared])
		shared++;
	/** The step on which the board parts into two rows, when there is one. */
	let forkStep = -1;

	/**
	 * `allIn` is the showdown before the board runs out, when everyone left is
	 * all in: known hands turn over, and the bets stay where they are. `end` is
	 * the showdown after the last bet or the last card: the bets go in, known
	 * hands turn over, and mucked hands leave. A hand is mucked only at the
	 * end, known or not.
	 */
	const showdown = (when: "allIn" | "end") => {
		const collectBets = when === "end";
		const before = last();
		const flipAt = collectBets && collect(before, 1).length ? 0.4 : 0;
		const tweens: Tween[] = collectBets ? collect(before, 0.4) : [];
		// Run twice: the rows part as the hands turn over, before any card that
		// only one run has is dealt.
		if (twice && when === "allIn" && before.board <= shared) {
			forkStep = frames.length;
			tweens.push({ type: "fork", begin: 0, finish: 1 });
		}
		const seats: Still["seats"] = {};
		for (const seat of seatNumbers) {
			const was = before.seats[seat];
			const next: SeatStill = {
				...was,
				bet: collectBets ? 0 : was.bet,
				tag: was.tag && { ...was.tag, fresh: false },
			};
			if (contenders.includes(seat)) {
				if (mucked(seat)) {
					if (when === "end") {
						next.cards = "none";
						next.tag = { label: "Muck", tone: "muted", fresh: true };
						tweens.push({ type: "muck", seat, begin: flipAt, finish: 1 });
					}
				} else if (shows(seat)) {
					shownAt[seat] ??= frames.length;
					if (was.cards === "down") {
						next.cards = "up";
						tweens.push({ type: "flip", seat, begin: flipAt, finish: 1 });
					}
				}
			}
			seats[seat] = next;
		}
		push(
			"showdown",
			{
				...before,
				seats,
				potChips: collectBets ? potTotal(before.pots) : before.potChips,
				toAct: null,
			},
			tweens,
			states[stateIndex].street,
		);
	};

	let revealed = false;
	while (stateIndex + 1 < states.length) {
		const state = states[++stateIndex];
		const before = last();
		if (state.board.length > before.board) {
			// A new street: the bets go in, then the cards come.
			const still = fromState(state, before);
			for (const seat of seatNumbers) {
				const s = still.seats[seat];
				s.tag = s.allIn && !s.folded ? { ...ALL_IN, fresh: false } : null;
			}
			const cards = Array.from(
				{ length: state.board.length - before.board },
				(_, i): Tween => ({
					type: "dealBoard",
					index: before.board + i,
					begin: 0.4 + i * 0.15,
					finish: 0.7 + i * 0.15,
				}),
			);
			push(
				"street",
				still,
				[...collect(before, 0.4), ...cards],
				state.street,
				[],
				// Run twice: a street past the shared cards is the first run's.
				twice && state.board.length > shared ? 1 : undefined,
			);
		} else {
			const action = record.actions[actionIndex];
			const still = fromState(state, before);
			const seat = still.seats[action.seat];
			const tweens = chipMoves(before, still);
			if (action.type === "fold") {
				seat.tag = { label: "Fold", tone: "muted", fresh: true };
				const had = before.seats[action.seat].cards;
				const atFold = shows(action.seat) && !late;
				if (atFold) shownAt[action.seat] = frames.length;
				else if (shows(action.seat)) showLater.push(action.seat);
				// A player who folds and shows: the cards turn over and stay. With
				// every known hand face up from the deal they leave, as any fold's,
				// and so do the cards of a player who shows only after the betting.
				if (atFold && !all) {
					seat.cards = "up";
					if (had === "down")
						tweens.push({
							type: "flip",
							seat: action.seat,
							begin: 0,
							finish: 1,
						});
				} else if (had !== "none")
					tweens.push({ type: "muck", seat: action.seat, begin: 0, finish: 1 });
			} else
				seat.tag = seat.allIn
					? ALL_IN
					: plain(action.type[0].toUpperCase() + action.type.slice(1));
			push("action", still, tweens, state.street, [actionIndex]);
			actionIndex++;
		}
		// Everyone left is all in: show the hands before the board runs out.
		if (
			isShowdown &&
			!revealed &&
			actionIndex === record.actions.length &&
			stateIndex + 1 < states.length
		) {
			showdown("allIn");
			revealed = true;
		}
	}
	if (isShowdown && (!revealed || contenders.some(mucked))) showdown("end");

	/**
	 * The step that pushes pots to their winners: the whole pot, or one run's
	 * share of it, with `left` the pots still in the middle afterwards.
	 */
	const award = (
		awards: Record<number, number>,
		left: Pot[] = [],
		run?: 1 | 2,
	) => {
		const before = last();
		const bets = collect(before, 0.35);
		const seats: Still["seats"] = {};
		const tweens: Tween[] = [...bets];
		for (const seat of seatNumbers) {
			const was = before.seats[seat];
			const won = awards[seat] ?? 0;
			// What the seat won on the first run stays on its tag.
			const earlier = run === 2 && was.tag?.tone === "win" ? was.tag : null;
			seats[seat] = {
				...was,
				stack: was.stack + won,
				bet: 0,
				tag: won
					? {
							label: "Wins",
							tone: "win",
							amount: won + (earlier?.amount ?? 0),
							fresh: true,
							...(run && { runs: [...(earlier?.runs ?? []), run] }),
						}
					: was.tag && { ...was.tag, fresh: false },
			};
			if (won)
				tweens.push({
					type: "chips",
					from: { at: "pot" },
					to: { at: "stack", seat },
					amount: won,
					begin: bets.length ? 0.45 : 0,
					finish: 1,
				});
		}
		push(
			"award",
			{
				...before,
				seats,
				pots: left,
				potChips: potTotal(left),
				toAct: null,
			},
			tweens,
			final.street,
			[],
			run,
		);
	};

	/**
	 * The steps that deal the second run, one street a step, after the first
	 * run. No bet is left to collect: the first run's streets took them in.
	 * The tags stay, so the first run's winner is still marked.
	 */
	const dealSecondRun = () => {
		for (const [street, upTo] of [
			["flop", 3],
			["turn", 4],
			["river", 5],
		] as const) {
			if (upTo <= shared) continue;
			const before = last();
			const from = Math.max(before.second, shared);
			push(
				"street",
				{
					...before,
					seats: Object.fromEntries(
						seatNumbers.map((seat) => {
							const was = before.seats[seat];
							return [
								seat,
								{ ...was, tag: was.tag && { ...was.tag, fresh: false } },
							];
						}),
					),
					second: upTo,
				},
				Array.from(
					{ length: upTo - from },
					(_, i): Tween => ({
						type: "dealBoard",
						index: from + i,
						run: 2,
						begin: 0.4 + i * 0.15,
						finish: 0.7 + i * 0.15,
					}),
				),
				street,
				[],
				2,
			);
		}
	};

	let outcome: Outcome = { kind: "unfinished" };
	if (ended) {
		// Which hands are ranked, and how, is the engine's `rankShowdown`, the
		// rule the importers check a history's winners by.
		const ranks = rankShowdown(record, final.pots);
		// What each pot pays is the engine's `payout`, by the rule of the site
		// the hand came from (#97).
		let paid: Payout | null = null;
		if (ranks && (!twice || ranks.secondRank))
			try {
				paid = payout(record, final, ranks);
			} catch {
				// A rake larger than the pot: the record can't be paid out.
				paid = null;
			}
		const estimates = paid?.estimates.length
			? { estimates: paid.estimates }
			: {};
		if (twice) {
			// Each run pays its share of the pots when its board is complete.
			if (paid)
				award(
					paid.runs[0],
					final.pots.map((pot, k) => ({
						...pot,
						amount: (paid as Payout).pots[k].shares[1],
					})),
					1,
				);
			dealSecondRun();
			if (paid) award(paid.runs[1], [], 2);
			outcome = paid
				? {
						kind: "awarded",
						awards: paid.awards,
						runs: [paid.runs[0], paid.runs[1]],
						...estimates,
					}
				: { kind: "undecided" };
		} else {
			outcome = paid
				? { kind: "awarded", awards: paid.awards, ...estimates }
				: { kind: "undecided" };
			if (paid) award(paid.awards);
		}
	}
	// Folded players who showed after the betting (`showsLate`): their cards,
	// which left at the fold, come back face up and stay to the end.
	if (showLater.length) {
		const kinds = frames.map((f) => f.kind);
		const ending = kinds.lastIndexOf("showdown");
		const paying = kinds.lastIndexOf("award");
		// The showdown that ends the hand, after the last card. A showdown
		// before the board has run out is not it, and nor is the one a hand run
		// twice has between its runs.
		const atShowdown = !twice && ending >= 0 && stills[ending].board === 5;
		// A hand with neither step (its winner is not recorded, or it is not
		// finished) shows them on its last step.
		const step = atShowdown ? ending : paying >= 0 ? paying : frames.length - 1;
		const frame = frames[step];
		const begin =
			frame.tweens.find((tw) => tw.type === "flip" || tw.type === "muck")
				?.begin ?? 0;
		for (const seat of showLater) {
			shownAt[seat] = step;
			if (all) continue;
			// On the seat's own fold (a hand that stops there) the cards turn
			// over in place of leaving, as a fold that shows does.
			const own = frame.tweens.findIndex(
				(tw) => tw.type === "muck" && tw.seat === seat,
			);
			const had = step > 0 ? stills[step - 1].seats[seat].cards : "none";
			if (own >= 0) frame.tweens.splice(own, 1);
			if (had !== "up")
				frame.tweens.push({
					type: had === "down" ? "flip" : "dealHole",
					seat,
					begin,
					finish: 1,
				});
			for (const still of stills.slice(step))
				still.seats[seat] = { ...still.seats[seat], cards: "up" };
		}
	}

	// The times, now that every step and what it shows is known: each step has
	// the tween and the hold of its timing, one after another.
	let clock = 0;
	for (const frame of frames) {
		const { tween, hold } =
			DURATIONS[timingAt({ record, frames, shownAt }, frame.step)];
		frame.start = clock;
		frame.settled = clock + tween;
		frame.end = clock + tween + hold;
		clock = frame.end;
	}

	// Where no step turned the hands over before a card only one run has, the
	// rows are apart for the whole hand.
	if (twice)
		for (const [step, still] of stills.entries()) still.fork = step >= forkStep;

	const potLists = new Map(
		stills
			.filter((still) => still.pots.length)
			.map((still) => {
				const list = still.pots.map((p) => p.amount);
				return [list.join(), list];
			}),
	);
	const amounts: HandAmounts = {
		bets: [
			...new Set(
				stills.flatMap((still) =>
					Object.values(still.seats).flatMap((s) => (s.bet > 0 ? [s.bet] : [])),
				),
			),
		],
		pots: [...potLists.values()],
		turn: turnStats({ states, frames, record }),
	};

	return {
		record,
		states,
		frames,
		duration: clock,
		outcome,
		...(twice && { runs: { shared, boards } }),
		amounts,
		stills,
		known,
		shownAt,
		faceUpFrom: Object.fromEntries(
			seatNumbers.map((seat) => [
				seat,
				shownFromDeal(seat) ? 0 : all ? null : (shownAt[seat] ?? null),
			]),
		),
		positions: positionNames(record),
	};
}

export interface SceneCard {
	/** The card, or null when the record does not know it. */
	card: Card | null;
	/** 0 shows the back, 1 the face; in between the card is turning. */
	face: number;
	alpha: number;
	/** 0 at the seat, 1 at the middle of the table. */
	travel: number;
	/**
	 * Set on the shown cards of a player who has folded, which stay on the
	 * seat: how far they are drawn muted, up to 1. Left out on every other
	 * card.
	 */
	muted?: number;
}

export interface SceneSeat {
	seat: number;
	name: string;
	position: string;
	hero: boolean;
	stack: number;
	bet: number;
	folded: boolean;
	allIn: boolean;
	toAct: boolean;
	/**
	 * Two cards, or none when the seat has folded or mucked. A player who
	 * folded and showed keeps the shown cards (`SceneCard.muted`).
	 */
	cards: SceneCard[];
	tag: Tag | null;
}

export interface SceneBoardCard {
	card: Card;
	alpha: number;
	/** 1 when the card is still above its slot, 0 when it has landed. */
	drop: number;
}

/** The two boards of a hand run twice, for the renderer. */
export interface SceneRuns {
	/**
	 * How many cards both runs share, from the left. They are in `Scene.board`
	 * and are drawn once.
	 */
	shared: number;
	/**
	 * 0 while the board is one row, 1 once the slots after the shared cards
	 * have parted into a row for each run; in between they are parting.
	 */
	fork: number;
	/** The second run's own cards that are down, from slot `shared` on. */
	board: SceneBoardCard[];
}

export interface ChipFlight {
	from: Anchor;
	to: Anchor;
	amount: number;
	/** 0 at `from`, 1 at `to`, already eased. */
	progress: number;
}

/**
 * Everything the renderer needs to draw one moment of a hand. It is plain
 * data with no sizes or colours in it: the same scene draws at any size, in
 * either theme, in chips or big blinds.
 */
export interface Scene {
	step: number;
	kind: StepKind;
	street: Street;
	/** 0 when the move into this step starts, 1 once it has settled. */
	progress: number;
	bb: number;
	currency: string;
	buttonSeat: number;
	/** Whether any action of the hand has a note; keeps the note band stable. */
	hasNotes: boolean;
	/** The sizes of the whole hand, the same on each of its scenes. */
	amounts: HandAmounts;
	/** Seats in seat-number order. */
	seats: SceneSeat[];
	board: SceneBoardCard[];
	/**
	 * Set on every scene of a hand run twice. `board` is then the first run's
	 * board, with the cards both runs share.
	 */
	runs?: SceneRuns;
	/** Main and side pots, as the engine reports them. */
	pots: Pot[];
	/**
	 * The pot as players count it: chips in the middle plus bets on the table.
	 * It is always the sum of `pots`, and changes when they do.
	 */
	potTotal: number;
	/** Chips already in the middle. */
	potChips: number;
	flights: ChipFlight[];
	/**
	 * True on the last step of a hand that is over without the record saying
	 * who won (see `Outcome`), once the step has settled. The pot stays in the
	 * middle and the renderer says the winner is not recorded.
	 */
	undecided: boolean;
	note: string | null;
	/**
	 * How far through the time given to read `note` this moment is, from 0
	 * until its step has settled to 1 at the end of the step's hold. The
	 * renderer turns the pages of a note too long for its bubble by it.
	 */
	noteRead: number;
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const easeInOut = (t: number) =>
	t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const sameAnchor = (a: Anchor, b: Anchor) =>
	a.at === b.at && (a.at === "pot" || a.seat === (b as { seat: number }).seat);

/**
 * The board a step's numbers are about, and the cards besides it that are
 * out of the deck. For every step of a hand with one board that is the board
 * as far as it has been dealt. In a hand run twice, the steps of the second
 * run (`Frame.run` is 2) are about the second board, and the first run's own
 * cards are out of the deck it is dealt from.
 */
export function boardAt(
	timeline: Timeline,
	step: number,
): { board: Card[]; dead: Card[] } {
	const { runs, stills, frames, record } = timeline;
	if (runs && frames[step].run === 2)
		return {
			board: runs.boards[1].slice(
				0,
				Math.max(stills[step].second, runs.shared),
			),
			dead: runs.boards[0].slice(runs.shared),
		};
	return {
		board: boardCards(record.board).slice(0, stills[step].board),
		dead: [],
	};
}

/** The step on screen at time `t`: the last frame that has started. */
export function stepAt(timeline: Timeline, t: number): number {
	const { frames } = timeline;
	let step = 0;
	for (const frame of frames) if (frame.start <= t) step = frame.step;
	return step;
}

/**
 * How long `frame` stands still at `speed`, in ms of real time: its hold,
 * sped up like the rest of the hand, but never shorter than the time its
 * note takes to read.
 */
export const holdLength = (frame: Frame, speed: number) =>
	Math.max((frame.end - frame.settled) / speed, frame.read);

/**
 * How long before a betting action's hold ends the to-act highlight moves on
 * to the next player, in ms at normal speed (scaled by the speed like the
 * hold): the "hand-off" of the brief's "Motion" (issue #166).
 */
export const HAND_OFF = 500;

/**
 * How the clock came to time `t`, for `sceneAt`: played into the step's
 * hold, at `speed`, with motion or under reduced motion. A caller passes it
 * only when Play carried the clock through the step's settled moment; a
 * step taken by hand, a seek or a settled still passes nothing.
 */
export interface Played {
	speed: number;
	reduced?: boolean;
}

/**
 * When the to-act highlight of step `step` moves from the seat it was on
 * (the player who acted) to the step's own seat to act, on the timeline in
 * ms at normal speed. Without `played`, and on every step but a betting
 * action (a fold's included), it moves as the step settles. Played into the
 * hold of a check, call, bet, raise or all-in, it stays on the player who
 * acted until `HAND_OFF` over the speed, in real time, before the hold ends,
 * however long a note holds it (`holdLength`); under reduced motion, until
 * the hold ends. A hold too short for that hands off as it settles.
 */
export function handOffAt(
	timeline: Pick<Timeline, "record" | "frames">,
	step: number,
	played?: Played,
): number {
	const frame = timeline.frames[step];
	if (!played || frame.kind !== "action") return frame.settled;
	const action = timeline.record.actions[frame.actions[0]];
	if (!action || action.type === "fold") return frame.settled;
	const hold = holdLength(frame, played.speed);
	const lead = played.reduced ? 0 : HAND_OFF / played.speed;
	if (lead >= hold) return frame.settled;
	return frame.settled + (1 - lead / hold) * (frame.end - frame.settled);
}

/**
 * The timeline as it plays where its notes aren't shown, such as a video made
 * with Notes off: the same steps at the same times, with no note and so no
 * step held to read one. A step's time goes to a note only where it can be
 * read.
 */
export const withoutNotes = (timeline: Timeline): Timeline => ({
	...timeline,
	frames: timeline.frames.map((f) => ({ ...f, note: null, read: 0 })),
});

/** How long the hand plays at `speed`, in ms of real time. */
export function playLength(timeline: Timeline, speed: number): number {
	return sum(
		timeline.frames.map(
			(f) => (f.settled - f.start) / speed + holdLength(f, speed),
		),
	);
}

/**
 * The real time, in ms from the start of the hand played at `speed`, at
 * which the timeline reaches `t`. Moves play at `speed`; a step's hold is
 * stretched to `holdLength`, so a note stays up long enough to read.
 */
export function realTimeAt(
	timeline: Timeline,
	t: number,
	speed: number,
): number {
	let real = 0;
	for (const f of timeline.frames) {
		const tween = (f.settled - f.start) / speed;
		const hold = holdLength(f, speed);
		if (t < f.settled) return real + Math.max(0, t - f.start) / speed;
		if (t < f.end)
			return real + tween + ((t - f.settled) / (f.end - f.settled)) * hold;
		real += tween + hold;
	}
	return real;
}

/**
 * The time on the timeline (ms at normal speed) that the hand played at
 * `speed` reaches after `real` ms: the inverse of `realTimeAt`, clamped to
 * the timeline. The page's clock and every frame of a video come from it.
 */
export function timelineTimeAt(
	timeline: Timeline,
	real: number,
	speed: number,
): number {
	let left = Math.max(0, real);
	for (const f of timeline.frames) {
		const tween = (f.settled - f.start) / speed;
		const hold = holdLength(f, speed);
		if (left < tween) return f.start + left * speed;
		left -= tween;
		if (left < hold) return f.settled + (left / hold) * (f.end - f.settled);
		left -= hold;
	}
	return timeline.duration;
}

/** Moves time `t` on by `delta` ms of real time, played at `speed`. */
export const advance = (
	timeline: Timeline,
	t: number,
	delta: number,
	speed: number,
) => timelineTimeAt(timeline, realTimeAt(timeline, t, speed) + delta, speed);

/**
 * The scene at time `t` (ms at normal speed, clamped to the timeline). At a
 * frame's `settled` time the scene is the step standing still; before that
 * it is part way through the frame's tweens.
 *
 * The to-act bar is on the player who acts while the step's move runs, and
 * on the step's own seat to act once it has settled. With `played`, the
 * clock having played into the step's hold, it moves at the hand-off
 * instead (`handOffAt`): shortly before the next player acts, not as the
 * action before lands. Nothing else in the scene depends on `played`.
 *
 * A number changes when chips leave it or land on it, never in between, so
 * at every moment stacks, bets, the pot and the chips in flight add up to
 * the chips in play.
 */
export function sceneAt(timeline: Timeline, t: number, played?: Played): Scene {
	const { record, frames, stills, known, positions } = timeline;
	const frame = frames[stepAt(timeline, t)];
	// Whose turn the bar shows: the player who acted, until the hand-off.
	const handedOff = t >= handOffAt(timeline, frame.step, played);
	const progress = clamp(
		(t - frame.start) / Math.max(1, frame.settled - frame.start),
	);
	const next = stills[frame.step];
	const started = progress > 0;
	const settled = progress >= 1;
	// Before the deal the table is set but nobody holds cards.
	const prev: Still = stills[frame.step - 1] ?? {
		...next,
		seats: Object.fromEntries(
			Object.entries(next.seats).map(([seat, s]) => [
				seat,
				{ ...s, cards: "none" },
			]),
		),
	};
	const local = (tween: Tween) =>
		clamp((progress - tween.begin) / (tween.finish - tween.begin));
	const chips = frame.tweens.filter((tw) => tw.type === "chips");
	/** The amount at an anchor: what was there, less what left, plus what landed. */
	const amountAt = (anchor: Anchor, before: number, after: number) => {
		if (settled) return after;
		let amount = before;
		for (const tw of chips) {
			if (sameAnchor(tw.from, anchor) && progress > tw.begin)
				amount -= tw.amount;
			if (sameAnchor(tw.to, anchor) && progress >= tw.finish)
				amount += tw.amount;
		}
		return amount;
	};

	const seats = [...record.seats]
		.sort((a, b) => a.seat - b.seat)
		.map((s): SceneSeat => {
			const a = prev.seats[s.seat];
			const b = next.seats[s.seat];
			const now = started ? b : a;
			const tween = frame.tweens.find(
				(tw) =>
					(tw.type === "dealHole" ||
						tw.type === "flip" ||
						tw.type === "muck") &&
					tw.seat === s.seat,
			);
			const q = tween ? local(tween) : started ? 1 : 0;
			const state = q >= 1 ? b.cards : a.cards;
			const hole = known[s.seat];
			let card: Omit<SceneCard, "card"> | null =
				state === "none"
					? null
					: { face: state === "up" ? 1 : 0, alpha: 1, travel: 0 };
			if (tween && q > 0 && q < 1) {
				const face =
					(tween.type === "muck" ? a.cards : b.cards) === "up" ? 1 : 0;
				if (tween.type === "dealHole")
					card = { face, alpha: clamp(q * 3), travel: 1 - easeOut(q) };
				else if (tween.type === "muck")
					card = {
						face,
						alpha: 1 - q,
						travel:
							easeOut(q) * LEAVES[frame.kind === "action" ? "fold" : "muck"],
					};
				else card = { face: q, alpha: 1, travel: 0 };
			}
			// The shown cards of a player who has folded stay on the seat. They
			// are muted, and the seat keeps a quiet fold tag when it has no
			// other, so that it never reads as a hand still in.
			const kept = now.folded && now.cards === "up";
			if (kept && card)
				card = {
					...card,
					// Cards that come back are muted as they arrive; cards that
					// turn over or stay at the fold become so over the step.
					muted:
						(a.folded && a.cards === "up") || tween?.type === "dealHole"
							? 1
							: tween
								? q
								: progress,
				};
			return {
				seat: s.seat,
				name: s.name,
				position: positions[s.seat] ?? "",
				hero: s.seat === record.heroSeat,
				stack: amountAt({ at: "stack", seat: s.seat }, a.stack, b.stack),
				bet: amountAt({ at: "bet", seat: s.seat }, a.bet, b.bet),
				folded: now.folded,
				allIn: now.allIn,
				toAct: (settled && handedOff ? next : prev).toAct === s.seat,
				cards: card
					? [0, 1].map((i) => ({ ...card, card: hole ? hole[i] : null }))
					: [],
				tag: now.tag ?? (kept ? FOLDED : null),
			};
		});

	/** The cards of a board that are down, from slot `from` to before `to`. */
	const dealt = (cards: Card[], from: number, to: number, run?: 2) => {
		const down: SceneBoardCard[] = [];
		for (let i = from; i < to; i++) {
			const tween = frame.tweens.find(
				(tw) => tw.type === "dealBoard" && tw.index === i && tw.run === run,
			);
			const q = tween ? easeOut(local(tween)) : 1;
			if (q > 0)
				down.push({ card: cards[i], alpha: clamp(q * 2), drop: 1 - q });
		}
		return down;
	};
	const board = dealt(boardCards(record.board), 0, next.board);
	let runs: SceneRuns | undefined;
	if (timeline.runs) {
		const { shared, boards } = timeline.runs;
		const parting = frame.tweens.find((tw) => tw.type === "fork");
		runs = {
			shared,
			fork: parting
				? easeInOut(local(parting))
				: (started ? next : prev).fork
					? 1
					: 0,
			board: dealt(boards[1], shared, next.second, 2),
		};
	}

	const flights = chips.flatMap((tw): ChipFlight[] => {
		const q = local(tw);
		return progress > tw.begin && q < 1
			? [
					{
						from: tw.from,
						to: tw.to,
						amount: tw.amount,
						progress: easeInOut(q),
					},
				]
			: [];
	});
	// The pot leaves whole for the winners; any rake leaves with it. In a hand
	// run twice the first run's share leaves, and what is left is the second's.
	const paid = chips.some((tw) => tw.from.at === "pot" && progress > tw.begin);
	const potChips = paid
		? next.potChips
		: amountAt({ at: "pot" }, prev.potChips, next.potChips);
	// The pots change once, when the chips that make the new pots have landed:
	// chips from a stack count when they reach the bet, and the pots empty as
	// soon as they leave for the winner. The total is read off the pots, so the
	// main and side pots always add up to it, also while an uncalled bet is on
	// its way back.
	const potsChange =
		frame.kind === "award"
			? frame.run === 1
				? paid
				: potChips === 0
			: progress >=
				Math.max(
					0,
					...chips
						.filter((tw) => tw.from.at === "stack")
						.map((tw) => tw.finish),
				);

	const pots = (started && potsChange) || settled ? next.pots : prev.pots;

	return {
		step: frame.step,
		kind: frame.kind,
		street: frame.street,
		progress,
		bb: record.bb,
		currency: record.currency,
		buttonSeat: record.buttonSeat,
		hasNotes: frames.some((f) => f.note),
		amounts: timeline.amounts,
		seats,
		board,
		...(runs && { runs }),
		pots,
		potTotal: potTotal(pots),
		potChips,
		flights,
		undecided:
			settled &&
			timeline.outcome.kind === "undecided" &&
			frame.step === frames.length - 1,
		note: (started ? frame : (frames[frame.step - 1] ?? frame)).note,
		noteRead: started
			? clamp((t - frame.settled) / Math.max(1, frame.end - frame.settled))
			: frame.step > 0
				? 1
				: 0,
	};
}
