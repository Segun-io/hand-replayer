import {
	type ExportFormat,
	type ExportWarning,
	exportCaveats,
	exportGGPoker,
	exportPokerStars,
	gtowWarnings,
	type HandRecord,
	SITES,
} from "@hand-replayer/engine";
import type { Timeline } from "@hand-replayer/table";
import { Button } from "@hand-replayer/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@hand-replayer/ui/components/dialog";
import { Switch } from "@hand-replayer/ui/components/switch";
import { useId, useMemo, useRef, useState } from "react";
import { namesOf } from "./hand-text";
import { copy } from "./share";
import { field, label } from "./ui";

export const GTOW_UPLOAD_HELP =
	"https://help.gtowizard.com/how-to-upload-your-hand-histories/";
const ISSUES = "https://github.com/Segun-io/hand-replayer/issues/";

const EXPORTERS: Record<
	ExportFormat,
	(record: HandRecord, options: { playedAt?: string }) => string
> = { pokerstars: exportPokerStars, ggpoker: exportGGPoker };

/**
 * The record with every screen name replaced by the one the page shows while
 * names are hidden: "Hero" for the hero, and "Villain BTN" or "Player SB"
 * (the position) for the others, so the hero is still the hero for GTO
 * Wizard. A renamed hand is not the hand its source names, so the exporters
 * give it a made-up hand id (its fingerprint no longer matches).
 */
export function withHiddenNames(timeline: Timeline): HandRecord {
	const { record } = timeline;
	const names = namesOf(timeline, true).full;
	const used = new Set<string>();
	return {
		...record,
		seats: record.seats.map((s) => {
			// Positions name each seat once; the seat number keeps it so if not.
			let name = names[s.seat];
			if (used.has(name)) name = `${name} ${s.seat}`;
			used.add(name);
			return { ...s, name };
		}),
	};
}

/** The exporter's text exactly as it wrote it, or why it wouldn't. */
export function exportText(
	record: HandRecord,
	format: ExportFormat,
	playedAt: string,
): { text: string } | { error: string } {
	try {
		return { text: EXPORTERS[format](record, { playedAt }) };
	} catch (e) {
		return { error: e instanceof Error ? e.message : String(e) };
	}
}

/** `hand-<hand id>-pokerstars.txt`, from the id the text was written with. */
export function fileName(text: string, format: ExportFormat) {
	const id = /^\S.*?#(\w+)/.exec(text)?.[1];
	return `hand-${id ? `${id}-` : ""}${format}.txt`;
}

/**
 * Hands the text to the browser as a file, as the exporter wrote it: a Blob
 * of a string is its UTF-8 bytes with no byte order mark, and line endings
 * stay as they are.
 */
function download(text: string, name: string) {
	const url = URL.createObjectURL(
		new Blob([text], { type: "text/plain;charset=utf-8" }),
	);
	const a = document.createElement("a");
	a.href = url;
	a.download = name;
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * "Export text" in the replay, and its dialog: the hand as PokerStars or
 * GGPoker hand-history text, to copy or download, with what GTO Wizard may
 * make of it and where the text is known to differ from the site's.
 */
export function ExportTextButton(props: {
	timeline: Timeline;
	anonymize: boolean;
}) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button variant="outline" size="touch" onClick={() => setOpen(true)}>
				Export text
			</Button>
			{open && (
				<ExportTextDialog
					timeline={props.timeline}
					anonymize={props.anonymize}
					onClose={() => setOpen(false)}
				/>
			)}
		</>
	);
}

function ExportTextDialog(props: {
	timeline: Timeline;
	anonymize: boolean;
	onClose: () => void;
}) {
	const { timeline } = props;
	const record = timeline.record;
	const [format, setFormat] = useState<ExportFormat>("pokerstars");
	const [hidden, setHidden] = useState(props.anonymize);
	const [copied, setCopied] = useState<"idle" | "copied" | "select">("idle");
	// A hand with no source is dated when the dialog opens, once, so the text
	// doesn't change while it is open.
	const [playedAt] = useState(() => new Date().toISOString());
	const box = useRef<HTMLTextAreaElement>(null);
	const textId = useId();
	const formatName = useId();

	const exported = useMemo(() => {
		const r = hidden ? withHiddenNames(timeline) : record;
		return exportText(r, format, playedAt);
	}, [timeline, record, hidden, format, playedAt]);
	const warnings = useMemo(() => gtowWarnings(record), [record]);
	const caveats = useMemo(
		() => exportCaveats(record, format),
		[record, format],
	);
	const text = "text" in exported ? exported.text : null;
	const hasNotes = Object.keys(record.notes ?? {}).length > 0;

	const pick = (next: ExportFormat) => {
		setFormat(next);
		setCopied("idle");
	};

	return (
		<Dialog open onOpenChange={(open) => !open && props.onClose()}>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Export hand history</DialogTitle>
					<DialogDescription>
						The hand as hand-history text, for GTO Wizard or a tracker. It is
						made in this browser; nothing is sent anywhere.
					</DialogDescription>
				</DialogHeader>

				<fieldset className="flex flex-col gap-1">
					<legend className={`${label} mb-1`}>Format</legend>
					<div className="grid grid-cols-2 border border-input">
						{(["pokerstars", "ggpoker"] as const).map((f) => (
							<label
								key={f}
								className={`relative flex min-h-11 cursor-pointer flex-col justify-center border-l border-border px-3 py-2 first:border-l-0 hover:bg-muted has-focus-visible:outline-solid has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring ${
									format === f
										? "bg-muted text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:bg-primary"
										: "text-muted-foreground"
								}`}
							>
								<input
									type="radio"
									name={formatName}
									value={f}
									checked={format === f}
									onChange={() => pick(f)}
									className="sr-only"
								/>
								<span className="text-sm font-semibold">{SITES[f]}</span>
								{f === "pokerstars" && (
									<span className="text-xs font-semibold">
										Recommended for GTO Wizard
									</span>
								)}
							</label>
						))}
					</div>
				</fieldset>

				<div className="flex flex-col gap-1">
					{/* biome-ignore lint/a11y/noLabelWithoutControl: the switch is the control. */}
					<label className="flex h-11 cursor-pointer items-center gap-2 self-start text-sm font-semibold">
						<Switch
							checked={hidden}
							onCheckedChange={(on) => {
								setHidden(on);
								setCopied("idle");
							}}
						/>
						Hide screen names
					</label>
					<p className="text-muted-foreground">
						{hidden
							? "Every screen name is replaced by the one the page shows: Hero for the hero, the others by position. GTO Wizard still knows the hero, from the “Dealt to” line. The hand number is made up too; the table name, tournament number and time stay."
							: "The text has every player's real screen name, as the original history has."}
					</p>
				</div>

				{"error" in exported ? (
					<p
						role="alert"
						className="border-l-4 border-destructive bg-background px-3 py-3"
					>
						<span className="font-bold">
							This hand can't be written as {SITES[format]} text.
						</span>{" "}
						{exported.error}
					</p>
				) : (
					<div className="flex flex-col gap-1">
						<label htmlFor={textId} className={label}>
							{SITES[format]} text
						</label>
						<textarea
							id={textId}
							ref={box}
							readOnly
							rows={5}
							value={exported.text}
							spellCheck={false}
							wrap="off"
							className={`${field} min-w-0 resize-none bg-background px-3 py-2.5 font-mono text-[13px] leading-[1.5]`}
						/>
						<p className={`${label} min-h-4`} aria-live="polite">
							{copied === "copied"
								? "Copied"
								: copied === "select"
									? "Selected: press Ctrl+C or ⌘C to copy"
									: ""}
						</p>
					</div>
				)}

				{/* Under the text, so the actions are in sight without scrolling past the notes. */}
				<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
					<Button
						variant="outline"
						size="touch"
						disabled={text === null}
						onClick={async () => {
							if (text === null) return;
							if (await copy(text)) setCopied("copied");
							else {
								box.current?.select();
								setCopied("select");
							}
						}}
					>
						Copy text
					</Button>
					<Button
						size="touch"
						disabled={text === null}
						onClick={() =>
							text !== null && download(text, fileName(text, format))
						}
					>
						Download .txt
					</Button>
				</div>

				<Notes
					title="GTO Wizard"
					intro={
						<>
							GTO Wizard imported hands written this way on 28 November 2026.
							Whether it analyses them isn't confirmed yet.{" "}
							<a
								href={GTOW_UPLOAD_HELP}
								target="_blank"
								rel="noreferrer"
								className="font-semibold text-foreground underline underline-offset-2 outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
							>
								How to upload to GTO Wizard
							</a>
						</>
					}
					items={warnings}
				/>
				{text !== null && (caveats.length > 0 || hasNotes) && (
					<Notes
						title="In this text"
						items={caveats}
						extra={
							hasNotes
								? "Notes aren't part of hand-history text, so they are left out."
								: undefined
						}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

/** A section of warnings: each a title, what is known, and its basis. */
function Notes(props: {
	title: string;
	intro?: React.ReactNode;
	items: ExportWarning[];
	extra?: string;
}) {
	return (
		<section className="flex flex-col gap-2" aria-label={props.title}>
			<h3 className={label}>{props.title}</h3>
			{props.intro && <p className="text-muted-foreground">{props.intro}</p>}
			{props.items.length > 0 && (
				<ul className="flex flex-col gap-2">
					{props.items.map((w) => (
						<li
							key={w.kind}
							data-warning={w.kind}
							className="border-l-4 border-primary bg-background px-3 py-2"
						>
							<p className="flex flex-wrap items-baseline gap-x-2">
								<span className="font-bold">{w.title}</span>
								<span className="bg-muted px-1 text-xs font-semibold uppercase tracking-[0.06em]">
									{w.basis === "tested" ? "Known" : "Not checked"}
								</span>
							</p>
							<p className="text-muted-foreground">
								{w.detail}
								{w.issue && (
									<>
										{" "}
										<a
											href={`${ISSUES}${w.issue}`}
											target="_blank"
											rel="noreferrer"
											className="text-foreground underline underline-offset-2 outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
										>
											Issue #{w.issue}
										</a>
									</>
								)}
							</p>
						</li>
					))}
				</ul>
			)}
			{props.extra && <p className="text-muted-foreground">{props.extra}</p>}
		</section>
	);
}
