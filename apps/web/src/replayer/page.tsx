import type { HandRecord } from "@hand-replayer/engine";
import { Button } from "@hand-replayer/ui/components/button";
import { MenuItem, MenuSeparator } from "@hand-replayer/ui/components/menu";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
	type ImportProgress,
	type ImportResult,
	importSteps,
} from "./import-hands";
import { PasteView } from "./paste-view";
import { ReplayView } from "./replay-view";
import { SaveShareButton } from "./share";
import { NewHandIcon } from "./ui";

declare module "@tanstack/react-router" {
	interface HistoryState {
		/** The history entry is the replay view; without it, the paste view. */
		replay?: boolean;
	}
}

/** What the last paste that gave at least one hand gave. */
interface Loaded {
	/** Counts the imports, so a new paste starts a new replay. */
	id: number;
	hands: HandRecord[];
	problems: number;
}

/** How long a paste is read for before the browser gets a turn, in ms. */
const SLICE = 12;
/** How often the progress on screen is brought up to date, in ms. */
const PROGRESS_EVERY = 100;

/** Runs a task after the browser has had its turn to draw and take input. */
function afterATurn(task: () => void) {
	const channel = new MessageChannel();
	channel.port1.onmessage = () => {
		channel.port1.close();
		task();
	};
	channel.port2.postMessage(null);
}

/**
 * The replayer, at `/replay`: paste a hand history and watch it back.
 * Nothing is saved; the hands live in this component, so a reload starts
 * again from an empty paste box. The replay is its own entry in the
 * browser's history, at the same address, so going back from it returns to
 * the paste view.
 */
export default function ReplayerPage() {
	const [text, setText] = useState("");
	const [result, setResult] = useState<ImportResult | null>(null);
	const [progress, setProgress] = useState<ImportProgress | null>(null);
	const [loaded, setLoaded] = useState<Loaded | null>(null);
	const [index, setIndex] = useState(0);
	const navigate = useNavigate();
	const { history } = useRouter();
	const onReplayEntry = useRouterState({
		select: (state) => state.location.state.replay === true,
	});
	const view = onReplayEntry && loaded ? "replay" : "paste";

	// An entry left from before a reload says "replay", but its hand is gone:
	// make it a paste entry, so that going back never lands on it as a replay
	// of some other hand.
	useEffect(() => {
		if (onReplayEntry && !loaded) navigate({ to: "/replay", replace: true });
	}, [onReplayEntry, loaded, navigate]);

	// Each view starts at its top: the replay opens on the table, not at the
	// scroll position the paste box was left at.
	const replay = view === "replay" ? loaded?.id : undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when the view changes.
	useEffect(() => {
		window.scrollTo(0, 0);
	}, [replay]);

	// The import that is running; a newer one, or any change, takes its place.
	const job = useRef(0);
	const stopImport = () => {
		job.current++;
		setProgress(null);
	};
	useEffect(
		() => () => {
			job.current++;
		},
		[],
	);
	// A read belongs to the paste view it was started from. Any move in the
	// history (back, forward, a replay or another page opened) stops it there
	// and then, before the next slice, so it never opens its hands over a
	// view the reader has gone to since.
	useEffect(
		() =>
			history.subscribe(() => {
				job.current++;
				setProgress(null);
			}),
		[history],
	);

	const openReplay = () => navigate({ to: "/replay", state: { replay: true } });
	// A replay entry is always opened from a paste entry, which is under it.
	const openPaste = () => history.back();

	/**
	 * Reads the text in slices, so a session of hundreds of hands shows its
	 * progress and never stalls the page. A paste of a few hands is done
	 * within the first slice, before anything is drawn.
	 */
	const importText = (value: string) => {
		stopImport();
		setResult(null);
		if (!value.trim()) return;
		const id = job.current;
		const steps = importSteps(value);
		let shownAt = 0;
		const readSlice = () => {
			if (job.current !== id) return;
			const until = performance.now() + SLICE;
			let step = steps.next();
			while (!step.done && performance.now() < until) step = steps.next();
			if (!step.done) {
				if (performance.now() - shownAt >= PROGRESS_EVERY) {
					shownAt = performance.now();
					setProgress(step.value);
				}
				afterATurn(readSlice);
				return;
			}
			const imported = step.value;
			setProgress(null);
			setResult(imported);
			if (imported.hands.length === 0) return;
			setLoaded((before) => ({
				id: (before?.id ?? 0) + 1,
				hands: imported.hands,
				problems: imported.errors.length,
			}));
			setIndex(0);
			openReplay();
		};
		readSlice();
	};

	if (view === "replay" && loaded)
		return (
			<ReplayView
				key={loaded.id}
				hands={loaded.hands}
				index={index}
				onPick={setIndex}
				problems={loaded.problems}
				onReview={openPaste}
				moreItems={
					<>
						<MenuSeparator />
						<MenuItem onClick={openPaste}>
							<NewHandIcon />
							New hand
						</MenuItem>
					</>
				}
				actions={
					<>
						{/* Below 768px New hand is in "More actions" (docs/design/
						    replayer.md, "Top bar"). */}
						<Button
							variant="outline"
							size="touch"
							className="max-md:hidden"
							onClick={openPaste}
						>
							New hand
						</Button>
						{/* A new hand picked from the list is a new hand to save. */}
						<SaveShareButton
							key={`${loaded.id}:${index}`}
							record={loaded.hands[index]}
						/>
					</>
				}
			/>
		);
	return (
		<PasteView
			text={text}
			result={result}
			progress={progress}
			onChange={(value) => {
				setText(value);
				// What the last import said no longer describes this text.
				stopImport();
				setResult(null);
			}}
			onImport={importText}
			onStop={stopImport}
			onBack={loaded ? openReplay : undefined}
		/>
	);
}
