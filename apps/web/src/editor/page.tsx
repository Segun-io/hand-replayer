import { api } from "@hand-replayer/backend/api";
import { formatAmount, type HandRecord } from "@hand-replayer/engine";
import {
	plateForm,
	sceneAt,
	type Timeline,
	type Units,
} from "@hand-replayer/table";
import { Button } from "@hand-replayer/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@hand-replayer/ui/components/dialog";
import { Switch } from "@hand-replayer/ui/components/switch";
import {
	type HistoryState,
	Link,
	useBlocker,
	useNavigate,
} from "@tanstack/react-router";
import { ConvexHttpClient } from "convex/browser";
import { useConvex } from "convex/react";
import {
	type Ref,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	handTitle,
	logRows,
	namesOf,
	STREET_NAMES,
} from "@/replayer/hand-text";
import { Stage } from "@/replayer/replay-view";
import { editedHand } from "@/replayer/saved-hands";
import { Scrubber, scrubMarks } from "@/replayer/scrubber";
import { SaveNotSent, SaveUnanswered, sendSave } from "@/replayer/send-save";
import {
	absolute,
	copy,
	failureCode,
	failureMessage,
	handPath,
	NO_BACKEND,
	ShareDialog,
	useCreateHand,
} from "@/replayer/share";
import { player } from "@/replayer/sound/player";
import {
	label,
	PauseIcon,
	PlayIcon,
	StepBackIcon,
	StepForwardIcon,
	TopBar,
} from "@/replayer/ui";
import { usePlayback } from "@/replayer/use-playback";
import { useSoundChoice, useSoundGestures } from "@/sound";
import { usePageTheme } from "@/theme";
import { Actions } from "./actions";
import { CardPicker, type PickerRequest } from "./card-picker";
import { placeId } from "./fields";
import { focusTaken, useInputCount } from "./in-use";
import {
	compile,
	type Draft,
	newDraft,
	type Problem,
	recordToSave,
	undo,
} from "./model";
import { NoteButton, NoteDialog, type NoteTarget } from "./note-dialog";
import { sameAsStored, sentKey } from "./own-save";
import { Setup } from "./setup";

declare module "@tanstack/react-router" {
	interface HistoryState {
		/**
		 * The saved hand's page was opened by saving the hand in the editor: it
		 * opens its share dialog, saying whether the link was copied.
		 */
		shared?: "copied" | "saved";
		/**
		 * The page was opened by "Save changes": the record that save sent and
		 * the version it went over. The page shows that record at once, and
		 * keeps its place when the server's copy of it arrives (issue #65).
		 */
		ownSave?: { record: HandRecord; after: number };
	}
}

/**
 * What happened to the saved hand somewhere else while it was open here: it
 * was deleted, or it was saved again (from another tab, say).
 */
export type Elsewhere = "deleted" | "changed";

/** The saved hand as the server has it now. */
export interface Stored {
	record: HandRecord;
	updatedAt: number;
}

/**
 * A save whose answer never came (the connection dropped on the way): it may
 * have been saved. `key` is the record it sent (`sentKey`), `draft` the draft
 * it was made from, and `inputs` how much input had reached the page when it
 * was sent (`useInputCount`).
 */
interface Unanswered {
	key: string;
	draft: Draft;
	inputs: number;
}

export type Tab = "setup" | "actions" | "preview";
const TABS: { id: Tab; name: string }[] = [
	{ id: "setup", name: "Setup" },
	{ id: "actions", name: "Actions" },
	{ id: "preview", name: "Preview" },
];

/** The timeline of an untouched new hand, for a page that has none of its own yet. */
let blank: Timeline | undefined;
const blankTimeline = () => {
	blank ??= compile(newDraft()).timeline ?? undefined;
	if (!blank) throw new Error("A new hand is always valid");
	return blank;
};

/**
 * The hand editor: the setup and the actions in a panel, and beside it a
 * preview of the hand as far as it has been built. `saved` is the hand being
 * edited, with this browser's token for it; without it the hand is new.
 * `saved.updatedAt` is the version that was opened. `stored` is the hand as
 * the server has it now: `null` once it is deleted, missing while nothing is
 * known. When it is no longer the version this page's work is over, the work
 * stays, and can be saved over it or as a new hand. `inUse` is given a
 * function that says whether the page is in use (anything touched since it
 * opened, `docs/design/editor.md`), so that a newer version can open in place
 * of an untouched page.
 */
export function EditorPage(props: {
	initial: Draft;
	saved?: { publicId: string; editToken: string; updatedAt: number };
	stored?: Stored | null;
	inUse?: { current: (() => boolean) | null };
}) {
	const { saved, stored: now } = props;
	// The version this page's work is over: the one that was opened, or a
	// later one this page saved itself without hearing the answer.
	const [base, setBase] = useState(saved?.updatedAt ?? 0);
	// That version and the draft it was saved from (`savedDraft`), together,
	// for what a save on its way finds when it is answered.
	const baseRef = useRef({ at: base, draft: props.initial });
	// The hand as the server has it now, for what a save on its way finds
	// when it is answered: a newer version or a deletion may have come since.
	const nowRef = useRef(now);
	nowRef.current = now;
	// The version a refused save was told is stored: the hand was saved again.
	const [refusedAt, setRefusedAt] = useState<number | null>(null);
	// Saves sent without an answer; one of them may be the version stored.
	const [unanswered, setUnanswered] = useState<Unanswered[]>([]);
	const unansweredRef = useRef(unanswered);
	unansweredRef.current = unanswered;
	// A later version stored with the record of one of those saves: this
	// page's own. Worked out here, not after the page is drawn, so that it is
	// never shown, even for a moment, as saved somewhere else.
	const own = useMemo(
		() =>
			saved && now && now.updatedAt > base
				? (unanswered.find((s) => sameAsStored(s.key, now.record)) ?? null)
				: null,
		[saved, now, base, unanswered],
	);
	const ownAt = own && now ? now.updatedAt : null;
	const known: Elsewhere | null =
		now === null
			? "deleted"
			: // A version is always later than the one before it; an earlier
				// one is the page not having heard yet.
				now && now.updatedAt > base && ownAt === null
				? "changed"
				: null;
	// A refusal that named this page's own version is no refusal.
	const refused = refusedAt !== null && !(ownAt !== null && refusedAt <= ownAt);
	const elsewhere = known ?? (refused ? "changed" : null);
	// Said once a save whose answer was lost is seen stored, and the page
	// stays because it is in use.
	const [savedEarlier, setSavedEarlier] = useState(false);
	// A deleted hand can't be saved over: what is here becomes a new hand.
	const gone = elsewhere === "deleted";
	const [initial] = useState(props.initial);
	const [draft, setDraft] = useState(initial);
	// The draft of the version this page's work is over: the one opened, or
	// the one a save this page made, unheard, was sent from.
	const [savedDraft, setSavedDraft] = useState(initial);
	const compiled = useMemo(() => compile(draft), [draft]);
	const [tab, setTab] = useState<Tab>(saved ? "actions" : "setup");
	const [units, setUnits] = useState<Units>("chips");
	const [selected, setSelected] = useState<number | null>(null);
	const [picker, setPicker] = useState<PickerRequest | null>(null);
	// The action whose note the preview's note dialog has open, and whether
	// it had a note then.
	const [noting, setNoting] = useState<{
		target: NonNullable<NoteTarget>;
		editing: boolean;
	} | null>(null);
	const [listed, setListed] = useState(false);
	const [saving, setSaving] = useState(false);
	const [failure, setFailure] = useState<string | null>(null);
	// A new hand waiting in the save dialog for the person check.
	const [creating, setCreating] = useState<HandRecord | null>(null);
	const navigate = useNavigate();
	const createHand = useCreateHand();
	// Missing with no backend: a hand is still built, and Save says why it can't.
	const convex = useConvex();

	// The page is drawn by the server first; this says when it is alive.
	const [alive, setAlive] = useState(false);
	useEffect(() => setAlive(true), []);

	const change = useCallback(
		(next: (draft: Draft) => Draft) => setDraft(next),
		[],
	);
	// Unsaved: anything changed since the version this page's work is over.
	const dirty = draft !== savedDraft;
	const draftRef = useRef(draft);
	draftRef.current = draft;
	const inputs = useInputCount();
	const { inUse } = props;
	useLayoutEffect(() => {
		if (!inUse) return;
		inUse.current = () =>
			draftRef.current !== initial || inputs.current > 0 || focusTaken();
		return () => {
			inUse.current = null;
		};
	}, [inUse, initial, inputs]);
	// The last save this page sent over a saved hand.
	const lastSent = useRef<Unanswered | null>(null);
	// Set just before the page leaves on purpose, after a save.
	const leaving = useRef(false);
	// What leaving would lose. Changes since the version this page's work is
	// over, and also, once that version is gone from the server (deleted, or
	// replaced by someone else), any change from the hand as it opened: the
	// block says the work is still here, and only this page has it (R12 of
	// #86's review, issue #95).
	const unsaved = dirty || (elsewhere !== null && draft !== initial);
	// Whether leaving asks, as the page is drawn: set while the drawing is
	// put on the page, before any event can come, so a link, a reload or a
	// closed tab asks exactly when the page says something is unsaved. The
	// blocker's own functions are registered in an effect, a frame or more
	// after the drawing, and would answer for the page as it was before
	// (issue #136).
	const asks = useRef(unsaved);
	useLayoutEffect(() => {
		asks.current = unsaved;
	});
	const shouldAsk = useCallback(() => asks.current && !leaving.current, []);
	const blocker = useBlocker({
		shouldBlockFn: shouldAsk,
		enableBeforeUnload: shouldAsk,
		withResolver: true,
	});

	// The table shows the hand as far as it can happen. While the setup has a
	// problem there is no such hand, and the last one stays underneath.
	const lastTimeline = useRef<Timeline | null>(null);
	if (compiled.timeline) lastTimeline.current = compiled.timeline;
	const timeline = lastTimeline.current ?? blankTimeline();
	const [sound, setSound] = useSoundChoice();
	useSoundGestures(sound);
	const playback = usePlayback(timeline, 1, sound ? player : undefined);
	const { goTo, stepForward, stepBack } = playback;
	const names = useMemo(() => namesOf(timeline, false), [timeline]);
	const amount = useCallback(
		(n: number) => formatAmount(n, timeline.record, units),
		[timeline, units],
	);

	// The preview follows the hand: a new step plays in, anything else lands
	// settled, and while a row is being edited the table stays on that row.
	const frames = useRef(timeline.frames.length);
	const pinned = useRef<number | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when the hand changes.
	useLayoutEffect(() => {
		const before = frames.current;
		const last = timeline.frames.length - 1;
		frames.current = timeline.frames.length;
		if (pinned.current !== null) goTo(Math.min(pinned.current, last));
		else if (timeline.frames.length === before + 1 && last > 0) {
			goTo(last - 1);
			stepForward();
		} else goTo(last);
	}, [timeline]);
	const onStep = useCallback(
		(step: number) => {
			pinned.current = null;
			goTo(step);
		},
		[goTo],
	);
	const onSelect = useCallback(
		(index: number | null) => {
			setSelected(index);
			pinned.current =
				index === null
					? null
					: (timeline.frames.find(
							(f) =>
								f.kind === "action" &&
								f.actions[0] === index + compiled.postCount,
						)?.step ?? null);
		},
		[timeline, compiled.postCount],
	);

	// The preview's note dialog opens on the action on screen, paused there:
	// while it is open the table stays on that action, as it does while a
	// row's editor is open, and afterwards it follows the hand as before.
	const notePinned = useRef<number | null>(null);
	const openNote = useCallback(
		(target: NonNullable<NoteTarget>) => {
			if (playback.playing) playback.toggle();
			notePinned.current = pinned.current;
			pinned.current = target.step;
			goTo(target.step);
			setNoting({ target, editing: Boolean(draft.notes[target.index]) });
		},
		[playback, goTo, draft.notes],
	);
	const closeNote = useCallback(() => {
		pinned.current = notePinned.current;
		setNoting(null);
	}, []);

	const goToProblem = (problem: Problem) => {
		setTab(problem.at.tab);
		// Once the tab is on screen.
		requestAnimationFrame(() => {
			const element = document.getElementById(placeId(problem.at.id));
			element?.scrollIntoView({ block: "center" });
			element?.focus({ preventScroll: true });
		});
	};

	/** Goes to the saved hand, on purpose: nothing asks to stay. */
	const leave = (publicId: string, state?: HistoryState) => {
		leaving.current = true;
		return navigate({ to: "/h/$publicId", params: { publicId }, state });
	};

	const notice = useRef<HTMLDivElement>(null);

	/**
	 * A version this page saved itself becomes the one its work is over, with
	 * `draft` the draft that save was sent from.
	 */
	const adopt = (at: number, draft: Draft) => {
		baseRef.current = { at, draft };
		setBase(at);
		setSavedDraft(draft);
		setUnanswered([]);
		setRefusedAt((was) => (was !== null && was <= at ? null : was));
	};

	/**
	 * Whether the version a save of `sent` made (stored at `at` when the page
	 * knows it, over the version `over`) is still the newest the page has
	 * heard of: not deleted since, nor saved over with another record. Read
	 * when the save ends, not when it was sent: a newer version or a deletion
	 * may have come meanwhile.
	 */
	const newest = (sent: Unanswered, over: number, at?: number) => {
		const latest = nowRef.current;
		if (latest === undefined) return true;
		if (latest === null) return false;
		// A version not later than this save's is one before it, not yet
		// gone by; a later one is this save, heard, or someone else's.
		return (
			latest.updatedAt <= (at ?? over) || sameAsStored(sent.key, latest.record)
		);
	};

	/**
	 * Whether the page may go to the hand now that `sent` is saved: only when
	 * leaving loses nothing, judged as the page is at this moment, not as it
	 * was when the save was sent. Nothing was put in or changed on the page
	 * since that save was pressed (a name, an amount typed and not played
	 * yet, a picker opened: `useInputCount`), and the version it made is
	 * still the `newest`. Every way a save ends that would leave asks this,
	 * and an answer of no keeps the page, with its work and the notice that
	 * says what is saved, or the block when the version is gone (R12 to R14
	 * of #86's review, and the review of #130; issue #95).
	 */
	const mayLeave = (sent: Unanswered, over: number, at?: number) =>
		draftRef.current === sent.draft &&
		inputs.current === sent.inputs &&
		newest(sent, over, at);

	/**
	 * Whether the version stored at `at`, which a refusal named, is one this
	 * page saved, though it never heard so: its record is exactly one a save
	 * sent without an answer. Someone else's save is another record, unless
	 * it is the same hand to the last value, which is then saved either way.
	 *
	 * The page may not have heard of that version yet (the refusal came
	 * first), so the hand is read from the server as it is now. Not through
	 * `convex.query`, which answers from the page's own subscription to the
	 * hand while it has one, with the version the page already has: over HTTP,
	 * which reads what is stored. The read gives up after `READ_TIME_LIMIT`.
	 * Whether it answers or not, the page may have heard of its own save
	 * while it waited, and that settles it.
	 *
	 * Gives the draft that save was made from, or `null`. When the page has
	 * already taken that version for its own (heard of it while the save was
	 * on its way, say), that is the draft its work is over, kept with it in
	 * `baseRef`, so the answer is the same whichever way the page learnt it.
	 */
	const isOwn = async (
		target: { publicId: string },
		at: number,
	): Promise<Draft | null> => {
		if (at === baseRef.current.at) return baseRef.current.draft;
		const sent = unansweredRef.current;
		if (!sent.length || !convex) return null;
		const stored = await new ConvexHttpClient(convex.url, {
			fetch: (input, init) =>
				fetch(input, { ...init, signal: AbortSignal.timeout(READ_TIME_LIMIT) }),
		})
			.query(api.hands.get, { publicId: target.publicId })
			.then((hand) => hand as Stored | null)
			.catch(() => null);
		if (at === baseRef.current.at) return baseRef.current.draft;
		if (!stored || stored.updatedAt !== at) return null;
		const mine = sent.find((s) => sameAsStored(s.key, stored.record));
		// The start screen's list says what the hand is now, and the hand no
		// longer has the content key it was saved with (issue #164).
		if (mine) editedHand(target.publicId, stored.record);
		return mine?.draft ?? null;
	};

	// The page hears of a version it saved itself: the save is done. Only a
	// page left exactly as it was when that save was sent goes on as a save
	// does (`mayLeave`); one that is in use stays, and says the save went
	// through.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when a version is found to be this page's own.
	useEffect(() => {
		if (!saved || !own || ownAt === null || !now) return;
		const last = lastSent.current;
		adopt(ownAt, own.draft);
		// As for a save that was answered: the start screen's list says what
		// the hand is now, and the content key it was saved with goes, since
		// the record is another one now (issue #164).
		editedHand(saved.publicId, now.record);
		// A save on its way now is over the old version: refused, it goes
		// over this one (`isOwn`).
		if (saving) return;
		// "Couldn't save the hand" is about that save when it was the last one
		// sent, and wrong now. About a later save, it stays.
		if (own === last) setFailure(null);
		if (own === last && mayLeave(own, ownAt, ownAt))
			return void leave(saved.publicId);
		setSavedEarlier(true);
	}, [own]);

	/**
	 * Saves the hand: over the version that was opened, or with `anyway` over
	 * the one stored now, or with `asNew` as a new hand.
	 */
	const save = async ({ asNew = false, anyway = false } = {}) => {
		const target = asNew || gone ? undefined : saved;
		if (!compiled.record) {
			setListed(true);
			if (compiled.problems[0]) goToProblem(compiled.problems[0]);
			return;
		}
		if (target && !dirty && !elsewhere) return leave(target.publicId);
		const record = recordToSave(compiled.record);
		setFailure(null);
		if (!convex || !createHand) return setFailure(NO_BACKEND);
		// A new hand is saved from the share dialog, after the person check.
		if (!target) return setCreating(record);
		setSaving(true);
		setSavedEarlier(false);
		const from = baseRef.current.at;
		// The newest version this page has heard of: the refusal's, or the
		// server's now.
		const stored = Math.max(refusedAt ?? from, now?.updatedAt ?? from);
		const sent: Unanswered = {
			key: sentKey(record),
			draft,
			inputs: inputs.current,
		};
		lastSent.current = sent;
		let over = anyway ? stored : from;
		for (let retried = false; ; retried = true) {
			try {
				// Over the live connection, which `isOwn` and the live query rely
				// on. One that couldn't be sent there in time is sent when the
				// connection comes back; if it is saved then, the page knows it
				// for its own when it sees it stored, as for a lost answer.
				await sendSave(() =>
					convex.action(api.hands.update, {
						publicId: target.publicId,
						editToken: target.editToken,
						record,
						updatedAt: over,
					}),
				);
				return await landed(sent, record, over);
			} catch (error) {
				const at = staleAt(error);
				// Refused because of a save this page made itself, unheard:
				// it goes over that one, once.
				const mine = at !== null && !retried ? await isOwn(target, at) : null;
				if (at !== null && mine) {
					adopt(at, mine);
					// That save was made from this very draft: it is this one, saved
					// already, whether the page found it or had heard of it. Nothing
					// is sent again (R13 of #86's review), and the page ends as for
					// this press's own save.
					if (mine === sent.draft) return await landed(sent, record, over, at);
					over = at;
					continue;
				}
				setSaving(false);
				if (at === null) {
					// Not sent, because the browser is offline: nothing was saved.
					if (error instanceof SaveNotSent) return setFailure(OFFLINE_EDIT);
					// No answer at all (none in time, or the connection dropped):
					// it may have been saved, which the page learns when it sees
					// the hand stored with this record. An error the server
					// answered with is no lost answer, code or none: nothing was
					// saved (N2 of #98's review, issue #95).
					if (error instanceof SaveUnanswered || lostOnTheWay(error)) {
						setUnanswered((was) => [...was, sent]);
						return setFailure(NO_ANSWER_EDIT);
					}
					return setFailure(
						failureMessage(error, "Couldn't save the hand. Try again."),
					);
				}
				// Saved again somewhere else: nothing was saved, and the notice says so.
				setRefusedAt(at);
				requestAnimationFrame(() =>
					notice.current?.scrollIntoView({ block: "nearest" }),
				);
				return;
			}
		}
	};

	/**
	 * A save the server holds: `sent`, over the version `over`, stored at `at`
	 * when the page knows it. The page goes to the hand when `mayLeave` says
	 * it loses nothing. Otherwise it stays, with what was put in while the
	 * save was on its way and the notice that says what is saved and what
	 * isn't (R14 of #86's review), or the block when the version is gone. The
	 * stored version is this page's own when it is seen (as for a save whose
	 * answer was lost), and until then leaving asks.
	 */
	const landed = async (
		sent: Unanswered,
		record: HandRecord,
		over: number,
		at?: number,
	) => {
		if (!saved) return;
		// The start screen's list says what the hand is now (issue #102),
		// unless it has been deleted or saved over since.
		if (newest(sent, over, at)) editedHand(saved.publicId, record);
		if (mayLeave(sent, over, at))
			// The page is leaving: it stays "Saving…" until it has.
			return void (await leave(saved.publicId, {
				ownSave: { record, after: over },
			}));
		// Saved, at a version the page learns when it sees it stored: the
		// work is over this save now, and nothing it went over is in the way.
		if (at === undefined) {
			baseRef.current = { at: over, draft: sent.draft };
			setBase(over);
			setSavedDraft(sent.draft);
			setRefusedAt(null);
			setUnanswered((was) => [...was, sent]);
		}
		setSaving(false);
		setSavedEarlier(true);
	};

	/** "Save" in the dialog: a refusal is thrown back to it, and the draft stays. */
	const saveNew = async (
		record: HandRecord,
		turnstileToken: string,
		editToken: string,
	) => {
		setSaving(true);
		try {
			// Never reached: without a backend the dialog that calls this is
			// not opened (see where `creating` is set). It narrows the type.
			if (!createHand) throw new Error(NO_BACKEND);
			const publicId = await createHand(record, turnstileToken, editToken);
			const copied = await copy(absolute(handPath(publicId)));
			await leave(publicId, { shared: copied ? "copied" : "saved" });
			// The page is leaving: it stays "Saving…" until it has.
		} catch (error) {
			setSaving(false);
			throw error;
		}
	};

	// U takes back the last thing; the arrows step the preview.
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
			// On the tabs the arrows move between tabs.
			const onTabs = target.closest("[role=tablist]") !== null;
			if (event.key === "u" || event.key === "U") {
				setSelected(null);
				pinned.current = null;
				setDraft(undo);
			} else if (onTabs) return;
			else if (event.key === "ArrowRight") stepForward();
			else if (event.key === "ArrowLeft") stepBack();
			else return;
			event.preventDefault();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [stepForward, stepBack]);

	const title = saved ? "Edit hand" : "New hand";
	const heading = compiled.base ? handTitle(compiled.base) : null;
	const detail = heading && `${heading.title} · ${heading.detail}`;
	const counts = {
		setup: compiled.problems.filter((p) => p.at.tab === "setup").length,
		actions: compiled.problems.filter((p) => p.at.tab === "actions").length,
		preview: 0,
	};
	// From 1024px the preview is always on screen and is not a tab.
	const shown = (id: "setup" | "actions") =>
		tab === id
			? "flex"
			: id === "actions" && tab === "preview"
				? "hidden lg:flex"
				: "hidden";

	return (
		<div data-editor-ready={alive} className="flex min-h-dvh flex-col lg:h-dvh">
			<TopBar>
				{/* Below 1024px the bar has no room for the title, which stays for screen readers. */}
				<div className="flex min-w-0 flex-1 items-baseline gap-3 text-[15px] leading-[1.4]">
					<h1 className="shrink-0 font-bold max-lg:sr-only">{title}</h1>
					{detail && (
						<p className="hidden truncate text-muted-foreground lg:block">
							{detail}
						</p>
					)}
				</div>
				<div className="flex shrink-0 items-center gap-2">
					{saved && (
						<Link
							to="/h/$publicId"
							params={{ publicId: saved.publicId }}
							className="inline-flex h-11 items-center px-4 text-sm font-semibold outline-none hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
						>
							Cancel
						</Link>
					)}
					<Button
						size="touch"
						disabled={saving}
						aria-label={
							gone
								? "Save as a new hand"
								: saved
									? "Save changes"
									: "Save & share"
						}
						onClick={() => save()}
					>
						{saving ? (
							"Saving…"
						) : gone ? (
							<>
								<span className="hidden sm:inline">Save as a new hand</span>
								<span className="sm:hidden">Save</span>
							</>
						) : saved ? (
							"Save changes"
						) : (
							<>
								<span className="hidden sm:inline">Save &amp; share</span>
								<span className="sm:hidden">Save</span>
							</>
						)}
					</Button>
				</div>
			</TopBar>

			<main className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
				{/* The panel comes first for the keyboard; from 1024px the preview is on its left. */}
				<div className="flex flex-col border-border lg:w-[440px] lg:shrink-0 lg:border-l xl:w-[480px]">
					<Tabs tab={tab} onTab={setTab} counts={counts} />
					{elsewhere && !saving && (
						<ElsewhereNotice
							ref={notice}
							what={elsewhere}
							refused={refused}
							onSaveAnyway={() => save({ anyway: true })}
							onSaveAsNew={() => save({ asNew: true })}
						/>
					)}
					<SavedEarlierNotice
						shown={savedEarlier && !elsewhere && !saving}
						changed={dirty}
					/>
					{listed && compiled.problems.length > 0 && (
						<ProblemList problems={compiled.problems} onGo={goToProblem} />
					)}
					<div
						role="tabpanel"
						id="editor-panel-setup"
						aria-labelledby="editor-tab-setup"
						className={`${shown("setup")} flex-col px-4 pt-4 pb-8 sm:px-6 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:p-4`}
					>
						<Setup
							draft={draft}
							compiled={compiled}
							change={change}
							pick={setPicker}
							onContinue={() => setTab("actions")}
						/>
					</div>
					<div
						role="tabpanel"
						id="editor-panel-actions"
						aria-labelledby="editor-tab-actions"
						className={`${shown("actions")} flex-col px-4 pt-4 pb-8 sm:px-6 lg:min-h-0 lg:flex-1 lg:p-4`}
					>
						<Actions
							draft={draft}
							compiled={compiled}
							change={change}
							pick={setPicker}
							timeline={compiled.timeline}
							names={names}
							amount={amount}
							step={playback.step}
							onStep={onStep}
							selected={selected}
							onSelect={onSelect}
							onSetup={() => setTab("setup")}
						/>
					</div>
				</div>
				<Preview
					className={`lg:order-first ${tab === "preview" ? "flex" : "hidden lg:flex"}`}
					timeline={timeline}
					stale={!compiled.timeline}
					playback={playback}
					onStep={onStep}
					names={names}
					units={units}
					onUnits={setUnits}
					amount={amount}
					sound={sound}
					onSound={setSound}
					draft={draft}
					postCount={compiled.postCount}
					onNote={openNote}
				/>
			</main>

			<CardPicker request={picker} onClose={() => setPicker(null)} />
			<NoteDialog
				target={noting?.target ?? null}
				editing={noting?.editing ?? false}
				draft={draft}
				change={change}
				onClose={closeNote}
			/>
			<ShareDialog
				open={failure !== null || creating !== null}
				onOpenChange={(open) => {
					if (open) return;
					setFailure(null);
					setCreating(null);
				}}
				publicId={null}
				error={failure}
				errorTitle={
					failure === NO_ANSWER_EDIT
						? "Your changes may not have been saved"
						: undefined
				}
				onSave={
					creating
						? (turnstileToken, editToken) =>
								saveNew(creating, turnstileToken, editToken)
						: undefined
				}
			/>
			<Dialog
				open={blocker.status === "blocked"}
				onOpenChange={(open) => !open && blocker.reset?.()}
			>
				<DialogContent showCloseButton={false}>
					<DialogHeader>
						<DialogTitle>Leave without saving?</DialogTitle>
						<DialogDescription>
							{saved
								? "The changes to this hand are only on this page. Leaving loses them."
								: "This hand is only on this page. Leaving loses it."}
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button
							variant="outline"
							size="touch"
							onClick={() => blocker.proceed?.()}
						>
							Leave
						</Button>
						<Button
							variant="outline"
							size="touch"
							onClick={() => blocker.reset?.()}
						>
							Stay
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}

/** The panel's tabs. The preview is a tab only below 1024px. */
function Tabs(props: {
	tab: Tab;
	onTab: (tab: Tab) => void;
	counts: Record<Tab, number>;
}) {
	const { tab } = props;
	// From 1024px, where the preview is no tab, Actions stands for it.
	return (
		<div
			role="tablist"
			aria-label="Editor"
			className="grid grid-cols-3 border-b border-border lg:grid-cols-2"
			onKeyDown={(event) => {
				const move =
					event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
				if (!move) return;
				const visible = TABS.filter(
					(t) =>
						document.getElementById(`editor-tab-${t.id}`)?.offsetParent != null,
				);
				const at = visible.findIndex((t) => t.id === tab);
				const next = visible[(at + move + visible.length) % visible.length];
				props.onTab(next.id);
				document.getElementById(`editor-tab-${next.id}`)?.focus();
				event.preventDefault();
			}}
		>
			{TABS.map((t) => {
				const current =
					tab === t.id || (t.id === "actions" && tab === "preview");
				// Below 1024px only the tab itself is current. The current tab is
				// the text colour on the accent bar, which sits over the strip's
				// hairline; the others are muted, with no fill (editor brief,
				// "Three levels of choice").
				const state =
					tab === t.id
						? "text-foreground after:absolute after:inset-x-0 after:-bottom-px after:h-[3px] after:bg-primary"
						: current
							? "text-muted-foreground lg:text-foreground lg:after:absolute lg:after:inset-x-0 lg:after:-bottom-px lg:after:h-[3px] lg:after:bg-primary"
							: "text-muted-foreground";
				return (
					<button
						key={t.id}
						id={`editor-tab-${t.id}`}
						type="button"
						role="tab"
						aria-selected={tab === t.id}
						aria-controls={
							t.id === "preview" ? "editor-preview" : `editor-panel-${t.id}`
						}
						tabIndex={tab === t.id ? 0 : -1}
						className={`relative flex h-12 items-center justify-center gap-2 text-[15px] font-bold outline-none hover:text-foreground focus-visible:z-10 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${state} ${t.id === "preview" ? "lg:hidden" : ""}`}
						onClick={() => props.onTab(t.id)}
					>
						{t.name}
						{props.counts[t.id] > 0 && (
							<span className="bg-destructive px-1.5 text-xs font-bold text-destructive-foreground tabular-nums">
								{props.counts[t.id]}
								<span className="sr-only">
									{props.counts[t.id] === 1 ? " problem" : " problems"}
								</span>
							</span>
						)}
					</button>
				);
			})}
		</div>
	);
}

/**
 * Says that the saved hand was deleted or saved again somewhere else while
 * it was open here, or that a save was refused because it was saved again,
 * and offers the ways on: a new hand, or once it was saved again, over that
 * version.
 */
function ElsewhereNotice(props: {
	ref: Ref<HTMLDivElement>;
	what: Elsewhere;
	refused: boolean;
	onSaveAnyway: () => void;
	onSaveAsNew: () => void;
}) {
	const deleted = props.what === "deleted";
	return (
		<div
			ref={props.ref}
			role="alert"
			className="mx-4 mt-3 flex scroll-mt-3 flex-col gap-2 border-l-4 border-destructive bg-card px-3 py-2 text-[15px] leading-[1.4] sm:mx-6 lg:mx-4"
		>
			<p>
				<span className="font-bold">
					{deleted
						? "This hand was deleted while you were editing it."
						: props.refused
							? "Your changes weren't saved: this hand was saved again somewhere else while you were editing it."
							: "This hand was saved again somewhere else while you were editing it."}
				</span>{" "}
				{deleted
					? "Your work is still here. Save it as a new hand to keep it; it gets a new link."
					: "Your work is still here. “Save anyway” replaces that version with yours. “Save as a new hand” keeps both; yours gets a new link."}
			</p>
			<div className="flex flex-wrap gap-2">
				{!deleted && (
					<Button variant="outline" size="touch" onClick={props.onSaveAnyway}>
						Save anyway
					</Button>
				)}
				<Button variant="outline" size="touch" onClick={props.onSaveAsNew}>
					Save as a new hand
				</Button>
			</div>
		</div>
	);
}

/**
 * Says that a save whose answer was lost did go through, once the page sees
 * the hand stored with its record, while the page stays because it is in use;
 * and, with `changed`, that what was changed after that save is not saved.
 * The live region is always there, so a screen reader hears what appears
 * in it, politely, as a status.
 */
function SavedEarlierNotice(props: { shown: boolean; changed: boolean }) {
	const { shown, changed } = props;
	return (
		<div aria-live="polite" data-saved-earlier>
			{shown && (
				<div className="mx-4 mt-3 border-l-4 border-primary bg-card px-3 py-2 text-[15px] leading-[1.4] sm:mx-6 lg:mx-4">
					<p>
						<span className="font-bold">Your earlier save went through.</span>{" "}
						{changed
							? "The hand is saved as it was when you saved it. What you changed after that is still here, not saved yet."
							: "All your changes to the hand are saved."}
					</p>
				</div>
			)}
		</div>
	);
}

/** How long a read of the stored hand, after a refusal, may take (ms). */
const READ_TIME_LIMIT = 5000;

/** "Save changes" wasn't sent, because the browser is offline. */
const OFFLINE_EDIT =
	"You're offline, so your changes weren't saved. Your work is still here. Save again once you're connected.";
/**
 * "Save changes" got no answer: none came in time, or the connection dropped
 * on the way. It may have been saved; the page knows once it sees the hand
 * stored with what it sent (`docs/design/editor.md`).
 */
export const NO_ANSWER_EDIT =
	"No answer came from the server, so this page can't tell whether your changes were saved. Your work is still here. Save again to be sure. If the connection was down, the save is sent when it comes back, so it may still be saved then, even after you leave this page.";

/**
 * The live connection dropped while the save was on its way: the Convex
 * client fails the call with these words (`request_manager.js`, on
 * reconnecting). It may have reached the server.
 */
const lostOnTheWay = (error: unknown) =>
	error instanceof Error &&
	error.message.includes("Connection lost while action was in flight");

/** The `updatedAt` a refusal says is stored, when the hand was saved again. */
function staleAt(error: unknown): number | null {
	if (failureCode(error) !== "stale") return null;
	const at = (error as { data: { updatedAt?: unknown } }).data.updatedAt;
	return typeof at === "number" ? at : null;
}

/** What stands in the way of saving; a row goes to its place. */
function ProblemList(props: {
	problems: Problem[];
	onGo: (problem: Problem) => void;
}) {
	const { problems } = props;
	return (
		<div
			role="alert"
			className="mx-4 mt-3 border-l-4 border-destructive bg-card py-2 text-[15px] leading-[1.4] sm:mx-6 lg:mx-4"
		>
			<p className="px-3 font-bold">
				{problems.length} {problems.length === 1 ? "problem" : "problems"} to
				fix before saving
			</p>
			<ul className="max-h-[30dvh] overflow-y-auto">
				{problems.map((problem) => (
					<li key={`${problem.at.tab}:${problem.at.id}`}>
						<button
							type="button"
							className="flex min-h-9 w-full items-baseline gap-2 px-3 py-1.5 text-left outline-none hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
							onClick={() => props.onGo(problem)}
						>
							<span className="shrink-0 bg-destructive px-1.5 py-0.5 text-xs font-bold uppercase tracking-[0.06em] text-destructive-foreground">
								{problem.at.tab}
							</span>
							<span>{problem.message}</span>
						</button>
					</li>
				))}
			</ul>
		</div>
	);
}

/**
 * The preview: the replayer's stage on the hand as far as it is built, with
 * its scrubber and a short transport.
 */
function Preview(props: {
	className: string;
	timeline: Timeline;
	/** The setup has a problem, so the timeline is not this hand's. */
	stale: boolean;
	playback: ReturnType<typeof usePlayback>;
	onStep: (step: number) => void;
	names: ReturnType<typeof namesOf>;
	units: Units;
	onUnits: (units: Units) => void;
	amount: (n: number) => string;
	/** The replay's Sound switch: one stored choice for both. */
	sound: boolean;
	onSound: (on: boolean) => void;
	/** The hand being built, whose actions take the notes. */
	draft: Draft;
	/** How many of the record's actions are forced posts, before the draft's. */
	postCount: number;
	/** Opens the note of the action on screen. */
	onNote: (target: NonNullable<NoteTarget>) => void;
}) {
	const { timeline, playback, names, units, amount, draft } = props;
	const { t, step, played, playing } = playback;
	const { frames } = timeline;
	const frame = frames[step];
	const last = frames.length - 1;
	const theme = usePageTheme();
	const scrubberId = useId();
	// The bar waits for the hand-off in a hold the clock played into.
	const scene = useMemo(
		() => sceneAt(timeline, t, played),
		[timeline, t, played],
	);
	// As the replay writes the hand's plates (the table's `plateForm`).
	const plates = useMemo(() => plateForm(timeline, units), [timeline, units]);
	const rows = useMemo(
		() => logRows(timeline, names, amount),
		[timeline, names, amount],
	);
	const marks = useMemo(() => scrubMarks(timeline), [timeline]);
	// The draft's action on screen, which a note goes on: none on the deal, a
	// street, the showdown or the award, nor on a forced post.
	const at =
		!props.stale && frame.kind === "action"
			? frame.actions[0] - props.postCount
			: -1;
	const noteTarget: NoteTarget =
		at >= 0 && at < draft.actions.length
			? { index: at, step, text: rows[step].text }
			: null;
	const description = [
		`Poker table, ${STREET_NAMES[frame.street].toLowerCase()}, step ${step + 1} of ${frames.length}.`,
		frame.kind === "action" || frame.kind === "award"
			? `${rows[step].text}.`
			: null,
		scene.note ? `Note: ${scene.note}` : null,
	]
		.filter(Boolean)
		.join(" ");

	return (
		<section
			id="editor-preview"
			aria-label="Preview"
			className={`${props.className} flex-col lg:min-w-0 lg:flex-1`}
		>
			{props.stale ? (
				<div className="flex h-[min(133vw,calc(100dvh-14rem))] min-h-80 items-center justify-center px-4 text-center text-[15px] text-muted-foreground sm:h-[min(72vw,calc(100dvh-14rem))] lg:h-auto lg:min-h-0 lg:flex-1">
					<p role="status">Finish the setup to see the table.</p>
				</div>
			) : (
				<Stage
					timeline={timeline}
					scene={scene}
					names={names}
					theme={theme}
					units={units}
					equity={NO_EQUITY}
					plates={plates}
					step={step}
					description={description}
					size="h-[min(133vw,calc(100dvh-14rem))] min-h-80 sm:h-[min(72vw,calc(100dvh-14rem))] lg:h-auto lg:min-h-0 lg:flex-1"
				/>
			)}
			<div
				className={`flex flex-col gap-3 px-4 pb-4 sm:px-6 ${props.stale ? "invisible" : ""}`}
			>
				<div>
					<output
						htmlFor={scrubberId}
						className={`${label} tabular-nums`}
						data-step={step}
					>
						{STREET_NAMES[frame.street]} · Step {step + 1} of {frames.length}
					</output>
					<Scrubber
						id={scrubberId}
						marks={marks}
						step={step}
						last={last}
						valueText={`Step ${step + 1} of ${frames.length}: ${rows[step].text}`}
						onStep={props.onStep}
					/>
				</div>
				<div className="flex flex-wrap items-center gap-x-2 gap-y-3">
					<Button
						variant="outline"
						size="icon-touch"
						aria-label="Step back"
						disabled={step === 0}
						onClick={playback.stepBack}
					>
						<StepBackIcon />
					</Button>
					<Button
						variant="outline"
						size="touch"
						className="w-[104px]"
						onClick={playback.toggle}
					>
						{playing ? <PauseIcon /> : <PlayIcon />}
						{playing ? "Pause" : "Play"}
					</Button>
					<Button
						variant="outline"
						size="icon-touch"
						aria-label="Step forward"
						disabled={step === last}
						onClick={playback.stepForward}
					>
						<StepForwardIcon />
					</Button>
					<NoteButton
						target={noteTarget}
						noted={
							noteTarget !== null && Boolean(draft.notes[noteTarget.index])
						}
						onOpen={() => noteTarget && props.onNote(noteTarget)}
					/>
					{/* Below 640px the switches have a line of their own. */}
					<div className="flex w-full items-center gap-4 sm:ml-auto sm:w-auto">
						{/* biome-ignore lint/a11y/noLabelWithoutControl: the switch is the control. */}
						<label className="flex h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
							<Switch
								checked={units === "bb"}
								onCheckedChange={(on) => props.onUnits(on ? "bb" : "chips")}
							/>
							BB
						</label>
						{/* biome-ignore lint/a11y/noLabelWithoutControl: the switch is the control. */}
						<label className="flex h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
							<Switch checked={props.sound} onCheckedChange={props.onSound} />
							Sound
						</label>
					</div>
				</div>
			</div>
		</section>
	);
}

const NO_EQUITY = { status: "none" } as const;

/** A new hand, at `/new`. */
export function NewHandPage() {
	const [initial] = useState(newDraft);
	return <EditorPage initial={initial} />;
}
