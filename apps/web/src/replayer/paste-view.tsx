import { Button } from "@hand-replayer/ui/components/button";
import { useRouter } from "@tanstack/react-router";
import {
	type DragEvent,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { readHandFile } from "./hand-file";
import type { ImportProgress, ImportResult } from "./import-hands";
import { field, label, TopBar } from "./ui";

/** Height of a line of the paste box, in px: 13px mono at 1.5. */
const LINE_HEIGHT = 19.5;

const count = (n: number) => n.toLocaleString("en-US");

/** Whether a drag carries files, not text or a link. */
const carriesFiles = (event: DragEvent) =>
	event.dataTransfer.types.includes("Files");

/**
 * Marks the box while a file is dragged over it, on the element itself:
 * drawing the box again is what the memo around it avoids.
 */
const markDrop = (event: DragEvent, on: boolean) => {
	if (on) event.currentTarget.setAttribute("data-drop", "true");
	else event.currentTarget.removeAttribute("data-drop");
};

/**
 * The paste box and what the last import said about its text. Pasting
 * imports at once; the button is for text that was typed or corrected. A
 * .txt file chosen with "Choose a file" or dropped on the box is read here,
 * in the browser, and imported as a paste is.
 */
export function PasteView(props: {
	text: string;
	/** What importing `text` gave, or null when it has changed since. */
	result: ImportResult | null;
	/** How far the import that is running has got, when it takes a while. */
	progress: ImportProgress | null;
	onChange: (text: string) => void;
	onImport: (text: string) => void;
	/** Stops the import that is running. */
	onStop: () => void;
	/** Goes back to the hand that is loaded, when there is one. */
	onBack?: () => void;
}) {
	const { text, result, progress } = props;
	const boxId = useId();
	const box = useRef<HTMLTextAreaElement>(null);
	const pasted = useRef(false);
	const picker = useRef<HTMLInputElement>(null);
	/** Why the last file chosen or dropped wasn't read, until the text changes. */
	const [fileMessage, setFileMessage] = useState<string | null>(null);
	const problems = result?.errors ?? [];
	// Only a problem needs the lines, and a long paste has a lot of them.
	const lines = useMemo(
		() => (problems.length ? text.split("\n") : []),
		[text, problems.length],
	);

	// The page is drawn by the server first, so text can be in the box before
	// this code runs. Take it as if it had just been pasted.
	const [ready, setReady] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: once, when the page comes alive.
	useEffect(() => {
		setReady(true);
		// The box takes the focus when the view opens, so that a paste needs
		// no press on it first; not from wherever the visitor put the focus
		// while the page was loading. Only where there is a mouse or the like:
		// on a touch screen a paste starts with a press on the box either way,
		// and a focus nobody asked for can raise the on-screen keyboard.
		const focused = document.activeElement;
		if (
			(!focused || focused === document.body) &&
			window.matchMedia("(pointer: fine)").matches
		)
			box.current?.focus({ preventScroll: true });
		const early = box.current?.value;
		if (early && early !== text) {
			props.onChange(early);
			props.onImport(early);
		}
	}, []);

	/** Selects a line of the pasted text, so its problem can be found and fixed. */
	const selectLine = (line: number) => {
		const start =
			lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
		const area = box.current;
		if (!area) return;
		area.focus();
		area.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
		area.scrollTop = Math.max(0, (line - 4) * LINE_HEIGHT);
	};

	// A box that holds megabytes is slow to touch, so nothing touches it while
	// an import's progress is drawn beside it. It is the same element until
	// its text changes, so React leaves it alone (bringing it up to date took
	// about 200ms each time); and it is contained, so the browser doesn't go
	// through its text for every frame drawn elsewhere on the page (27ms).
	const latest = useRef(props);
	latest.current = props;

	// A file read belongs to the box as it was when the read began, as an
	// import does: another file, any change to the text, "Replay hand",
	// "Cancel", a move in the history or leaving the view stops it, and a read
	// that ends after that is dropped, its text and its message alike.
	const fileRead = useRef(0);
	const stopFileRead = useCallback(() => {
		fileRead.current++;
	}, []);
	const { history } = useRouter();
	useEffect(() => history.subscribe(stopFileRead), [history, stopFileRead]);
	useEffect(() => stopFileRead, [stopFileRead]);

	/** Reads a file and imports its text, or says why it can't. */
	const takeFile = async (file: File) => {
		const id = ++fileRead.current;
		const read = await readHandFile(file);
		if (fileRead.current !== id) return;
		if ("problem" in read) {
			setFileMessage(read.problem);
			return;
		}
		setFileMessage(null);
		latest.current.onChange(read.text);
		latest.current.onImport(read.text);
	};
	const takeFiles = (files: FileList | null) => {
		if (!files?.length) return;
		if (files.length > 1) {
			stopFileRead();
			setFileMessage("Choose one file at a time.");
			return;
		}
		void takeFile(files[0]);
	};
	const takeDropped = useRef(takeFiles);
	takeDropped.current = takeFiles;
	const area = useMemo(
		() => (
			<textarea
				id={boxId}
				ref={box}
				data-ready={ready}
				className={`${field} contain-content data-[drop=true]:outline-solid data-[drop=true]:outline-2 data-[drop=true]:outline-offset-2 data-[drop=true]:outline-ring min-h-60 w-full resize-y px-3 py-2 font-mono text-[13px] leading-[1.5] font-normal placeholder:text-muted-foreground`}
				rows={12}
				wrap="off"
				spellCheck={false}
				autoCapitalize="off"
				autoCorrect="off"
				placeholder="PokerStars Hand #999000000301: Tournament #999000301, …"
				value={text}
				onPaste={() => {
					pasted.current = true;
				}}
				onChange={(event) => {
					stopFileRead();
					setFileMessage(null);
					latest.current.onChange(event.target.value);
					if (pasted.current) latest.current.onImport(event.target.value);
					pasted.current = false;
				}}
				// Text dragged onto the box goes in as the browser puts it; a
				// file is read and imported in place of what the box holds.
				onDragOver={(event) => {
					if (!carriesFiles(event)) return;
					event.preventDefault();
					event.dataTransfer.dropEffect = "copy";
					markDrop(event, true);
				}}
				onDragLeave={(event) => markDrop(event, false)}
				onDrop={(event) => {
					markDrop(event, false);
					if (!carriesFiles(event)) return;
					event.preventDefault();
					takeDropped.current(event.dataTransfer.files);
				}}
			/>
		),
		[boxId, ready, text, stopFileRead],
	);

	const heading = problems.length
		? `${problems.length} ${problems.length === 1 ? "problem" : "problems"} in this text`
		: null;

	return (
		<div className="flex min-h-dvh flex-col">
			<TopBar />
			<main className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 pt-8 pb-12 sm:px-6">
				<div className="flex flex-col gap-3">
					<h1 className="text-[32px] leading-[1.05] font-bold md:text-[44px]">
						Paste a hand. Watch it back.
					</h1>
					<p className="text-[15px] leading-[1.4] text-muted-foreground">
						Paste a PokerStars or GGPoker hand history, from a cash game or a
						tournament, and step through it with the pot odds, SPR and equity of
						every street. You can also choose or drop a .txt file of it. Several
						hands at once are fine. Nothing is saved or uploaded.
					</p>
				</div>

				<form
					className="flex flex-col gap-3"
					onSubmit={(event) => {
						event.preventDefault();
						stopFileRead();
						props.onImport(text);
					}}
				>
					<label htmlFor={boxId} className={label}>
						Hand history
					</label>
					{area}

					{fileMessage && (
						<p
							role="alert"
							className="border-l-4 border-destructive bg-card px-3 py-3 text-[15px] leading-[1.4]"
						>
							{fileMessage}
						</p>
					)}

					{heading && (
						<div
							role="alert"
							className="border-l-4 border-destructive bg-card py-3 text-[15px] leading-[1.4]"
						>
							<p className="px-3 font-bold">{heading}</p>
							<ul className="mt-1 max-h-[40dvh] overflow-y-auto">
								{problems.map((problem) => (
									<li key={`${problem.line}: ${problem.message}`}>
										<button
											type="button"
											className="flex w-full flex-col gap-1 px-3 py-2 text-left outline-none hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
											onClick={() => selectLine(problem.line)}
										>
											<span className="flex items-baseline gap-2">
												<span className="shrink-0 bg-destructive px-1.5 py-0.5 text-xs font-bold uppercase tracking-[0.06em] text-destructive-foreground tabular-nums">
													Line {problem.line}
												</span>
												<span>{problem.message}</span>
											</span>
											<span className="truncate font-mono text-[13px] font-normal text-muted-foreground">
												{lines[problem.line - 1] ?? ""}
											</span>
										</button>
									</li>
								))}
							</ul>
						</div>
					)}

					{progress && (
						<div className="flex flex-col gap-2">
							<p className={`${label} tabular-nums`}>
								Reading hands · {count(progress.done)} of{" "}
								{count(progress.total)}
							</p>
							<progress
								className="reading"
								aria-label="Reading hands"
								value={progress.done}
								max={progress.total}
							/>
						</div>
					)}

					<div className="flex flex-wrap gap-2">
						<Button
							type="submit"
							size="touch"
							disabled={!text.trim() || progress !== null}
						>
							Replay hand
						</Button>
						{!progress && (
							<>
								<Button
									type="button"
									variant="outline"
									size="touch"
									onClick={() => picker.current?.click()}
								>
									Choose a file
								</Button>
								{/* Read in the browser only; the button above opens it. */}
								<input
									ref={picker}
									type="file"
									accept=".txt,text/plain"
									hidden
									tabIndex={-1}
									onChange={(event) => {
										takeFiles(event.target.files);
										// The same file can be chosen again.
										event.target.value = "";
									}}
								/>
							</>
						)}
						{progress && (
							<Button
								type="button"
								variant="ghost"
								size="touch"
								onClick={() => {
									stopFileRead();
									props.onStop();
								}}
							>
								Cancel
							</Button>
						)}
						{props.onBack && !progress && (
							<Button
								type="button"
								variant="ghost"
								size="touch"
								onClick={props.onBack}
							>
								Back to the replay
							</Button>
						)}
					</div>
				</form>
			</main>
		</div>
	);
}
