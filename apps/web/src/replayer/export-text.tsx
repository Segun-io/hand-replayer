import {
	type ExportFormat,
	type ExportWarning,
	exportCaveats,
	exportGGPoker,
	exportPokerStars,
	GTOW_UPLOAD_HELP,
	gtowTested,
	gtowWarnings,
	type HandRecord,
	namesBuyIn,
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

const ISSUES = "https://github.com/Segun-io/hand-replayer/issues/";

const EXPORTERS: Record<
	ExportFormat,
	(record: HandRecord, options: { playedAt?: string }) => string
> = { pokerstars: exportPokerStars, ggpoker: exportGGPoker };

/**
 * The record with what the page hides while names are hidden hidden in the
 * text too, so the hand can't be looked up by it:
 * - every screen name is the one the page shows: "Hero" for the hero, and
 *   "Villain BTN" or "Player SB" (the position) for the others, so the hero
 *   is still the hero for GTO Wizard;
 * - the hand number is made up: the record forgets its fingerprint, so no
 *   exporter keeps the original;
 * - the tournament number and table name are made up, in the target site's
 *   form: with none in the record the exporters make them up (GTO Wizard took
 *   made-up ones, docs/research/gtow/README.md);
 * - the tournament's name, which the page doesn't show either, is left out
 *   unless it is buy-in text such as "$10.00+$1.00 USD", which says no more
 *   than the stakes do.
 * The time stays, to the second, since GTO Wizard lists a hand by its date;
 * the header the history had is forgotten, so the time is written in the
 * zones the exporter writes (UTC and ET, or GGPoker's), not the zone of
 * whoever saved the history.
 */
export function withHiddenNames(timeline: Timeline): HandRecord {
	const { record } = timeline;
	const names = namesOf(timeline, true).full;
	const used = new Set<string>();
	const { tableName: _table, source, tournament, ...rest } = record;
	return {
		...rest,
		seats: record.seats.map((s) => {
			// Positions name each seat once; the seat number keeps it so if not.
			let name = names[s.seat];
			if (used.has(name)) name = `${name} ${s.seat}`;
			used.add(name);
			return { ...s, name };
		}),
		...(tournament && {
			tournament: {
				...tournament,
				id: "",
				name: namesBuyIn(tournament.name) ? tournament.name : "",
			},
		}),
		...(source && {
			source: {
				site: source.site,
				originalHandId: "",
				playedAt: source.playedAt,
				...(source.rawText !== undefined && { rawText: source.rawText }),
			},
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
	// Some browsers (Safari among them) start the download after the click
	// returns, so the URL is kept for a while, as FileSaver.js does.
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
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

	const shown = useMemo(
		() => (hidden ? withHiddenNames(timeline) : record),
		[timeline, record, hidden],
	);
	const exported = useMemo(
		() => exportText(shown, format, playedAt),
		[shown, format, playedAt],
	);
	const warnings = useMemo(
		() => gtowWarnings(record, format),
		[record, format],
	);
	const caveats = useMemo(
		() => exportCaveats(shown, format, { namesHidden: hidden }),
		[shown, format, hidden],
	);
	const text = "text" in exported ? exported.text : null;
	const hasNotes = Object.keys(record.notes ?? {}).length > 0;
	const hero = record.seats.find((s) => s.seat === record.heroSeat);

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
							? `Every screen name is replaced by the one the page shows: ${hero ? `Hero for the hero, the others by position${hero.cards ? ". The hero's cards stay on the “Dealt to” line, where GTO Wizard reads the hero from" : ""}` : "each player by position"}. The hand number${record.tournament ? ", the tournament number and the table" : " and the table name"} are made up${record.tournament ? ", and the tournament's name is left out unless it is the buy-in" : ""}. The time stays, to the second, because GTO Wizard lists a hand by its date: with the stakes, it can still identify the hand to the site and to the players at the table.`
							: "The text has every player's screen name as the hand has it."}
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
							{text !== null && (
								<span data-testid="gtow-tested">
									{gtowTested(record, format)}{" "}
								</span>
							)}
							<a
								href={GTOW_UPLOAD_HELP}
								target="_blank"
								rel="noreferrer"
								className={link}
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

/** The tag beside a warning: what it rests on (`ExportWarning.basis`). */
const BASIS: Record<ExportWarning["basis"], string> = {
	tested: "Known",
	gtowHelp: "GTO Wizard's help",
	unconfirmed: "Not checked",
};

const link =
	"font-semibold text-foreground underline underline-offset-2 outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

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
									{BASIS[w.basis]}
								</span>
							</p>
							<p className="text-muted-foreground">
								{w.detail}
								{w.source && (
									<>
										{" "}
										<a
											href={w.source.href}
											target="_blank"
											rel="noreferrer"
											className={link}
										>
											{w.source.label}
										</a>
									</>
								)}
								{w.issue && (
									<>
										{" "}
										<a
											href={`${ISSUES}${w.issue}`}
											target="_blank"
											rel="noreferrer"
											className={link}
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
