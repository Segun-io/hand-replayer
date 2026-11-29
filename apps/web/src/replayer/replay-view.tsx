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
	type Units,
} from "@hand-replayer/table";
import { Button } from "@hand-replayer/ui/components/button";
import { Switch } from "@hand-replayer/ui/components/switch";
import {
	type CSSProperties,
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
import { ExportTextButton } from "./export-text";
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
import { player } from "./sound/player";
import {
	CardFace,
	field,
	label,
	PauseIcon,
	PlayIcon,
	StepBackIcon,
	StepForwardIcon,
	TopBar,
} from "./ui";
import { SPEEDS, type Speed, usePlayback } from "./use-playback";
import { ExportVideoButton } from "./video/export-dialog";

const STREETS: Street[] = ["preflop", "flop", "turn", "river"];

/**
 * The replay of one of the pasted hands: the table, the controls under it,
 * and the panel of numbers for the step on screen.
 */
export function ReplayView(props: {
	hands: HandRecord[];
	index: number;
	onPick: (index: number) => void;
	/** How many problems the pasted text had besides the hands it gave. */
	problems: number;
	onReview: () => void;
	/** The buttons on the right of the top bar. */
	actions: ReactNode;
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
	const [speed, setSpeed] = useState<Speed>(1);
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
					<div className="hidden min-w-0 flex-1 items-baseline gap-3 text-[15px] leading-[1.4] lg:flex">
						<h1 className="shrink-0 font-bold">{title}</h1>
						<p className="truncate text-muted-foreground">{detail}</p>
					</div>
					<div className="flex shrink-0 items-center gap-2">
						{props.actions}
					</div>
				</TopBar>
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
					speed={speed}
					onSpeed={setSpeed}
					exportable={!props.embed}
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
	onShowAll: (showAll: boolean) => void;
	speed: Speed;
	onSpeed: (speed: Speed) => void;
	/** Offers the hand-history and video exports; the embed doesn't. */
	exportable: boolean;
	/** The embed's sound is off at first and kept nowhere. */
	embed: boolean;
}) {
	const { timeline, units, anonymize, speed, onUnits } = props;
	const { record, frames } = timeline;
	const [sound, setSound] = useSoundChoice(props.embed);
	useSoundGestures(sound);
	const playback = usePlayback(timeline, speed, sound ? player : undefined);
	const { t, step, playing, goTo, stepForward, stepBack, toggle } = playback;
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
	const scene = useMemo(() => sceneAt(timeline, t), [timeline, t]);
	// The page's numbers are those of the step standing still.
	const settled = useMemo(
		() => sceneAt(timeline, timeline.frames[step].settled),
		[timeline, step],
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

	// The button in the line under the players does what the switch does. The
	// focus then goes to the switch, whose state it changed, without taking
	// the page to it: on a phone the switch is a screen above the line.
	const showAllSwitch = useRef<HTMLElement>(null);
	const { onShowAll } = props;
	const showAllFromLine = useCallback(() => {
		onShowAll(true);
		showAllSwitch.current?.focus({ preventScroll: true });
	}, [onShowAll]);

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
				<Stage
					timeline={timeline}
					scene={scene}
					names={names}
					theme={theme}
					units={units}
					equity={platesShowEquity(timeline, step) ? equity : NO_PLATE_EQUITY}
					plates={plates}
					step={step}
					description={description}
				/>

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
						<input
							id={scrubberId}
							type="range"
							aria-label="Step"
							className="scrubber"
							style={{ "--fill": `${(step / last) * 100}%` } as CSSProperties}
							min={0}
							max={last}
							step={1}
							value={step}
							aria-valuetext={`Step ${step + 1} of ${frames.length}: ${rowWords(rows[step])}`}
							onChange={(event) => goTo(Number(event.target.value))}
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
							<Toggle
								label={SHOW_ALL_CARDS}
								checked={props.showAll}
								onChange={props.onShowAll}
								switchRef={showAllSwitch}
							/>
							<Toggle label="Sound" checked={sound} onChange={setSound} />
							{props.exportable && (
								<>
									<ExportTextButton timeline={timeline} anonymize={anonymize} />
									<ExportVideoButton
										timeline={timeline}
										units={units}
										anonymize={anonymize}
										showAll={props.showAll}
										speed={speed}
										theme={theme}
									/>
								</>
							)}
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
	switchRef?: Ref<HTMLElement>;
}) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: the switch is the control.
		<label className="flex h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
			<Switch
				ref={props.switchRef}
				checked={props.checked}
				onCheckedChange={props.onChange}
			/>
			{props.label}
		</label>
	);
}

/** The height of the stage in the replay view, at each width. */
const STAGE_SIZE =
	"h-[min(133vw,calc(100dvh-11rem))] min-h-80 sm:h-[min(72vw,calc(100dvh-11rem))] lg:h-auto lg:min-h-0 lg:flex-1";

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
	step: number;
	description: string;
	/** The box's size, where it isn't the replay view's. */
	size?: string;
}) {
	const { timeline, scene, names, theme, units, equity } = props;
	const { plates } = props;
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
		element.dataset.ready = "true";
	}, [timeline, scene, names, size, theme, units, bySeat, plates, fonts]);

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

/** The numbers of the step on screen: the stats and the players. */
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
	const toAct = settled.seats.find((s) => s.toAct);
	const cells = [
		// The scene's pot, so it empties with the table when the pot is awarded.
		{ id: "pot", label: "Pot", value: amount(settled.potTotal) },
		{
			id: "effective",
			label: "Effective",
			value: amount(figures.effectiveStack),
		},
		{ id: "spr", label: "SPR", value: formatRatio(figures.spr) },
		{ id: "to-call", label: "To call", value: amount(figures.facing?.toCall) },
		{
			id: "pot-odds",
			label: "Pot odds",
			value: formatRatio(figures.facing?.potOdds ?? null, "percent"),
		},
		{
			id: "bet-size",
			label: "Bet size",
			value: formatRatio(figures.facing?.betPct ?? null, "percent"),
		},
	];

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
		<>
			<section aria-label="Stats">
				<dl className="grid grid-cols-2 gap-px border border-border bg-border sm:grid-cols-3 lg:grid-cols-2">
					<div className="col-span-full flex items-baseline gap-2 bg-card px-3 py-2">
						<dt className={label}>To act</dt>
						<dd
							data-stat="to-act"
							className="flex min-w-0 items-baseline gap-2 text-[15px] font-bold"
						>
							{toAct ? (
								<>
									<span className={label}>{toAct.position}</span>
									<span className="truncate">{names.short[toAct.seat]}</span>
								</>
							) : (
								"–"
							)}
						</dd>
					</div>
					{cells.map((cell) => (
						<div
							key={cell.id}
							className="flex flex-col gap-1 bg-card px-3 py-2"
						>
							<dt className={label}>{cell.label}</dt>
							<dd
								data-stat={cell.id}
								className="text-[22px] leading-[1.1] font-bold tabular-nums"
							>
								{cell.value}
							</dd>
						</div>
					))}
				</dl>
			</section>

			<section aria-label="Players">
				<table className="w-full border-collapse text-[15px] leading-[1.4]">
					<thead>
						<tr className={label}>
							<th
								scope="col"
								className="py-1 pr-2 pl-3 text-left font-semibold"
							>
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
		</>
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

/** The steps so far, as words. A row goes to its step. */
const Log = memo(function Log(props: {
	rows: LogRow[];
	step: number;
	onGoTo: (step: number) => void;
}) {
	const { rows, step } = props;
	const list = useRef<HTMLOListElement>(null);
	// Follow the current step, inside the box only: the page stays put.
	// biome-ignore lint/correctness/useExhaustiveDependencies: scrolls when the step changes.
	useEffect(() => {
		const element = list.current;
		if (element) element.scrollTop = element.scrollHeight;
	}, [step]);

	return (
		<section
			aria-label="Action log"
			className="flex flex-col lg:min-h-36 lg:flex-1"
		>
			<ol
				ref={list}
				className="h-72 overflow-y-auto border border-border bg-card lg:h-auto lg:min-h-0 lg:flex-1"
			>
				{rows.slice(0, step + 1).map((row) => {
					const current = row.step === step;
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
								className={`relative flex min-h-9 w-full items-center gap-2 px-3 py-1.5 text-left outline-none hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
									heading ? label : "text-[15px] leading-[1.4]"
								} ${current ? "bg-muted before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-primary" : ""}`}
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
												{hand.cards.map((card) => (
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
								{row.cards.length > 0 && (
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
