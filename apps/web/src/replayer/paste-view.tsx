import { Button } from "@hand-replayer/ui/components/button";
import { useEffect, useId, useRef, useState } from "react";
import type { ImportResult } from "./import-hands";
import { field, label, TopBar } from "./ui";

/** Height of a line of the paste box, in px: 13px mono at 1.5. */
const LINE_HEIGHT = 19.5;

/**
 * The paste box and what the last import said about its text. Pasting
 * imports at once; the button is for text that was typed or corrected.
 */
export function PasteView(props: {
	text: string;
	/** What importing `text` gave, or null when it has changed since. */
	result: ImportResult | null;
	onChange: (text: string) => void;
	onImport: (text: string) => void;
	/** Goes back to the hand that is loaded, when there is one. */
	onBack?: () => void;
}) {
	const { text, result } = props;
	const boxId = useId();
	const box = useRef<HTMLTextAreaElement>(null);
	const pasted = useRef(false);
	const lines = text.split("\n");

	// The page is drawn by the server first, so text can be in the box before
	// this code runs. Take it as if it had just been pasted.
	const [ready, setReady] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: once, when the page comes alive.
	useEffect(() => {
		setReady(true);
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

	const problems = result?.kind === "parsed" ? result.errors : [];
	const heading =
		result?.kind === "unsupported"
			? `${result.site} hand histories are not supported yet`
			: problems.length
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
						Paste a PokerStars hand history, from a cash game or a tournament,
						and step through it with the pot odds, SPR and equity of every
						street. Several hands in one paste are fine. Nothing is saved or
						uploaded.
					</p>
				</div>

				<form
					className="flex flex-col gap-3"
					onSubmit={(event) => {
						event.preventDefault();
						props.onImport(text);
					}}
				>
					<label htmlFor={boxId} className={label}>
						Hand history
					</label>
					<textarea
						id={boxId}
						ref={box}
						data-ready={ready}
						className={`${field} min-h-60 w-full resize-y px-3 py-2 font-mono text-[13px] leading-[1.5] font-normal placeholder:text-muted-foreground`}
						rows={12}
						wrap="off"
						spellCheck={false}
						autoCapitalize="off"
						autoCorrect="off"
						placeholder="PokerStars Hand #156605842579: Tournament #1618015625, …"
						value={text}
						onPaste={() => {
							pasted.current = true;
						}}
						onChange={(event) => {
							props.onChange(event.target.value);
							if (pasted.current) props.onImport(event.target.value);
							pasted.current = false;
						}}
					/>

					{heading && (
						<div
							role="alert"
							className="border-l-4 border-destructive bg-card py-3 text-[15px] leading-[1.4]"
						>
							<p className="px-3 font-bold">{heading}</p>
							{result?.kind === "unsupported" ? (
								<p className="px-3 text-muted-foreground">
									Paste a PokerStars hand history for now.
								</p>
							) : (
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
							)}
						</div>
					)}

					<div className="flex flex-wrap gap-2">
						<Button type="submit" size="touch" disabled={!text.trim()}>
							Replay hand
						</Button>
						{props.onBack && (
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
