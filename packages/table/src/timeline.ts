import {
	awardPots,
	type Card,
	evaluate,
	type HandRecord,
	type Pot,
	replay,
	type State,
	type Street,
} from "@hand-replayer/engine";
import { clockwiseFrom, positionNames } from "./positions";

/**
 * What a step shows:
 * - `deal`: hole cards go out, before any chip moves.
 * - `posts`: every blind, ante and straddle, together.
 * - `action`: one fold, check, call, bet or raise.
 * - `street`: bets go to the pot and the flop, turn or river is dealt.
 * - `showdown`: hands are shown or mucked.
 * - `award`: the pot goes to the winner or winners.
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
 * frame's tween, from 0 at `frame.start` to 1 at `frame.settled`.
 */
export type Tween = { begin: number; finish: number } & (
	| { type: "chips"; from: Anchor; to: Anchor; amount: number }
	| { type: "dealHole" | "flip" | "muck"; seat: number }
	| { type: "dealBoard"; index: number }
);

export interface Frame {
	/** Index of this step; `timeline.frames[step]` is this frame. */
	step: number;
	kind: StepKind;
	street: Street;
	/** When the move into this step starts, in ms at normal speed. */
	start: number;
	/** When every tween has finished and the step stands still. */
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
 *   and the last step pushes the pots.
 * - `undecided`: the hand is over, but the record does not say who won every
 *   pot and the known cards can't settle it. No pot is pushed and nobody is
 *   named winner; the last step's scene has `undecided` set.
 */
export type Outcome =
	| { kind: "unfinished" }
	| { kind: "awarded"; awards: Record<number, number> }
	| { kind: "undecided" };

/**
 * Every bet size and every set of pots the hand shows at some step. The
 * renderer keeps room for the widest of them, so the table is laid out once
 * for the hand and does not move when a large bet appears.
 */
export interface HandAmounts {
	/** Each amount that stands in front of a seat at some step. */
	bets: number[];
	/** Each list of main and side pot amounts the hand goes through. */
	pots: number[][];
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
	amounts: HandAmounts;
	/** Settled looks, one per frame. Read them through `sceneAt`. */
	stills: Still[];
	/** Hole cards known for each seat, from the seat or from the showdown. */
	known: Record<number, readonly [Card, Card] | null>;
	positions: Record<number, string>;
}

export interface TimelineOptions {
	/**
	 * `hero` (the default) shows only the hero's hole cards until showdown.
	 * `known` shows every hand the record knows from the deal, for study.
	 */
	showCards?: "hero" | "known";
}

/** Tween and hold time of each kind of step, in ms at normal speed. */
export const DURATIONS: Record<StepKind, { tween: number; hold: number }> = {
	deal: { tween: 700, hold: 500 },
	posts: { tween: 500, hold: 700 },
	action: { tween: 350, hold: 750 },
	street: { tween: 900, hold: 800 },
	showdown: { tween: 600, hold: 1200 },
	award: { tween: 900, hold: 1800 },
};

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

const POST_LABELS = {
	straddle: "Straddle",
	bb: "BB",
	sb: "SB",
	extraBb: "Post",
	dead: "Post",
	ante: null,
} as const;

function boardCards(board: HandRecord["board"]): Card[] {
	return [...(board.flop ?? []), board.turn, board.river].filter(
		(c): c is Card => !!c,
	);
}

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
		known[s.seat] =
			s.cards ??
			record.showdown?.find((x) => x.seat === s.seat && x.cards)?.cards ??
			null;
	const shownFromDeal = (seat: number) =>
		!!known[seat] &&
		(options.showCards === "known" || seat === record.heroSeat);

	const frames: Frame[] = [];
	const stills: Still[] = [];
	let clock = 0;
	/** The engine state the step being built shows. */
	let stateIndex = 0;
	const push = (
		kind: StepKind,
		still: Still,
		tweens: Tween[],
		street: Street,
		actions: number[] = [],
	) => {
		const { tween, hold } = DURATIONS[kind];
		const notes = actions
			.map((i) => record.notes?.[i])
			.filter((n): n is string => !!n);
		const note = notes.length ? notes.join(" ") : null;
		frames.push({
			step: frames.length,
			kind,
			street,
			start: clock,
			settled: clock + tween,
			end: clock + tween + hold,
			state: stateIndex,
			actions,
			note,
			read: readingTime(note),
			tweens,
		});
		stills.push(still);
		clock += tween + hold;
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
				cards: p.folded ? "none" : was.cards,
				folded: p.folded,
				allIn: p.allIn,
				tag: was.tag && { ...was.tag, fresh: false },
			};
		}
		const total = potTotal(s.pots);
		return {
			seats,
			board: s.board.length,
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
	const mucked = (seat: number) =>
		!!record.showdown?.some((x) => x.seat === seat && x.type === "muck");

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
				} else if (known[seat] && was.cards === "down") {
					next.cards = "up";
					tweens.push({ type: "flip", seat, begin: flipAt, finish: 1 });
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
			push("street", still, [...collect(before, 0.4), ...cards], state.street);
		} else {
			const action = record.actions[actionIndex];
			const still = fromState(state, before);
			const seat = still.seats[action.seat];
			const tweens = chipMoves(before, still);
			if (action.type === "fold") {
				seat.tag = { label: "Fold", tone: "muted", fresh: true };
				if (before.seats[action.seat].cards !== "none")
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

	let outcome: Outcome = { kind: "unfinished" };
	if (ended) {
		const board = boardCards(record.board);
		const second = record.secondBoard ? boardCards(record.secondBoard) : [];
		// A mucked hand loses to every other; a hand nobody saw is ranked only
		// when it is the one hand left in its pot, where any rank wins.
		const rankOn = (cards: Card[]) => (seat: number) => {
			const hole = known[seat];
			if (mucked(seat)) return -1;
			return hole ? evaluate([...hole, ...cards]).value : 0;
		};
		// The record settles a pot when one player is left in it, or when the
		// hands of all the players left in it are known.
		const settles = final.pots.every((pot) => {
			const left = pot.eligible.filter((seat) => !mucked(seat));
			return (
				left.length === 1 ||
				(left.length > 1 && left.every((seat) => known[seat]))
			);
		});
		let awards: Record<number, number> | null = null;
		if (settles)
			try {
				awards = awardPots(final, {
					rank: rankOn(board),
					secondRank: second.length === 5 ? rankOn(second) : undefined,
					rake: record.rake,
				});
			} catch {
				// A rake larger than the pot: the record can't be paid out.
				awards = null;
			}
		outcome = awards ? { kind: "awarded", awards } : { kind: "undecided" };
		if (awards) {
			const before = last();
			const bets = collect(before, 0.35);
			const seats: Still["seats"] = {};
			const tweens: Tween[] = [...bets];
			for (const seat of seatNumbers) {
				const was = before.seats[seat];
				const won = awards[seat] ?? 0;
				seats[seat] = {
					...was,
					stack: was.stack + won,
					bet: 0,
					tag: won
						? { label: "Wins", tone: "win", amount: won, fresh: true }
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
				{ ...before, seats, pots: [], potChips: 0, toAct: null },
				tweens,
				final.street,
			);
		}
	}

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
	};

	return {
		record,
		states,
		frames,
		duration: clock,
		outcome,
		amounts,
		stills,
		known,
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
	/** Two cards, or none when the seat has folded or mucked. */
	cards: SceneCard[];
	tag: Tag | null;
}

export interface SceneBoardCard {
	card: Card;
	alpha: number;
	/** 1 when the card is still above its slot, 0 when it has landed. */
	drop: number;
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
 * A number changes when chips leave it or land on it, never in between, so
 * at every moment stacks, bets, the pot and the chips in flight add up to
 * the chips in play.
 */
export function sceneAt(timeline: Timeline, t: number): Scene {
	const { record, frames, stills, known, positions } = timeline;
	const frame = frames[stepAt(timeline, t)];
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
					card = { face, alpha: 1 - q, travel: easeOut(q) * 0.6 };
				else card = { face: q, alpha: 1, travel: 0 };
			}
			return {
				seat: s.seat,
				name: s.name,
				position: positions[s.seat] ?? "",
				hero: s.seat === record.heroSeat,
				stack: amountAt({ at: "stack", seat: s.seat }, a.stack, b.stack),
				bet: amountAt({ at: "bet", seat: s.seat }, a.bet, b.bet),
				folded: now.folded,
				allIn: now.allIn,
				toAct: (settled ? next : prev).toAct === s.seat,
				cards: card
					? [0, 1].map((i) => ({ ...card, card: hole ? hole[i] : null }))
					: [],
				tag: now.tag,
			};
		});

	const cards = boardCards(record.board);
	const board: SceneBoardCard[] = [];
	for (let i = 0; i < next.board; i++) {
		const tween = frame.tweens.find(
			(tw) => tw.type === "dealBoard" && tw.index === i,
		);
		const q = tween ? easeOut(local(tween)) : 1;
		if (q > 0) board.push({ card: cards[i], alpha: clamp(q * 2), drop: 1 - q });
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
	// The pot leaves whole for the winners; any rake leaves with it.
	const potChips = chips.some(
		(tw) => tw.from.at === "pot" && progress > tw.begin,
	)
		? 0
		: amountAt({ at: "pot" }, prev.potChips, next.potChips);
	// The pots change once, when the chips that make the new pots have landed:
	// chips from a stack count when they reach the bet, and the pots empty as
	// soon as they leave for the winner. The total is read off the pots, so the
	// main and side pots always add up to it, also while an uncalled bet is on
	// its way back.
	const potsChange =
		frame.kind === "award"
			? potChips === 0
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
