import {
	type Card,
	formatAmount,
	type LegalAction,
	type State,
} from "@hand-replayer/engine";
import type { Timeline } from "@hand-replayer/table";
import { Button } from "@hand-replayer/ui/components/button";
import {
	type ReactNode,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	type LogRow,
	logRows,
	type Names,
	STREET_NAMES,
} from "@/replayer/hand-text";
import { Note } from "@/replayer/replay-view";
import { CardFace, field, label } from "@/replayer/ui";
import type { PickerRequest } from "./card-picker";
import { ProblemText, placeId, Segmented } from "./fields";
import {
	addAction,
	amountText,
	bbText,
	type Compiled,
	cardsInUse,
	clamp,
	commaProblem,
	type DealtStreet,
	type Draft,
	fitInsert,
	fitNote,
	historyFits,
	isMoney,
	largest,
	legalAt,
	type Next,
	NOTE_LENGTH,
	NOTE_UNITS,
	type NoteLimit,
	noteFits,
	noteLength,
	noteSize,
	type PlayAction,
	parseAmount,
	percentOfPot,
	potSized,
	potTotal,
	type Read,
	readBb,
	readPercent,
	removeFrom,
	removeStreet,
	setAmount,
	setCards,
	setNote,
	setShowdown,
	setStreet,
	undo,
	undoTarget,
} from "./model";
import { EmptyCard, handRequest } from "./setup";

/** The unit a bet is typed in. */
export type BetUnit = "chips" | "bb" | "pct";

type Change = (change: (draft: Draft) => Draft) => void;

/** The request for the picker to deal a street or change its cards. */
function streetRequest(
	draft: Draft,
	street: DealtStreet,
	onConfirm: (cards: Card[]) => void,
): PickerRequest {
	const own: readonly Card[] =
		street === "flop"
			? (draft.board.flop ?? [])
			: draft.board[street]
				? [draft.board[street] as Card]
				: [];
	const name = STREET_NAMES[street];
	return {
		title: name,
		description:
			street === "flop"
				? "Pick the three cards of the flop."
				: `Pick the ${name.toLowerCase()} card.`,
		slots: street === "flop" ? 3 : 1,
		value: own,
		used: new Set(cardsInUse(draft).filter((card) => !own.includes(card))),
		confirm: own.length
			? `Change the ${name.toLowerCase()}`
			: `Deal the ${name.toLowerCase()}`,
		onConfirm,
	};
}

/**
 * An action the timeline doesn't show, in words. A player who left the table
 * is still named: their actions are theirs, and no seat number is shown.
 */
function inWords(
	action: PlayAction,
	names: Names,
	amount: (n: number) => string,
	draft: Draft,
) {
	const who =
		names.full[action.seat] ??
		(draft.kept.unseated?.[action.seat]?.name.trim() ||
			"A player who left the table");
	switch (action.type) {
		case "fold":
			return `${who} folds`;
		case "check":
			return `${who} checks`;
		case "call":
			return `${who} calls`;
		case "bet":
			return `${who} bets ${amount(action.amount)}`;
		case "raise":
			return `${who} raises to ${amount(action.amount)}`;
	}
}

export interface ActionsProps {
	draft: Draft;
	compiled: Compiled;
	change: Change;
	pick: (request: PickerRequest) => void;
	/** The timeline on screen, of the hand as far as it can happen. */
	timeline: Timeline | null;
	names: Names;
	amount: (n: number) => string;
	/** The preview's step, and the way to move it. */
	step: number;
	onStep: (step: number) => void;
	/** The action whose editor is open, by its index in the draft. */
	selected: number | null;
	onSelect: (index: number | null) => void;
	onSetup: () => void;
}

/**
 * The Actions tab: the hand so far as a log whose rows can be edited, and
 * under it the composer, which asks for the next thing the hand needs.
 */
export function Actions(props: ActionsProps) {
	const { draft, compiled, change, timeline, names, amount } = props;
	const [unit, setUnit] = useState<BetUnit>("chips");
	const rows = useMemo(
		() => (timeline ? logRows(timeline, names, amount) : []),
		[timeline, names, amount],
	);
	const list = useRef<HTMLOListElement>(null);
	// The log follows the hand as it grows, unless a row is being edited.
	const editing = props.selected !== null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: scrolls when the hand grows.
	useEffect(() => {
		const element = list.current;
		if (element && !editing) element.scrollTop = element.scrollHeight;
	}, [rows.length, draft.actions.length, editing]);

	const problemAt = (id: string) =>
		compiled.problems.find((p) => p.at.tab === "actions" && p.at.id === id)
			?.message;
	const unapplied = draft.actions.slice(compiled.applied);
	const boardProblem = compiled.problems.find(
		(p) => p.at.tab === "actions" && p.at.id.startsWith("board-"),
	);

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-3">
			<section
				aria-label="Hand so far"
				className="flex min-h-0 flex-col lg:flex-1"
			>
				<ol
					ref={list}
					className={`${editing ? "h-[28rem]" : "h-64 sm:h-96"} overflow-y-auto border border-border bg-card lg:h-auto lg:min-h-24 lg:flex-1`}
				>
					{rows.map((row) => (
						<Row
							key={row.step}
							row={row}
							{...props}
							index={
								row.kind === "action" && timeline
									? timeline.frames[row.step].actions[0] - compiled.postCount
									: null
							}
						/>
					))}
					{unapplied.length > 0 && (
						<li className="border-t border-border">
							<div
								id={placeId(`action-${compiled.applied}`)}
								tabIndex={-1}
								className="flex flex-col gap-2 border-l-4 border-destructive px-3 py-2 text-[15px] leading-[1.4] outline-none"
							>
								<p>
									<span className="font-bold">
										{inWords(unapplied[0], names, amount, draft)}.
									</span>{" "}
									{problemAt(`action-${compiled.applied}`)}
									{unapplied.length > 1 &&
										` The ${unapplied.length - 1} ${unapplied.length === 2 ? "action" : "actions"} after it ${unapplied.length === 2 ? "waits" : "wait"} on it.`}
								</p>
								<Button
									variant="outline"
									size="touch"
									className="self-start"
									onClick={() => change((d) => removeFrom(d, compiled.applied))}
								>
									Remove from here
								</Button>
							</div>
						</li>
					)}
					{boardProblem && (
						<li className="border-t border-border">
							<div
								id={placeId(boardProblem.at.id)}
								tabIndex={-1}
								className="flex flex-col gap-2 border-l-4 border-destructive px-3 py-2 text-[15px] leading-[1.4] outline-none"
							>
								<p>
									<span className="font-bold">
										{STREET_NAMES[boardProblem.at.id.slice(6) as DealtStreet]}.
									</span>{" "}
									{boardProblem.message}
								</p>
								<Button
									variant="outline"
									size="touch"
									className="self-start"
									onClick={() =>
										change((d) =>
											removeStreet(
												d,
												boardProblem.at.id.slice(6) as DealtStreet,
											),
										)
									}
								>
									Remove these cards
								</Button>
							</div>
						</li>
					)}
					{problemAt("hand") && (
						<li className="border-t border-border px-3 py-2">
							<div id={placeId("hand")} tabIndex={-1} className="outline-none">
								<ProblemText>{problemAt("hand")}</ProblemText>
							</div>
						</li>
					)}
				</ol>
			</section>

			<Composer {...props} unit={unit} onUnit={setUnit} />
		</div>
	);
}

/** A row of the log. An action's row opens its editor; a street's, the picker. */
function Row(props: ActionsProps & { row: LogRow; index: number | null }) {
	const { row, index, draft, change } = props;
	const current = row.step === props.step;
	const heading = row.kind === "deal" || row.kind === "street";
	const open = index !== null && props.selected === index;
	// A street of the second run isn't the editor's to change: the second
	// board is kept as it was, or dropped (see the notice in the composer).
	const street =
		row.kind === "street" && row.run !== 2 ? (row.street as DealtStreet) : null;
	return (
		<li
			className={
				heading ? "border-t border-border first:border-t-0" : undefined
			}
		>
			<button
				id={index === null ? undefined : placeId(`action-${index}`)}
				type="button"
				aria-current={current ? "step" : undefined}
				aria-expanded={index === null ? undefined : open}
				className={`relative flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left outline-none hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
					heading ? label : "text-[15px] leading-[1.4]"
				} ${current ? "bg-muted before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-primary" : ""}`}
				onClick={() => {
					props.onStep(row.step);
					if (index !== null) props.onSelect(open ? null : index);
					else props.onSelect(null);
					if (street)
						props.pick(
							streetRequest(draft, street, (cards) =>
								change((d) => setStreet(d, street, cards)),
							),
						);
				}}
			>
				<span className={heading ? "" : "min-w-0 flex-1 break-words"}>
					{row.text}
					{row.note && <Note text={row.note} />}
				</span>
				{row.cards.length > 0 && (
					<span className="flex gap-1">
						{row.cards.map((card) => (
							<CardFace key={card} card={card} />
						))}
					</span>
				)}
				{street && <span className="ml-auto normal-case">Change</span>}
				{index !== null && (
					<svg
						aria-hidden="true"
						width="16"
						height="16"
						viewBox="0 0 16 16"
						fill="none"
						stroke="currentColor"
						strokeWidth="2"
						className={`shrink-0 text-muted-foreground ${open ? "rotate-180" : ""}`}
					>
						<path d="M3.5 6l4.5 4.5L12.5 6" />
					</svg>
				)}
			</button>
			{open && index !== null && <ActionEditor {...props} index={index} />}
		</li>
	);
}

/** Under a picked action: its note, its amount, and removing it. */
function ActionEditor(props: ActionsProps & { index: number }) {
	const { draft, compiled, change, index, amount } = props;
	const action = draft.actions[index];
	const amountId = useId();
	const money = draft.game === "cash" && isMoney(draft.currency);
	const sized = action.type === "bet" || action.type === "raise";
	const [text, setText] = useState(
		sized ? amountText(action.amount, money) : "",
	);
	// What the engine allows where this action is made.
	const legal = useMemo(() => {
		if (!sized || !compiled.shown) return undefined;
		const found = legalAt(compiled.shown, compiled.postCount + index).find(
			(l) => l.type === action.type,
		);
		return found && "min" in found ? found : undefined;
	}, [sized, compiled.shown, compiled.postCount, index, action.type]);
	const typed = parseAmount(text, money);
	const allowed =
		typed !== null && !!legal && typed >= legal.min && typed <= legal.max;
	const changed = sized && typed !== action.amount;
	// The editor opens inside the log's box: bring it into the part that shows.
	const box = useRef<HTMLDivElement>(null);
	useEffect(() => {
		// Not returned: in some browsers scrolling gives back a promise.
		box.current?.scrollIntoView({ block: "nearest" });
	}, []);

	return (
		<div
			ref={box}
			className="flex flex-col gap-3 border-y border-border bg-muted px-3 py-3"
		>
			<NoteField draft={draft} change={change} index={index} />

			{sized && (
				<form
					className="flex flex-col gap-1"
					onSubmit={(event) => {
						event.preventDefault();
						if (allowed && changed && typed !== null)
							change((d) => setAmount(d, index, typed));
					}}
				>
					<label htmlFor={amountId} className={label}>
						{action.type === "bet" ? "Bet" : "Raise to"}
					</label>
					<div className="flex gap-2">
						<input
							id={amountId}
							type="text"
							inputMode="decimal"
							autoComplete="off"
							aria-invalid={allowed ? undefined : true}
							aria-describedby={`${amountId}-range`}
							className={`${field} h-11 min-w-0 flex-1 px-3 text-sm font-semibold tabular-nums aria-invalid:border-2 aria-invalid:border-destructive`}
							value={text}
							onChange={(event) => setText(event.target.value)}
						/>
						<Button
							type="submit"
							variant="outline"
							size="touch"
							disabled={!allowed || !changed}
						>
							Change amount
						</Button>
					</div>
					{legal &&
						(allowed ? (
							<p id={`${amountId}-range`} className={`${label} tabular-nums`}>
								Min {amount(legal.min)} · Max {amount(legal.max)}
							</p>
						) : (
							<ProblemText id={`${amountId}-range`}>
								{(typed === null && commaProblem(text, money)) ||
									`Enter an amount from ${amount(legal.min)} to ${amount(legal.max)}.`}
							</ProblemText>
						))}
				</form>
			)}

			<div className="flex flex-wrap justify-between gap-2">
				<Button
					variant="ghost"
					size="touch"
					onClick={() => {
						props.onSelect(null);
						change((d) => removeFrom(d, index));
					}}
				>
					Remove from here
				</Button>
				<Button
					variant="outline"
					size="touch"
					onClick={() => props.onSelect(null)}
				>
					Done
				</Button>
			</div>
		</div>
	);
}

/**
 * An action's note: the field, its counter and its limits (`NOTE_LENGTH`,
 * `NOTE_UNITS`), written into the draft as it is typed (`setNote`). The
 * action editor under a row of the log has it, and so does the preview's
 * note dialog (`NoteDialog`); both write the same note.
 */
export function NoteField(props: {
	draft: Draft;
	change: Change;
	/** The action's index in `draft.actions`. */
	index: number;
	/** The textarea's id, for a dialog that puts the focus in it. */
	id?: string;
}) {
	const { draft, change, index } = props;
	const ownId = useId();
	const noteId = props.id ?? ownId;
	const note = draft.notes[index] ?? "";
	// The most the note has been in this editor, in each count: an undo may
	// put back as much (`historyFits`).
	const most = useRef(noteSize(note));
	useEffect(() => {
		most.current = largest(most.current, noteSize(note));
	}, [note]);
	// Only another program writes a note longer than the editor's own.
	const tooLong = !noteFits(note);
	// The limit that stopped the last key or paste, said until the next one
	// goes in whole.
	const [full, setFull] = useState<NoteLimit | null>(null);
	// An input method's composition while it is under way: the field shows it
	// as the browser has it, and it is measured when it ends.
	const [composing, setComposing] = useState<string | null>(null);
	// Set while the editor puts text in the field itself, so that an input
	// it makes isn't refused again.
	const busy = useRef(false);
	// The field's text when an input was last measured, so that the end of a
	// composition already measured isn't measured again.
	const settled = useRef(note);
	// The note may be written by the other editor of it too (the action
	// editor's field and the preview's note dialog, issue #154): what it was
	// written to there is the field's text as measured, or a composition
	// that ends with the text this field last measured would be taken for
	// one already measured and lost (review of #154, R1). A change this field
	// made itself leaves the note as it measured it, so this changes nothing
	// for it.
	useLayoutEffect(() => {
		settled.current = note;
	}, [note]);
	// The selection the browser said, just before, that an input of this type
	// was made at, kept for the rest of that task, and the selection a
	// composition started at, kept until the task after its end: where the
	// selection goes back to when that input is refused whole.
	const before = useRef<Known | null>(null);
	const composition = useRef<Known | null>(null);
	// The field's text once the editor has put in what fits of an input: the
	// browser's input for that is the editor's own, already measured, so it
	// leaves the status line as it is. Some inputs (several characters put
	// in at once, as Playwright's `insertText` does) get it only after the
	// listener has returned, so it is kept until the next input (review of
	// #100, N13).
	const inserted = useRef<string | null>(null);
	// Both limits are kept here, not by `maxLength`, which counts code units
	// and would cut inside a character: what doesn't fit of an input is left
	// out, and the note's own text stays. The editor never undoes or redoes
	// anything through the browser: in Chromium and WebKit the page's undo
	// history is shared by every field, so an undo the page asks for can take
	// back an edit in another one (review of #100, N3 and N9). An input is
	// either refused before it goes in or measured after:
	// - An input that says before it goes in what it puts where
	//   (`insertedText`) goes in untouched when it fits, and otherwise is
	//   kept from going in and only what fits of it is put in, so the field
	//   is never rewritten and the browser's undo history stays whole.
	// - Any other input, such as an input method's composition or a spelling
	//   fix, is measured after it went in (`settle`): when it doesn't fit,
	//   the field is written, and the browser's undo history of the field is
	//   lost.
	const area = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		const box = area.current;
		if (!box) return;
		const onBeforeInput = (event: InputEvent) => {
			if (busy.current) return;
			inserted.current = null;
			// A script's `beforeinput` puts nothing in by itself; what a script
			// writes is measured at its `input` (review of #100, N10).
			if (!event.isTrusted) return;
			const start = box.selectionStart;
			const end = box.selectionEnd;
			if (!event.isComposing) {
				const input = { type: event.inputType, start, end };
				before.current = input;
				setTimeout(() => {
					if (before.current === input) before.current = null;
				});
			}
			const data = insertedText(event);
			if (data === null || !event.cancelable) return;
			const kept = fitInsert(box.value, start, end, data);
			if (kept.kept === data) return;
			event.preventDefault();
			before.current = null;
			if (kept.kept !== "") {
				const was = box.value;
				const expected = `${was.slice(0, start)}${kept.kept}${was.slice(end)}`;
				// Put in by the browser only where the browser puts it, in the
				// field that has focus: so only when that is the note. (This
				// listener is the note's own, so its event is always at the note.)
				const own = document.activeElement === box;
				inserted.current = expected;
				busy.current = true;
				let put = false;
				try {
					put = own && command("insertText", kept.kept);
				} finally {
					busy.current = false;
				}
				const exact = put && box.value === expected;
				if (!exact) {
					// A browser that can't insert text by script, or an insert
					// the browser didn't make in the note: the note is written,
					// and its undo history is lost.
					if (box.value !== was) box.value = was;
					box.setRangeText(kept.kept, start, end, "end");
				}
				const text = box.value;
				const caret = box.selectionEnd;
				settled.current = text;
				// The browser's input for this has come already (or never will,
				// where the note was written) unless it is still expected.
				if (!exact || inserted.current !== text) inserted.current = null;
				// Taken now, so that a render before a late input doesn't put
				// back the note as it was (review of #100, N13).
				change((d) => setNote(d, index, text, caret));
			}
			setFull(kept.cut);
		};
		box.addEventListener("beforeinput", onBeforeInput);
		return () => box.removeEventListener("beforeinput", onBeforeInput);
	}, [change, index]);
	/**
	 * Measures an input that went in before it could be: when it is within
	 * both limits nothing is done, and otherwise what doesn't fit of it comes
	 * out again, the note's own text kept. The field is written, so its undo
	 * history is lost; the note's text never is, and no other field is
	 * touched. An undo is taken as long as it gives a note no longer than the
	 * most this one has been in this editor, so that a deletion in a note
	 * longer than the limits can be undone; a redo only as any input is, so
	 * that it can't put back an input that was refused (review of #100, N11).
	 */
	const settle = (box: HTMLTextAreaElement, type: string) => {
		setComposing(null);
		const text = box.value;
		const end = box.selectionEnd;
		const at = /Composition/.test(type)
			? composition.current
			: before.current?.type === type
				? before.current
				: null;
		before.current = null;
		if (type === "historyUndo" && historyFits(text, most.current)) {
			settled.current = text;
			setFull(null);
			change((d) => setNote(d, index, text, end, most.current));
			return;
		}
		const kept = fitNote(note, text, end);
		if (kept.note !== text) {
			box.value = kept.note;
			// A selection that nothing replaced stays, as the input was made
			// at; otherwise the caret goes after what was kept (review of
			// #100, N1).
			if (kept.kept === "" && kept.note === note && at)
				box.setSelectionRange(at.start, at.end);
			else box.setSelectionRange(kept.caret, kept.caret);
		}
		settled.current = box.value;
		setFull(kept.note === text ? null : kept.cut);
		change((d) => setNote(d, index, text, end));
	};
	// The end of a composition, which some browsers say with an input and
	// some only with `compositionend`, and some with both. One that ends
	// with the field as it was (cancelled) clears the status line it set
	// while under way (review of #100, N14).
	const composed = (box: HTMLTextAreaElement) => {
		setComposing(null);
		if (box.value !== settled.current) settle(box, "insertCompositionText");
		else setFull(null);
	};

	return (
		<div className="flex flex-col gap-1">
			<div className="flex items-baseline justify-between gap-2">
				<label htmlFor={noteId} className={label}>
					Note
				</label>
				<span className={`${label} tabular-nums`}>
					{noteLength(composing ?? note)} / {NOTE_LENGTH}
				</span>
			</div>
			<textarea
				ref={area}
				id={noteId}
				rows={3}
				aria-describedby={
					tooLong ? `${noteId}-long` : full ? `${noteId}-full` : undefined
				}
				placeholder="What to notice about this action"
				className={`${field} w-full resize-y px-3 py-2 text-[15px] leading-[1.4] placeholder:text-muted-foreground`}
				value={composing ?? note}
				onChange={(event) => {
					const box = event.target;
					const input = event.nativeEvent as InputEvent;
					const echo = inserted.current;
					inserted.current = null;
					if (echo !== null && box.value === echo) {
						// The editor's own insert of what fits of an input.
						const caret = box.selectionEnd;
						settled.current = echo;
						change((d) => setNote(d, index, echo, caret));
						return;
					}
					if (input.isComposing) {
						// A composition under way is left as it is until it
						// ends. When it is past a limit the status line says so
						// already, so that nothing moves when it ends, as on a
						// click that ends it (review of #100, N6).
						// Shortened until it fits again, the line goes (review
						// of #100, N14).
						setComposing(box.value);
						const kept = fitNote(note, box.value, box.selectionEnd);
						setFull(kept.note !== box.value ? kept.cut : null);
					} else if (/Composition$/.test(input.inputType ?? "")) composed(box);
					else settle(box, input.inputType ?? "");
				}}
				onCompositionStart={(event) => {
					const box = event.currentTarget;
					composition.current = event.nativeEvent.isTrusted
						? {
								type: "insertCompositionText",
								start: box.selectionStart,
								end: box.selectionEnd,
							}
						: null;
				}}
				onCompositionEnd={(event) => {
					composed(event.currentTarget);
					const ended = composition.current;
					setTimeout(() => {
						if (composition.current === ended) composition.current = null;
					});
				}}
			/>
			{tooLong && (
				<p
					id={`${noteId}-long`}
					className="text-[15px] leading-[1.4] text-muted-foreground"
				>
					<span className="font-bold text-foreground">
						{noteLength(note) > NOTE_LENGTH
							? `This note is longer than the editor's ${NOTE_LENGTH} characters.`
							: "This note takes more room than the editor gives a note."}
					</span>{" "}
					It is kept whole as it is. A change here can only make it shorter.
				</p>
			)}
			<p
				id={`${noteId}-full`}
				role="status"
				data-note-full={full ?? undefined}
				className="text-[15px] leading-[1.4] text-muted-foreground empty:hidden"
			>
				{full && (
					<>
						<span className="font-bold text-foreground">The note is full.</span>{" "}
						{full === "length"
							? `A note has at most ${NOTE_LENGTH} characters, so what didn't fit wasn't added.`
							: `Its characters are joined from many parts, such as an emoji family or a letter with stacked marks, and a note holds ${NOTE_UNITS.toLocaleString("en-US")} parts, so what didn't fit wasn't added.`}
					</>
				)}
			</p>
		</div>
	);
}

const STATE_NAMES: Record<Next["kind"], string> = {
	setup: "Setup",
	blocked: "Problem",
	act: "To act",
	deal: "Deal",
	showdown: "Showdown",
	over: "Hand over",
};

/** The next thing the hand needs, at the bottom of the Actions tab. */
type ComposerProps = ActionsProps & {
	unit: BetUnit;
	onUnit: (unit: BetUnit) => void;
};

function Composer(props: ComposerProps) {
	const { draft, compiled, change, names, amount, timeline } = props;
	const { next } = compiled;
	const target = undoTarget(draft);
	const final = timeline?.states[timeline.states.length - 1];
	const pots = final?.pots ?? [];
	const awards =
		timeline?.outcome.kind === "awarded"
			? Object.entries(timeline.outcome.awards).filter(([, won]) => won > 0)
			: [];
	const result = awards.length > 0 && (
		<ul data-result className="flex flex-col gap-1 text-[15px] leading-[1.4]">
			{awards.map(([seat, won]) => (
				<li key={seat} className="flex items-baseline gap-2">
					<span className="shrink-0 bg-primary px-1.5 text-xs font-bold uppercase tracking-[0.06em] text-primary-foreground">
						Wins
					</span>
					<span className="min-w-0 truncate">{names.full[Number(seat)]}</span>
					<span className="ml-auto font-bold tabular-nums">{amount(won)}</span>
				</li>
			))}
		</ul>
	);
	const potLine = pots.length > 0 && (
		<p className={`${label} tabular-nums`}>
			{pots
				.map(
					(pot, i) =>
						`${i === 0 ? (pots.length > 1 ? "Main pot" : "Pot") : pots.length > 2 ? `Side pot ${i}` : "Side pot"} ${amount(pot.amount)}`,
				)
				.join(" · ")}
		</p>
	);
	const street =
		next.kind === "deal"
			? STREET_NAMES[next.street]
			: next.kind === "act"
				? null
				: STATE_NAMES[next.kind];

	return (
		<section
			aria-label="Next"
			className="flex shrink-0 flex-col gap-3 border border-input bg-card p-3"
		>
			<div className="flex items-center justify-between gap-2">
				<p
					aria-live="polite"
					data-next={next.kind}
					className="flex min-w-0 items-baseline gap-2"
				>
					<span className={`${label} shrink-0`}>
						{street ?? STATE_NAMES.act}
					</span>
					{next.kind === "act" && (
						<>
							<span className={`${label} shrink-0 text-foreground`}>
								{compiled.positions[next.seat]}
							</span>
							<span className="truncate text-[15px] font-bold">
								{names.short[next.seat]}
							</span>
						</>
					)}
				</p>
				<Button
					variant="ghost"
					size="touch"
					className="-my-1 shrink-0"
					disabled={!target}
					aria-label={
						!target
							? "Undo"
							: target.kind === "action"
								? `Undo: ${inWords(draft.actions[target.index], names, amount, draft)}`
								: target.kind === "street"
									? `Undo: the ${target.street}`
									: "Undo: the showdown"
					}
					onClick={() => {
						props.onSelect(null);
						change(undo);
					}}
				>
					Undo
				</Button>
			</div>

			{next.kind === "setup" && (
				<>
					<p className="text-[15px] leading-[1.4]">
						Finish the setup to play the hand.
					</p>
					<Button
						variant="outline"
						size="touch"
						className="self-start"
						onClick={props.onSetup}
					>
						Go to the setup
					</Button>
				</>
			)}

			{next.kind === "blocked" && (
				<p className="text-[15px] leading-[1.4]">
					Something above can no longer happen. Remove it, or undo the change
					that broke it, and the hand goes on from there.
				</p>
			)}

			{next.kind === "act" && (
				<Act
					key={`${draft.actions.length}:${next.seat}:${next.state.street}`}
					{...props}
					state={next.state}
					legal={next.legal}
					seat={next.seat}
				/>
			)}

			{next.kind === "deal" && (
				<>
					{potLine}
					<p className="text-[15px] leading-[1.4]">
						The betting is done. Deal the {next.street}.
					</p>
					<Button
						variant="outline"
						size="touch"
						className="self-start"
						onClick={() => {
							const { street: dealt } = next;
							props.pick(
								streetRequest(draft, dealt, (cards) =>
									change((d) => setStreet(d, dealt, cards)),
								),
							);
						}}
					>
						Deal the {next.street}
					</Button>
				</>
			)}

			{draft.kept.secondBoard && (
				<p className="text-[15px] leading-[1.4] text-muted-foreground">
					<span className="font-bold text-foreground">Run twice.</span> The
					second board is kept as it was. Changing an action or the board
					removes it.
				</p>
			)}

			{next.kind === "showdown" && (
				<div
					id={placeId("showdown")}
					tabIndex={-1}
					className="flex flex-col gap-3 outline-none"
				>
					{potLine}
					<ul className="flex flex-col">
						{next.seats.map((seat) => {
							const player = draft.seats.find((s) => s.seat === seat);
							const choice =
								draft.showdown.find((e) => e.seat === seat)?.type ?? null;
							/** Opens the picker for the seat's cards; `show` then shows them. */
							const setHand = (show: boolean) =>
								props.pick(
									handRequest(draft, seat, (cards) => {
										change((d) => {
											const held = setCards(d, seat, cards);
											return cards && show
												? setShowdown(held, seat, "show")
												: held;
										});
									}),
								);
							return (
								<li
									key={seat}
									data-seat={seat}
									className="grid grid-cols-[minmax(0,1fr)_4.75rem] items-center gap-2 border-t border-border py-2 first:border-t-0 first:pt-0 sm:grid-cols-[minmax(0,1fr)_4.75rem_11rem]"
								>
									<span className="flex min-w-0 items-baseline gap-2">
										<span className={`${label} shrink-0`}>
											{compiled.positions[seat]}
										</span>
										<span className="truncate text-[15px]">
											{names.short[seat]}
										</span>
									</span>
									<button
										type="button"
										aria-label={`Cards of ${names.short[seat]}: ${player?.cards ? "set" : "not set"}`}
										className={`${field} flex h-11 items-center justify-center gap-1 hover:bg-muted active:translate-y-px`}
										onClick={() => setHand(false)}
									>
										{player?.cards ? (
											player.cards.map((card) => (
												<CardFace key={card} card={card} />
											))
										) : (
											<>
												<EmptyCard />
												<EmptyCard />
											</>
										)}
									</button>
									<Segmented
										legend={`${names.short[seat]} at the showdown`}
										name={`showdown-${seat}`}
										className="col-span-full sm:col-span-1"
										value={choice}
										onValue={(type) => {
											// Showing a hand nobody has seen starts with its cards.
											if (type === "show" && !player?.cards) setHand(true);
											else change((d) => setShowdown(d, seat, type));
										}}
										options={[
											{ value: "show", label: "Shows" },
											{ value: "muck", label: "Mucks" },
										]}
									/>
								</li>
							);
						})}
					</ul>
					{result ||
						(compiled.problems.some((p) => p.at.id === "showdown") && (
							<ProblemText>
								Say who shows and who mucks, so that the pots can be awarded. A
								player whose cards aren't known either shows them or mucks.
							</ProblemText>
						))}
				</div>
			)}

			{next.kind === "over" && (
				<>
					<p className="text-[15px] leading-[1.4]">
						Everyone else folded, so the hand ends here.
					</p>
					{result}
				</>
			)}
		</section>
	);
}

/** The action bar for the player to act: only what the engine lists. */
function Act(
	props: ComposerProps & {
		state: State;
		legal: LegalAction[];
		seat: number;
	},
) {
	const { draft, change, state, legal, seat, amount, unit } = props;
	const money = draft.game === "cash" && isMoney(draft.currency);
	const bb = state.bb;
	const player = state.players.find((p) => p.seat === seat);
	const stack = player?.stack ?? 0;
	const street = state.street;
	const ranged = (type: "call" | "bet" | "raise") => {
		const found = legal.find((l) => l.type === type);
		return found && "min" in found ? found : undefined;
	};
	const fold = legal.some((l) => l.type === "fold");
	const check = legal.some((l) => l.type === "check");
	const call = ranged("call");
	const size = ranged("bet") ?? ranged("raise");
	const sizeId = useId();
	const input = useRef<HTMLInputElement>(null);

	const textFor = (chips: number, as: BetUnit) =>
		as === "chips"
			? amountText(chips, money)
			: as === "bb"
				? bbText(chips, bb)
				: String(Math.round((percentOfPot(state, chips) ?? 0) * 10) / 10);
	// Big blinds and percent are rounded to a whole chip here, as they are
	// typed, and the form says what they came to.
	const read = (text: string, as: BetUnit): Read | null => {
		if (as === "bb") return readBb(text, bb);
		if (as === "pct") return readPercent(text, state);
		const n = parseAmount(text, money);
		return n === null ? null : { amount: n, exact: true };
	};
	// The amount as typed, and what it comes to. A quick size or another unit
	// sets both, and the field then stands for that amount (`shows`): its text
	// may be rounded, and typing the same text again is still that amount.
	const showing = (amount: number, as: BetUnit) => {
		const shows = { text: textFor(amount, as), chips: amount };
		return { ...shows, shows };
	};
	const [typed, setTyped] = useState<{
		text: string;
		chips: number | null;
		shows: { text: string; chips: number } | null;
	}>(() => (size ? showing(size.min, unit) : NOTHING_TYPED));
	const chips = typed.chips;
	const asTyped = read(typed.text, unit);
	// What the amount is, when the field's number is not exactly it.
	const exactly =
		chips !== null &&
		unit !== "chips" &&
		!(asTyped?.exact && asTyped.amount === chips)
			? formatAmount(chips, props.compiled.base ?? { currency: "chips", bb })
			: null;
	const allowed =
		!!size && chips !== null && chips >= size.min && chips <= size.max;
	const raising = size?.type === "raise";
	const verb = raising ? "Raise to" : "Bet";

	const play = (action: PlayAction) => change((d) => addAction(d, action));
	const doFold = () => fold && play({ seat, street, type: "fold" });
	const doPassive = () => {
		if (check) play({ seat, street, type: "check" });
		else if (call) play({ seat, street, type: "call", amount: call.min });
	};
	const doSize = () => {
		if (size && allowed && chips !== null)
			play({ seat, street, type: size.type, amount: chips });
	};

	// F folds, C checks or calls, R goes to the amount.
	const keys = useRef({ doFold, doPassive });
	keys.current = { doFold, doPassive };
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented) return;
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			const target = event.target as HTMLElement;
			if (
				target.isContentEditable ||
				["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
				target.closest("[role=dialog]") ||
				// A dialog just opened, before its focus is in it: a key typed
				// at once is the dialog's, not the page's (issue #154).
				document.querySelector("[role=dialog]")
			)
				return;
			const key = event.key.toLowerCase();
			if (key === "f") keys.current.doFold();
			else if (key === "c") keys.current.doPassive();
			else if (key === "r") {
				input.current?.focus();
				input.current?.select();
			} else return;
			event.preventDefault();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	const quick = (target: number) => {
		if (!size) return;
		setTyped(showing(clamp(target, size.min, size.max), unit));
	};
	const percent = chips === null ? null : percentOfPot(state, chips);
	const toCall = call?.min ?? 0;
	const figures: [string, string][] = [
		["Stack", amount(stack)],
		["Pot", amount(potTotal(state.pots))],
		...(toCall ? ([["To call", amount(toCall)]] as [string, string][]) : []),
	];
	const allIn = (n: number) => n >= stack + (player?.bet ?? 0);

	return (
		<>
			<dl className={`${label} flex flex-wrap gap-x-3 gap-y-1 tabular-nums`}>
				{figures.map(([name, value]) => (
					<div key={name} className="flex gap-1.5">
						<dt>{name}</dt>
						<dd data-figure={name} className="text-foreground">
							{value}
						</dd>
					</div>
				))}
			</dl>

			{size && (
				<form
					className="flex flex-col gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						doSize();
					}}
				>
					<div className="flex items-end gap-2">
						<div className="flex min-w-0 flex-1 flex-col gap-1">
							<label htmlFor={sizeId} className={label}>
								{verb}
							</label>
							<input
								ref={input}
								id={sizeId}
								type="text"
								inputMode="decimal"
								autoComplete="off"
								aria-invalid={allowed ? undefined : true}
								aria-describedby={`${sizeId}-range`}
								className={`${field} h-11 w-full min-w-0 px-3 text-sm font-semibold tabular-nums aria-invalid:border-2 aria-invalid:border-destructive`}
								value={typed.text}
								onChange={(event) => {
									const text = event.target.value;
									setTyped(({ shows }) => ({
										text,
										chips:
											shows?.text === text
												? shows.chips
												: (read(text, unit)?.amount ?? null),
										shows,
									}));
								}}
							/>
						</div>
						<Segmented
							legend="Amount in"
							name="bet-unit"
							className="w-44 shrink-0"
							value={unit}
							onValue={(next) => {
								props.onUnit(next);
								if (chips !== null) setTyped(showing(chips, next));
								else setTyped((was) => ({ ...was, shows: null }));
							}}
							options={[
								{
									value: "chips",
									label: money ? draft.currency : "Chips",
								},
								{ value: "bb", label: "BB" },
								{ value: "pct", label: "% pot", title: "Percent of the pot" },
							]}
						/>
					</div>
					<fieldset className="grid grid-cols-5 border border-input bg-card">
						<legend className="sr-only">Quick sizes</legend>
						{(
							[
								["33%", () => potSized(state, 33)],
								["50%", () => potSized(state, 50)],
								["75%", () => potSized(state, 75)],
								["Pot", () => potSized(state, 100)],
								["All-in", () => size.max],
							] as const
						).map(([name, target]) => (
							<button
								key={name}
								type="button"
								aria-label={
									name === "All-in" || name === "Pot"
										? name
										: `${name} of the pot`
								}
								className="h-11 border-l border-border text-sm font-semibold outline-none first:border-l-0 hover:bg-muted focus-visible:z-10 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px"
								onClick={() => quick(target())}
							>
								{name}
							</button>
						))}
					</fieldset>
					{allowed || chips === null ? (
						chips === null ? (
							<ProblemText id={`${sizeId}-range`}>
								{commaProblem(typed.text, money || unit !== "chips") ??
									"Enter an amount."}
							</ProblemText>
						) : (
							<p id={`${sizeId}-range`} className={`${label} tabular-nums`}>
								Min {amount(size.min)} · Max {amount(size.max)}
								{percent !== null && ` · ${Math.round(percent)}% of the pot`}
								{exactly !== null && (
									<span data-exact> · Exactly {exactly}</span>
								)}
							</p>
						)
					) : (
						<ProblemText id={`${sizeId}-range`}>
							{chips < size.min
								? `The minimum ${raising ? "raise is to" : "bet is"} ${amount(size.min)}.`
								: `The most this player can put in is ${amount(size.max)}.`}
							{exactly !== null && ` This comes to ${exactly}.`}
						</ProblemText>
					)}
					{/* Enter in the amount field makes the bet. */}
					<button type="submit" hidden tabIndex={-1} />
				</form>
			)}

			<div className="grid auto-cols-fr grid-flow-col gap-2">
				{fold && <ActionButton onClick={doFold} verb="Fold" />}
				{check && <ActionButton onClick={doPassive} verb="Check" />}
				{call && (
					<ActionButton
						onClick={doPassive}
						verb="Call"
						amount={amount(call.min)}
						allIn={call.min >= stack}
					/>
				)}
				{size && (
					<ActionButton
						onClick={doSize}
						disabled={!allowed}
						verb={verb}
						amount={allowed && chips !== null ? amount(chips) : "–"}
						allIn={allowed && chips !== null && allIn(chips)}
					/>
				)}
			</div>
			<p className={`${label} hidden items-center gap-1.5 lg:flex`}>
				<Key>F</Key> fold
				<Key className="ml-2">C</Key> {check ? "check" : "call"}
				{size && (
					<>
						<Key className="ml-2">R</Key> amount
					</>
				)}
				<Key className="ml-2">U</Key> undo
			</p>
		</>
	);
}

const NOTHING_TYPED = { text: "", chips: null, shows: null };

function ActionButton(props: {
	verb: string;
	amount?: string;
	allIn?: boolean;
	disabled?: boolean;
	onClick: () => void;
}) {
	return (
		<Button
			variant="outline"
			className="h-14 min-w-0 flex-col gap-0.5 px-2 text-sm font-semibold"
			disabled={props.disabled}
			onClick={props.onClick}
		>
			<span>{props.verb}</span>
			{props.amount && (
				<span className="flex max-w-full items-center gap-1.5 text-[15px] font-bold tabular-nums">
					<span>{props.amount}</span>
					{props.allIn && (
						<span className="bg-destructive px-1 text-xs font-bold uppercase tracking-[0.06em] text-destructive-foreground">
							All-in
						</span>
					)}
				</span>
			)}
		</Button>
	);
}

export function Key({
	children,
	className = "",
}: {
	children: ReactNode;
	className?: string;
}) {
	return (
		<kbd
			className={`border border-input bg-card px-1.5 py-0.5 font-sans text-foreground ${className}`}
		>
			{children}
		</kbd>
	);
}

/** An input the browser said it was making, at the selection it was made at. */
interface Known {
	type: string;
	start: number;
	end: number;
}

/**
 * Runs one of the browser's editing commands on the field that has focus, as
 * the user's own input, into its undo history: `false` where it can't, as in
 * a browser that has dropped `execCommand`, which is deprecated. Only
 * `insertText`: the editor never undoes or redoes through the browser
 * (review of #100, N9), which `actions.test.ts` holds.
 */
function command(name: "insertText", value: string): boolean {
	try {
		return (
			typeof document.execCommand === "function" &&
			document.execCommand(name, false, value)
		);
	} catch {
		return false;
	}
}

/**
 * What an input will put in a note, said before it goes in, at the field's
 * selection: a key, Enter, a paste, a drop or a yank (macOS's Control-Y).
 * `null` for any other input, which is measured after it went in: an input
 * method's composition (whose text changes until it ends, and which some
 * browsers don't let a page refuse), a replacement such as autocorrect's, a
 * spelling fix or the system's text replacement (which may replace text
 * other than the selection, and no browser says which in a text field), and
 * the rest.
 */
function insertedText(event: InputEvent): string | null {
	if (event.isComposing) return null;
	let text: string | null | undefined;
	switch (event.inputType) {
		case "insertText":
			text = event.data;
			break;
		case "insertLineBreak":
		case "insertParagraph":
			text = "\n";
			break;
		case "insertFromYank":
			text = event.data;
			break;
		case "insertFromPaste":
		case "insertFromDrop":
			text = event.data ?? event.dataTransfer?.getData("text/plain");
			break;
		default:
			return null;
	}
	// A text field holds its line breaks as one character.
	return text == null ? null : text.replace(/\r\n?/g, "\n");
}
