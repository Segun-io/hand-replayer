import {
	formatAmount,
	formatRatio,
	type HandRecord,
	type Street,
	stats,
} from "@hand-replayer/engine";
import {
	buildTimeline,
	equityInSight,
	loadTableFonts,
	type PlateForm,
	plateForm,
	render,
	type Scene,
	sceneAt,
	type ThemeName,
	type Timeline,
	type TurnCell,
	type TurnFigures,
	type TurnStats,
	turnAt,
	turnCells,
	turnStats,
	type Units,
} from "@hand-replayer/table";
import { Button } from "@hand-replayer/ui/components/button";
import {
	Menu,
	MenuContent,
	MenuItem,
	MenuTrigger,
} from "@hand-replayer/ui/components/menu";
import { Switch } from "@hand-replayer/ui/components/switch";
import {
	memo,
	type ReactNode,
	type Ref,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { useSoundChoice, useSoundGestures } from "../sound";
import { usePageTheme } from "../theme";
import {
	awaitsHands,
	equityCell,
	equityInSightOf,
	equityRun,
	equityRunText,
	KNOWN_HANDS_ONLY,
	leavesOutHands,
	NEEDS_TWO_HANDS,
	platesShowEquity,
	SHOW_ALL_CARDS,
	type StepEquity,
	TURNS_UP_KNOWN_HANDS,
	turningMaskOf,
	useEquity,
} from "./equity";
import { ExportTextDialog } from "./export-text";
import {
	estimateLine,
	handOption,
	handTitle,
	type LogRow,
	logRows,
	type Names,
	namesOf,
	rowWords,
	STREET_NAMES,
} from "./hand-text";
import { Scrubber, scrubMarks } from "./scrubber";
import { player } from "./sound/player";
import {
	CardFace,
	ChevronDownIcon,
	ExportTextIcon,
	ExportVideoIcon,
	field,
	label,
	MoreIcon,
	PauseIcon,
	PlayIcon,
	StepBackIcon,
	StepForwardIcon,
	TopBar,
} from "./ui";
import { SPEEDS, type Speed, usePlayback } from "./use-playback";
import { ExportVideoDialog } from "./video/export-dialog";

const STREETS: Street[] = ["preflop", "flop", "turn", "river"];

/** Where the top bar shows the Export button, and "More actions" is gone
 * (Tailwind's `md`, which `max-md:hidden` and `md:hidden` use below). In
 * `rem`, as Tailwind writes it, so the two agree at any browser font size. */
const WIDE_BAR = "(min-width: 48rem)";

/**
 * The replay of one of the pasted hands: the table, the controls under it,
 * and the panel of numbers for the step on screen.
 */
export function ReplayView(props: {
	hands: HandRecord[];
	index: number;
	onPick: (index: number) => void;
	/** The hands saved in this visit, by their place: marked in the list. */
	saved?: ReadonlyMap<number, string>;
	/** How many problems the pasted text had besides the hands it gave. */
	problems: number;
	onReview: () => void;
	/**
	 * The page's own buttons in the top bar, after the exports. A button that
	 * goes into "More actions" below 768px hides itself there. A function is
	 * given whether names are hidden, for buttons that name the hand.
	 */
	actions: ReactNode | ((anonymize: boolean) => ReactNode);
	/** The page's own items in "More actions" below 768px, after the exports. */
	moreItems?: ReactNode;
	/** For another site's iframe: the replay alone, with no top bar. */
	embed?: boolean;
	/**
	 * Whether names start hidden; a saved hand opens with them hidden. Hiding
	 * names also hides the hand and tournament numbers.
	 */
	hideNames?: boolean;
}) {
	const { hands, index } = props;
	const record = hands[index];
	const [units, setUnits] = useState<Units>("chips");
	const [anonymize, setAnonymize] = useState(props.hideNames ?? false);
	// Cards are hidden until they were shown when a replay opens, on every
	// page. The choice lives here and nowhere else: not in the hand, a link or
	// the browser's storage, so it never changes what another viewer sees.
	const [showAll, setShowAll] = useState(false);
	// Stats on the board, a toggle of its own: the to-act figures read no
	// hole card, so they need no card face up. Kept in the page alone, as
	// Show all cards is.
	const [statsOn, setStatsOn] = useState(false);
	const [speed, setSpeed] = useState<Speed>(1);
	const [exporting, setExporting] = useState<"text" | "video" | null>(null);
	// "More actions" is drawn only below 768px and "Export" only from 768px.
	// A menu still open when the page crosses that line (a phone or tablet
	// turned) would hang over a bar with no button under it, so it closes,
	// and a keyboard that was in it goes to the button the bar now shows in
	// its place: Export from More actions, More actions from Export.
	const [moreOpen, setMoreOpen] = useState(false);
	const [exportOpen, setExportOpen] = useState(false);
	const exportButton = useRef<HTMLButtonElement>(null);
	const moreButton = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (!moreOpen && !exportOpen) return;
		const wide = window.matchMedia(WIDE_BAR);
		const onChange = () => {
			if (wide.matches) setMoreOpen(false);
			else setExportOpen(false);
		};
		onChange();
		wide.addEventListener("change", onChange);
		return () => wide.removeEventListener("change", onChange);
	}, [moreOpen, exportOpen]);
	/** Where the focus goes when a menu or an export dialog closes: the
	 * button the bar shows at the width it has then, which may not be the one
	 * that opened it. */
	const backTo = () =>
		window.matchMedia(WIDE_BAR).matches
			? (exportButton.current ?? true)
			: (moreButton.current ?? true);
	const theme = usePageTheme();
	const handId = useId();
	const { title, detail } = handTitle(record, anonymize);

	// The same steps either way; only which cards are face up differs, and
	// with them the equity, which counts only hands that are face up.
	const built = useMemo(() => {
		try {
			return {
				timeline: buildTimeline(record, {
					showCards: showAll ? "known" : "shown",
				}),
			};
		} catch (error) {
			return { error: error instanceof Error ? error.message : String(error) };
		}
	}, [record, showAll]);

	const hand = (
		<section
			aria-label="Hand"
			className={`flex flex-col gap-2 ${props.embed || props.problems > 0 || hands.length > 1 ? "" : "lg:hidden"}`}
		>
			{props.problems > 0 && (
				<div className="flex items-center justify-between gap-2 border-l-4 border-destructive bg-card pl-3 text-[15px] leading-[1.4]">
					<p>
						Imported {hands.length.toLocaleString("en-US")}{" "}
						{hands.length === 1 ? "hand" : "hands"}. {props.problems}{" "}
						{props.problems === 1 ? "problem" : "problems"} in the text.
					</p>
					<Button variant="ghost" size="touch" onClick={props.onReview}>
						Review
					</Button>
				</div>
			)}
			{/* From 1024px the title is in the top bar instead, if there is one. */}
			<div className={props.embed ? "" : "lg:hidden"}>
				<h1 className="text-[15px] leading-[1.4] font-bold">{title}</h1>
				<p className="text-[15px] leading-[1.4] text-muted-foreground">
					{detail}
				</p>
			</div>
			{hands.length > 1 && (
				<div className="flex flex-col gap-1">
					<label htmlFor={handId} className={label}>
						Hand {(index + 1).toLocaleString("en-US")} of{" "}
						{hands.length.toLocaleString("en-US")}
					</label>
					<select
						id={handId}
						className={`${field} h-11 w-full px-3 text-sm font-semibold`}
						value={index}
						onChange={(event) => props.onPick(Number(event.target.value))}
					>
						{hands.map((h, i) => (
							// The list never changes, and a paste can hold a hand twice.
							// biome-ignore lint/suspicious/noArrayIndexKey: see above.
							<option key={i} value={i}>
								{handOption(h, i, anonymize)}
								{props.saved?.has(i) && " · saved"}
							</option>
						))}
					</select>
				</div>
			)}
		</section>
	);

	return (
		<div className="flex min-h-dvh flex-col lg:h-dvh">
			{!props.embed && (
				<TopBar>
					{/* The detail gives way first, then the title: the detail starts
					    from nothing and takes what is left, so the title shrinks only
					    once the detail is gone. */}
					<div className="hidden min-w-0 flex-1 items-baseline gap-3 text-[15px] leading-[1.4] lg:flex">
						<h1 className="min-w-0 truncate font-bold">{title}</h1>
						<p className="min-w-0 flex-1 truncate text-muted-foreground">
							{detail}
						</p>
					</div>
					<div className="flex shrink-0 items-center gap-2">
						{/* The exports, in the menu of one "Export" button, from 768px
						    (docs/design/replayer.md, "Top bar"); below that they are in
						    "More actions". */}
						{built.timeline && (
							<Menu open={exportOpen} onOpenChange={setExportOpen}>
								<MenuTrigger
									ref={exportButton}
									render={
										<Button
											variant="outline"
											size="touch"
											className="max-md:hidden"
										/>
									}
								>
									Export
									<ChevronDownIcon />
								</MenuTrigger>
								<MenuContent finalFocus={backTo}>
									<MenuItem onClick={() => setExporting("text")}>
										<ExportTextIcon />
										Text
									</MenuItem>
									<MenuItem onClick={() => setExporting("video")}>
										<ExportVideoIcon />
										Video
									</MenuItem>
								</MenuContent>
							</Menu>
						)}
						{typeof props.actions === "function"
							? props.actions(anonymize)
							: props.actions}
						{built.timeline && (
							<Menu open={moreOpen} onOpenChange={setMoreOpen}>
								<MenuTrigger
									ref={moreButton}
									render={
										<Button
											variant="outline"
											size="icon-touch"
											className="md:hidden"
										/>
									}
									aria-label="More actions"
								>
									<MoreIcon />
								</MenuTrigger>
								<MenuContent finalFocus={backTo}>
									<MenuItem onClick={() => setExporting("text")}>
										<ExportTextIcon />
										Export text
									</MenuItem>
									<MenuItem onClick={() => setExporting("video")}>
										<ExportVideoIcon />
										Export video
									</MenuItem>
									{props.moreItems}
								</MenuContent>
							</Menu>
						)}
					</div>
				</TopBar>
			)}
			{built.timeline && exporting === "text" && (
				<ExportTextDialog
					timeline={built.timeline}
					anonymize={anonymize}
					onClose={() => setExporting(null)}
					finalFocus={backTo}
				/>
			)}
			{built.timeline && exporting === "video" && (
				<ExportVideoDialog
					timeline={built.timeline}
					units={units}
					anonymize={anonymize}
					showAll={showAll}
					stats={statsOn}
					speed={speed}
					theme={theme}
					onClose={() => setExporting(null)}
					finalFocus={backTo}
				/>
			)}
			{built.timeline ? (
				<Replay
					// A new hand starts from its deal, with its own equity.
					key={index}
					timeline={built.timeline}
					hand={hand}
					units={units}
					onUnits={setUnits}
					anonymize={anonymize}
					onAnonymize={setAnonymize}
					showAll={showAll}
					onShowAll={setShowAll}
					stats={statsOn}
					onStats={setStatsOn}
					speed={speed}
					onSpeed={setSpeed}
					embed={props.embed ?? false}
				/>
			) : (
				<main className="flex flex-col gap-6 p-4 sm:p-6">
					{hand}
					<p
						role="alert"
						className="border-l-4 border-destructive bg-card px-3 py-3 text-[15px] leading-[1.4]"
					>
						<span className="font-bold">This hand can't be replayed.</span>{" "}
						{built.error}
					</p>
				</main>
			)}
		</div>
	);
}

function Replay(props: {
	timeline: Timeline;
	hand: ReactNode;
	units: Units;
	onUnits: (units: Units) => void;
	anonymize: boolean;
	onAnonymize: (anonymize: boolean) => void;
	/** Every known hand face up from the deal; `timeline` is built for it. */
	showAll: boolean;
	/** Turns Show all cards on or off; Stats stays as it was. */
	onShowAll: (showAll: boolean) => void;
	/** The to-act figures on the board, beside the seat to act. */
	stats: boolean;
	onStats: (stats: boolean) => void;
	speed: Speed;
	onSpeed: (speed: Speed) => void;
	/** The embed's sound is off at first and kept nowhere. */
	embed: boolean;
}) {
	const { timeline, units, anonymize, speed, onUnits } = props;
	const { record, frames } = timeline;
	const [sound, setSound] = useSoundChoice(props.embed);
	useSoundGestures(sound);
	const playback = usePlayback(timeline, speed, sound ? player : undefined);
	const { t, step, played, playing, goTo, stepForward, stepBack, toggle } =
		playback;
	const frame = frames[step];
	const last = frames.length - 1;
	const theme = usePageTheme();
	const scrubberId = useId();

	const names = useMemo(
		() => namesOf(timeline, anonymize),
		[timeline, anonymize],
	);
	const rows = useMemo(
		() =>
			logRows(timeline, names, (n) => formatAmount(n, timeline.record, units)),
		[timeline, names, units],
	);
	// The bar waits for the hand-off in a hold the clock played into.
	const scene = useMemo(
		() => sceneAt(timeline, t, played),
		[timeline, t, played],
	);
	// The page's numbers are those of the step standing still. Who is to
	// act is whom the bar is on: the player who acted, until the hand-off
	// (`played` is set only until then), so the canvas's label, the callout's
	// figures in it and the players table agree with the bar (issue #166).
	const settled = useMemo(
		() => sceneAt(timeline, timeline.frames[step].settled, played),
		[timeline, step, played],
	);
	const equity = useEquity(timeline, step);
	// The table of players shows the step's equity from the moment the
	// plates do: a boolean, so the panel isn't drawn again on every frame.
	const equityInSight = equityInSightOf(timeline, scene, equity);
	// And which hands the step is still turning over, as one number, which
	// changes only when one of them is face up.
	const turning = turningMaskOf(timeline, scene);
	// One way to write the plates for the whole hand (the table's
	// `plateForm`): it changes with the units, never with the step or with
	// which cards are shown.
	const plates = useMemo(() => plateForm(timeline, units), [timeline, units]);

	// Keys, unless the focus is somewhere that uses them itself.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented) return;
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			const target = event.target as HTMLElement;
			const typing =
				target.isContentEditable ||
				target.tagName === "TEXTAREA" ||
				target.tagName === "SELECT" ||
				(target.tagName === "INPUT" &&
					(target as HTMLInputElement).type !== "range");
			if (typing) return;
			// The menu's keys are the menu's: an arrow that moves nothing there
			// doesn't step the replay behind it.
			if (target.closest('[role="menu"]')) return;
			if (event.key === "ArrowRight") stepForward();
			else if (event.key === "ArrowLeft") stepBack();
			else if (event.key === " ") {
				// Space on a focused button presses that button.
				if (target.closest("button, a, [role=switch]")) return;
				toggle();
			} else if (event.key === "b" || event.key === "B")
				onUnits(units === "bb" ? "chips" : "bb");
			else return;
			event.preventDefault();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [stepForward, stepBack, toggle, onUnits, units]);

	// The button in the line under the players does what the board's button
	// does. The focus then goes to the board's button, whose state it
	// changed, without taking the page to it: on a phone the board is a
	// screen above the line.
	const showAllButton = useRef<HTMLButtonElement>(null);
	const { onShowAll } = props;
	const showAllFromLine = useCallback(() => {
		onShowAll(true);
		showAllButton.current?.focus({ preventScroll: true });
	}, [onShowAll]);
	// The to-act figures of every step, worked out once for the hand, and
	// passed to the table only while Stats is on, which draws the callout.
	// The table keeps the callout's room beside every seat either way, so
	// turning Stats on or off moves nothing else (issue #161).
	const turnFigures = useMemo(() => turnStats(timeline), [timeline]);
	const turn = props.stats ? turnFigures : undefined;

	const marks = useMemo(() => scrubMarks(timeline), [timeline]);
	const streetSteps = useMemo(
		() =>
			Object.fromEntries(
				STREETS.map((street) => [
					street,
					street === "preflop"
						? 0
						: frames.find((f) => f.kind === "street" && f.street === street)
								?.step,
				]),
			) as Record<Street, number | undefined>,
		[frames],
	);

	const amount = (n: number) => formatAmount(n, record, units);
	// In a hand run twice, a step that belongs to one run says which.
	const run = frame.run ? `run ${frame.run}` : null;
	const description = [
		`Poker table, ${[STREET_NAMES[frame.street].toLowerCase(), run].filter(Boolean).join(", ")}, step ${step + 1} of ${frames.length}.`,
		frame.kind === "action" || frame.kind === "award" || rows[step].hands
			? `${rowWords(rows[step])}.`
			: null,
		settled.potTotal > 0 ? `Pot ${amount(settled.potTotal)}.` : null,
		toActWords(settled, names, turn && turnAt(turn, settled), record, units),
		settled.undecided ? "Winner not recorded." : null,
		settled.note ? `Note: ${settled.note}` : null,
	]
		.filter(Boolean)
		.join(" ");

	return (
		<main className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
			<section
				aria-label="Replay"
				className="flex flex-col lg:min-w-0 lg:flex-1"
			>
				<div className={`flex flex-col ${STAGE_SIZE}`}>
					<BoardControls
						showAll={props.showAll}
						onShowAll={onShowAll}
						showAllRef={showAllButton}
						stats={props.stats}
						onStats={props.onStats}
					/>
					<Stage
						timeline={timeline}
						scene={scene}
						names={names}
						theme={theme}
						units={units}
						equity={platesShowEquity(timeline, step) ? equity : NO_PLATE_EQUITY}
						plates={plates}
						turn={turn}
						step={step}
						description={description}
						size="min-h-0 flex-1"
					/>
				</div>

				<div className="flex flex-col gap-3 px-4 pb-4 sm:px-6">
					<div>
						<div className="flex items-center justify-between gap-4">
							<output
								htmlFor={scrubberId}
								className={`${label} tabular-nums`}
								data-step={step}
							>
								{STREET_NAMES[frame.street]}
								{run && ` · ${run}`} · Step {step + 1} of {frames.length}
							</output>
							<p className={`${label} hidden items-center gap-1.5 lg:flex`}>
								<Key>←</Key>
								<Key>→</Key> step
								<Key className="ml-2">Space</Key> play
								<Key className="ml-2">B</Key> big blinds
							</p>
						</div>
						<Scrubber
							id={scrubberId}
							marks={marks}
							step={step}
							last={last}
							valueText={`Step ${step + 1} of ${frames.length}: ${rowWords(rows[step])}`}
							onStep={goTo}
						/>
					</div>

					<div className="flex flex-wrap items-center gap-x-4 gap-y-3">
						<div className="flex w-full items-center gap-2 sm:w-auto">
							<Button
								variant="outline"
								size="icon-touch"
								aria-label="Step back"
								disabled={step === 0}
								onClick={stepBack}
							>
								<StepBackIcon />
							</Button>
							<Button
								size="touch"
								className="flex-1 sm:w-[104px] sm:flex-none"
								onClick={toggle}
							>
								{playing ? <PauseIcon /> : <PlayIcon />}
								{playing ? "Pause" : "Play"}
							</Button>
							<Button
								variant="outline"
								size="icon-touch"
								aria-label="Step forward"
								disabled={step === last}
								onClick={stepForward}
							>
								<StepForwardIcon />
							</Button>
							<select
								aria-label="Speed"
								className={`${field} h-11 w-[76px] shrink-0 px-2 text-sm font-semibold tabular-nums`}
								value={speed}
								onChange={(event) =>
									props.onSpeed(Number(event.target.value) as Speed)
								}
							>
								{SPEEDS.map((s) => (
									<option key={s} value={s}>
										{s}×
									</option>
								))}
							</select>
						</div>

						<fieldset className="grid w-full min-w-0 grid-cols-4 border border-input bg-card sm:w-72">
							<legend className="sr-only">Jump to a street</legend>
							{STREETS.map((street) => {
								const target = streetSteps[street];
								const current = frame.street === street;
								return (
									<button
										key={street}
										type="button"
										aria-current={current ? "step" : undefined}
										disabled={target === undefined}
										className={`relative h-11 border-l border-border text-sm font-semibold outline-none first:border-l-0 hover:bg-muted focus-visible:z-10 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 ${
											current
												? "bg-muted text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:bg-primary"
												: "text-muted-foreground"
										}`}
										onClick={() => target !== undefined && goTo(target)}
									>
										{STREET_NAMES[street]}
									</button>
								);
							})}
						</fieldset>

						<div className="flex flex-wrap items-center gap-x-4 lg:ml-auto">
							<Toggle
								label="BB"
								checked={units === "bb"}
								onChange={(on) => onUnits(on ? "bb" : "chips")}
							/>
							<Toggle
								label="Hide names"
								checked={anonymize}
								onChange={props.onAnonymize}
							/>
							<Toggle label="Sound" checked={sound} onChange={setSound} />
						</div>
					</div>
				</div>
			</section>

			<aside className="flex flex-col gap-6 border-border px-4 pt-2 pb-8 sm:px-6 lg:w-[360px] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:p-4 xl:w-[400px]">
				{props.hand}
				<Panel
					timeline={timeline}
					step={step}
					settled={settled}
					names={names}
					units={units}
					equity={equity}
					equityInSight={equityInSight}
					turning={turning}
					showAll={props.showAll}
					onShowAll={showAllFromLine}
				/>
				<Log rows={rows} step={step} onGoTo={goTo} />
			</aside>
		</main>
	);
}

/** For the plates on a step where they carry no equity. */
const NO_PLATE_EQUITY: StepEquity = { status: "none" };

function Key({
	children,
	className = "",
}: {
	children: string;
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

function Toggle(props: {
	label: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
}) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: the switch is the control.
		<label className="flex h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
			<Switch checked={props.checked} onCheckedChange={props.onChange} />
			{props.label}
		</label>
	);
}

/** The name of the board's group of controls, for assistive tech. */
const BOARD_CONTROLS = "Cards and stats";

/**
 * The board's own controls, in a strip on top of the canvas: Show all cards
 * and Stats, two toggles that never change each other. A strip and not over the canvas, because the
 * table keeps no corner free: at 360px with nine seats the top-left seat's
 * cards start 97px in.
 */
function BoardControls(props: {
	showAll: boolean;
	onShowAll: (on: boolean) => void;
	showAllRef: Ref<HTMLButtonElement>;
	stats: boolean;
	onStats: (on: boolean) => void;
}) {
	return (
		<fieldset className="flex min-w-0 shrink-0 items-center gap-2 px-4 pt-2 sm:px-6">
			<legend className="sr-only">{BOARD_CONTROLS}</legend>
			<BoardToggle
				ref={props.showAllRef}
				label={SHOW_ALL_CARDS}
				pressed={props.showAll}
				onPress={props.onShowAll}
			/>
			<BoardToggle
				label="Stats"
				pressed={props.stats}
				onPress={props.onStats}
			/>
		</fieldset>
	);
}

/**
 * A toggle button on the board: the outline button with a lamp before its
 * word, hollow when off; pressed, the lamp is filled with the accent and the
 * button has the raised fill and an accent bar along its bottom, as the
 * current street tab has.
 */
function BoardToggle(props: {
	label: string;
	pressed: boolean;
	onPress: (on: boolean) => void;
	ref?: Ref<HTMLButtonElement>;
}) {
	return (
		<button
			ref={props.ref}
			type="button"
			aria-pressed={props.pressed}
			className={`relative flex h-11 shrink-0 cursor-pointer items-center gap-2 border border-input px-4 text-sm font-semibold outline-none select-none hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px ${
				props.pressed
					? "bg-muted after:absolute after:inset-x-0 after:-bottom-px after:h-[3px] after:bg-primary"
					: "bg-card"
			}`}
			onClick={() => props.onPress(!props.pressed)}
		>
			<span
				aria-hidden
				className={`size-2.5 shrink-0 ${props.pressed ? "bg-primary" : "border-2 border-input"}`}
			/>
			{props.label}
		</button>
	);
}

/**
 * Who is to act on the settled step, in words for the canvas's label, and
 * with Stats on, the figures the callout draws beside that seat.
 */
function toActWords(
	settled: Scene,
	names: Names,
	figures: TurnFigures | null | undefined,
	record: HandRecord,
	units: Units,
): string | null {
	const seat = settled.seats.find((s) => s.toAct);
	if (!seat) return null;
	const who = `To act: ${names.short[seat.seat]}, ${seat.position}.`;
	if (!figures) return who;
	const cells = turnCells(figures, record, units).flat();
	if (!cells.length) return who;
	const words = cells.map((c) => `${CELL_WORDS[c.id]} ${c.value}`).join(", ");
	return `${who} ${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
}

/** The callout's figures, as the canvas's label says them. */
const CELL_WORDS: Record<TurnCell["id"], string> = {
	effective: "effective",
	spr: "SPR",
	"to-call": "to call",
	"pot-odds": "pot odds",
	"bet-size": "bet size",
};

/**
 * The height of the stage in the replay view, at each width: the canvas and
 * the strip of the board's controls on top of it (3.25rem). Below 1024px the
 * strip is added to the canvas's height, within the cap that keeps the
 * scrubber and the transport on the first screen.
 */
const STAGE_SIZE =
	"h-[min(calc(133vw+3.25rem),calc(100dvh-11rem))] min-h-80 sm:h-[min(calc(72vw+3.25rem),calc(100dvh-11rem))] lg:h-auto lg:min-h-0 lg:flex-1";

/** The canvas the table is drawn on, at the size of the box it is given. */
export function Stage(props: {
	/** The hand's timeline; `scene` is one of its scenes. */
	timeline: Timeline;
	scene: Scene;
	names: Names;
	theme: ThemeName;
	units: Units;
	equity: StepEquity;
	/**
	 * How the hand's plates are written: the table's `plateForm` for the
	 * hand and the units, the same on every step.
	 */
	plates: PlateForm;
	/** The to-act callout's figures (`turnStats`), while it is drawn. */
	turn?: TurnStats;
	step: number;
	description: string;
	/** The box's size, where it isn't the replay view's. */
	size?: string;
}) {
	const { timeline, scene, names, theme, units, equity } = props;
	const { plates, turn } = props;
	const box = useRef<HTMLDivElement>(null);
	const canvas = useRef<HTMLCanvasElement>(null);
	const [size, setSize] = useState({ width: 0, height: 0 });
	const [fonts, setFonts] = useState<"loading" | "ready" | string>("loading");

	// The font has to be there before the first draw, with the glyphs of
	// every name the table can show.
	const text = Object.values(names.short).join(" ");
	useEffect(() => {
		let current = true;
		loadTableFonts(`${text} Hero Villain Player`).then(
			() => current && setFonts("ready"),
			(error: unknown) => current && setFonts(String(error)),
		);
		return () => {
			current = false;
		};
	}, [text]);

	useEffect(() => {
		const element = box.current;
		if (!element) return;
		const observer = new ResizeObserver(() =>
			setSize({ width: element.clientWidth, height: element.clientHeight }),
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	const bySeat = equity.status === "ready" ? equity.bySeat : undefined;
	useEffect(() => {
		const element = canvas.current;
		const ctx = element?.getContext("2d");
		const { width, height } = size;
		if (!element || !ctx || fonts !== "ready" || width < 1 || height < 1)
			return;
		const ratio = window.devicePixelRatio || 1;
		const [pixelW, pixelH] = [
			Math.round(width * ratio),
			Math.round(height * ratio),
		];
		if (element.width !== pixelW) element.width = pixelW;
		if (element.height !== pixelH) element.height = pixelH;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		const options = {
			width,
			height,
			theme,
			units,
			plates,
			// The step's equity waits for the cards it rests on to be face up:
			// it is the step's from its start, while a showdown still turns them.
			overlay: { equity: equityInSight(timeline, scene, bySeat) },
			turn,
		};
		render(
			ctx,
			// The names are put in here, so the table and the page hide them alike.
			{
				...scene,
				seats: scene.seats.map((s) => ({ ...s, name: names.short[s.seat] })),
			},
			options,
		);
		// The form the plates write equity in, for tests: one for the hand. It
		// is read off what the renderer was given, so a picture drawn without
		// it says so.
		element.dataset.equityForm = options.plates.equity;
		// The seat the to-act callout is drawn beside, for tests; none
		// without it.
		const beside = turn && turnAt(turn, scene)?.seat;
		if (beside === undefined) delete element.dataset.turnSeat;
		else element.dataset.turnSeat = String(beside);
		element.dataset.ready = "true";
	}, [timeline, scene, names, size, theme, units, bySeat, plates, turn, fonts]);

	return (
		<div ref={box} className={`relative ${props.size ?? STAGE_SIZE}`}>
			<canvas
				ref={canvas}
				role="img"
				aria-label={props.description}
				data-step={props.step}
				data-settled={scene.progress >= 1}
				// The seats whose two cards are face up in the picture, for tests:
				// a canvas says nothing else about which way up a card is.
				data-face-up={scene.seats
					.filter(
						(s) =>
							s.cards.length === 2 &&
							s.cards.every((c) => c.card && c.face === 1),
					)
					.map((s) => s.seat)
					.join(" ")}
				className="absolute inset-0 block size-full"
			/>
			{fonts !== "ready" && (
				<p
					role={fonts === "loading" ? "status" : "alert"}
					className="absolute inset-0 flex items-center justify-center px-4 text-center text-[15px] text-muted-foreground"
				>
					{fonts === "loading"
						? "Loading the table…"
						: `The table can't be drawn. ${fonts}`}
				</p>
			)}
		</div>
	);
}

/** The numbers of the step on screen: the players. */
const Panel = memo(function Panel(props: {
	timeline: Timeline;
	step: number;
	settled: Scene;
	names: Names;
	units: Units;
	equity: StepEquity;
	/**
	 * Whether the scene on screen has every hand `equity` counts face up
	 * (`equityInSightOf`), so the figures come with the plates' and not
	 * while a showdown is still turning the cards over.
	 */
	equityInSight: boolean;
	/**
	 * The hands the step on screen turns face up that aren't face up yet
	 * (`turningMaskOf`): their cells are empty while the column waits.
	 */
	turning: number;
	/** Every known hand is face up from the deal. */
	showAll: boolean;
	/** Turns every known hand face up, from the line under the players. */
	onShowAll: () => void;
}) {
	const { timeline, settled, names, units, equity } = props;
	const { record, states, frames } = timeline;
	const amount = (n: number | null | undefined) =>
		n == null ? "–" : formatAmount(n, record, units);
	// Replayed once in the timeline; the stats are asked per step.
	const figures = stats(states, frames[props.step].state, record);
	// In the order the seats act after the flop: first after the button.
	const order = [...settled.seats].sort(
		(a, b) =>
			+(a.seat <= record.buttonSeat) - +(b.seat <= record.buttonSeat) ||
			a.seat - b.seat,
	);
	const spot = equity.status === "none" ? null : equity.spot;
	const equityOf = (seat: number, folded: boolean) =>
		equityCell(
			timeline,
			props.step,
			seat,
			folded,
			equity,
			props.showAll,
			props.equityInSight,
			props.turning,
		);
	// The video says the same at the same steps (`video/frames.ts`).
	const partial = spot !== null && leavesOutHands(timeline, props.step);
	const ofRun = equityRun(timeline, props.step);
	// Cards hidden until they were shown: why the column has no figures yet.
	const waiting = !props.showAll && awaitsHands(timeline, props.step);
	// The amounts won are an estimate of the site's split of the rake.
	const estimate = estimateLine(timeline, props.step);

	return (
		<section aria-label="Players">
			<table className="w-full border-collapse text-[15px] leading-[1.4]">
				<thead>
					<tr className={label}>
						<th scope="col" className="py-1 pr-2 pl-3 text-left font-semibold">
							Pos
						</th>
						<th
							scope="col"
							className="w-full py-1 pr-2 text-left font-semibold"
						>
							Player
						</th>
						<th scope="col" className="py-1 pr-2 text-right font-semibold">
							Stack
						</th>
						<th scope="col" className="py-1 pr-2 text-right font-semibold">
							Equity
						</th>
						{record.tournament && (
							<th scope="col" className="py-1 pr-3 text-right font-semibold">
								<abbr title="M-ratio: the starting stack over the cost of an orbit">
									M
								</abbr>
							</th>
						)}
					</tr>
				</thead>
				<tbody>
					{order.map((seat) => {
						const value = equityOf(seat.seat, seat.folded);
						const m = figures.stacks.find((s) => s.seat === seat.seat)?.m;
						return (
							<tr
								key={seat.seat}
								data-seat={seat.seat}
								className={`border-t border-border ${seat.folded ? "text-muted-foreground" : ""}`}
							>
								<td
									className={`${label} relative py-1 pr-2 pl-3 whitespace-nowrap`}
								>
									{seat.toAct && (
										<span className="absolute inset-y-0 left-0 w-[3px] bg-primary" />
									)}
									{seat.position}
								</td>
								<td className="max-w-0 py-1 pr-2">
									<span className="flex items-center gap-2">
										<span data-col="name" className="truncate">
											{names.short[seat.seat]}
										</span>
										{seat.toAct && <span className="sr-only">to act</span>}
										{seat.folded ? (
											<span className={label}>Fold</span>
										) : seat.tag?.tone === "win" ? (
											<span className="shrink-0 bg-primary px-1.5 text-xs font-bold uppercase tracking-[0.06em] whitespace-nowrap text-primary-foreground">
												{/* Run twice: the runs the player won, as on the table. */}
												{seat.tag.runs
													? `Wins run ${seat.tag.runs.join("+")}`
													: "Wins"}
											</span>
										) : seat.allIn ? (
											<span className="shrink-0 bg-destructive px-1.5 text-xs font-bold uppercase tracking-[0.06em] whitespace-nowrap text-destructive-foreground">
												All-in
											</span>
										) : null}
									</span>
								</td>
								<td
									data-col="stack"
									className="py-1 pr-2 text-right font-bold whitespace-nowrap tabular-nums"
								>
									{amount(seat.stack)}
								</td>
								<td
									data-col="equity"
									className={`py-1 pr-2 text-right whitespace-nowrap tabular-nums ${value === "unknown" ? "text-muted-foreground" : "font-bold"}`}
								>
									{value}
								</td>
								{record.tournament && (
									<td
										data-col="m"
										className="py-1 pr-3 text-right whitespace-nowrap tabular-nums"
									>
										{formatRatio(m ?? null)}
									</td>
								)}
							</tr>
						);
					})}
				</tbody>
			</table>
			{(partial || ofRun || waiting) && (
				<p
					data-equity-line
					className="mt-2 border-t border-border pt-2 text-[15px] leading-[1.4] text-muted-foreground"
				>
					{[
						ofRun && equityRunText(ofRun),
						partial && KNOWN_HANDS_ONLY,
						waiting && NEEDS_TWO_HANDS,
					]
						.filter(Boolean)
						.join(" ")}
					{waiting && (
						<>
							{" "}
							{/* The padding makes the words a 44px target; the margin
								    gives the room back, so the line keeps its height. The
								    focus outline is drawn around the words, not the target. */}
							<button
								type="button"
								data-show-all
								className="group/way -my-3 inline-block cursor-pointer py-3 font-semibold text-foreground outline-none hover:text-primary"
								onClick={props.onShowAll}
							>
								<span className="underline underline-offset-2 group-focus-visible/way:outline-solid group-focus-visible/way:outline-2 group-focus-visible/way:outline-offset-2 group-focus-visible/way:outline-ring">
									{SHOW_ALL_CARDS}
								</span>
							</button>{" "}
							{TURNS_UP_KNOWN_HANDS}
						</>
					)}
				</p>
			)}
			{estimate && (
				<p
					data-estimate-line
					className="mt-2 border-t border-border pt-2 text-[15px] leading-[1.4] text-muted-foreground"
				>
					{estimate}
				</p>
			)}
		</section>
	);
});

/** The note on an action, under the action's words in a log row. */
export function Note({ text }: { text: string }) {
	return (
		<span data-note className="mt-0.5 block text-muted-foreground">
			<span className={`${label} mr-1.5`}>Note</span>
			{text}
		</span>
	);
}

/**
 * Every step of the hand, as words. A row goes to its step. The rows after
 * the current step are muted and show no cards: a later street's board and
 * the hole cards a later row names stay hidden until the replay reaches it.
 */
const Log = memo(function Log(props: {
	rows: LogRow[];
	step: number;
	onGoTo: (step: number) => void;
}) {
	const { rows, step } = props;
	const list = useRef<HTMLOListElement>(null);
	// Keep the current row in view, inside the box only: the page stays put.
	// biome-ignore lint/correctness/useExhaustiveDependencies: scrolls when the step changes.
	useEffect(() => {
		const box = list.current;
		const current = box?.querySelector<HTMLElement>('[aria-current="step"]');
		if (!box || !current) return;
		// The list is the row's offset parent (it is positioned).
		const top = current.offsetTop;
		const height = current.offsetHeight;
		const bottom = top + height;
		// Show the row whole, with up to one row's room around it where the box
		// has room to spare; a row taller than the box shows its start.
		const room = Math.max(0, Math.min(height, (box.clientHeight - height) / 2));
		if (height > box.clientHeight || top - room < box.scrollTop)
			box.scrollTop = Math.max(0, top - room);
		else if (bottom + room > box.scrollTop + box.clientHeight)
			box.scrollTop = bottom + room - box.clientHeight;
	}, [step]);

	return (
		<section
			aria-label="Action log"
			className="flex flex-col lg:min-h-36 lg:flex-1"
		>
			<ol
				ref={list}
				className="relative h-72 overflow-y-auto border border-border bg-card lg:h-auto lg:min-h-0 lg:flex-1"
			>
				{rows.map((row) => {
					const current = row.step === step;
					const later = row.step > step;
					const heading = row.kind === "deal" || row.kind === "street";
					return (
						<li
							key={row.step}
							className={
								heading ? "border-t border-border first:border-t-0" : undefined
							}
						>
							<button
								type="button"
								aria-current={current ? "step" : undefined}
								data-later={later || undefined}
								className={`relative flex min-h-9 w-full items-center gap-2 px-3 py-1.5 text-left outline-none hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
									heading ? label : "text-[15px] leading-[1.4]"
								} ${current ? "bg-muted before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-primary" : ""} ${later ? "text-muted-foreground" : ""}`}
								onClick={() => props.onGoTo(row.step)}
							>
								{row.hands ? (
									// Who shows what and who mucks, after the row's words,
									// each kept together where the row wraps.
									<span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
										<span className="min-w-0 break-words">
											{row.text}
											{row.note && <Note text={row.note} />}
										</span>
										{row.hands.map((hand) => (
											<span
												key={hand.text}
												data-hand
												className="flex min-w-0 items-center gap-1.5"
											>
												<span className="min-w-0 break-words">{hand.text}</span>
												{!later &&
													hand.cards.map((card) => (
														<CardFace key={card} card={card} />
													))}
											</span>
										))}
									</span>
								) : (
									<span className={heading ? "" : "min-w-0 break-words"}>
										{row.text}
										{row.note && <Note text={row.note} />}
									</span>
								)}
								{!later && row.cards.length > 0 && (
									<span className="flex gap-1">
										{row.cards.map((card) => (
											<CardFace key={card} card={card} />
										))}
									</span>
								)}
							</button>
						</li>
					);
				})}
			</ol>
		</section>
	);
});
