import {
	equity as exactEquity,
	formatAmount,
	stats,
} from "@hand-replayer/engine";
import {
	advance,
	boardAt,
	buildTimeline,
	loadTableFonts,
	type Overlay,
	plateForm,
	render,
	type Scene,
	sceneAt,
	stepAt,
	type ThemeName,
	type Timeline,
	turnAt,
	turnStats,
	type Units,
} from "@hand-replayer/table";
import { fixtures } from "@hand-replayer/table/fixtures";
import { Button } from "@hand-replayer/ui/components/button";
import { useEffect, useId, useMemo, useRef, useState } from "react";

/**
 * A page for looking at the table renderer on its own: pick a fixture hand,
 * a shape and a theme, and scrub through its timeline. Development only.
 * The screenshot tests open it with search parameters and read the canvas.
 */

type Shape = "wide" | "tall" | "square" | "live";
type Cards = "shown" | "known";

export interface TableLabSearch {
	fixture?: string;
	/** Step to open on, settled. */
	step?: number;
	/** Time to open on in ms, instead of a step; may fall inside a tween. */
	t?: number;
	shape?: Shape;
	theme?: ThemeName;
	units?: Units;
	cards?: Cards;
	anon?: boolean;
	overlay?: boolean;
	/** Draws the to-act stats beside the seat whose turn it is. */
	turn?: boolean;
	/** A note to draw in place of the record's, as a caller's own note would be. */
	note?: string;
	/** Width of the drawing in px, for the fixed shapes. */
	w?: number;
}

/** The video shapes, at the size the exporter will draw them. */
const SHAPES: Record<
	Exclude<Shape, "live">,
	{ label: string; width: number; height: number }
> = {
	wide: { label: "16:9 video", width: 1920, height: 1080 },
	tall: { label: "9:16 video", width: 1080, height: 1920 },
	square: { label: "1:1 video", width: 1080, height: 1080 },
};

const field =
	"h-11 w-full border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";

/** The kit's button, at touch size and with a focus outline that shows on any surface. */
const button =
	"h-11 text-sm focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";

function Select<T extends string>(props: {
	label: string;
	value: T;
	options: readonly (readonly [value: T, text: string])[];
	onChange: (value: T) => void;
}) {
	return (
		<label className="flex min-w-36 flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground">
			{props.label}
			<select
				className={field}
				value={props.value}
				onChange={(event) => props.onChange(event.target.value as T)}
			>
				{props.options.map(([value, text]) => (
					<option key={value} value={value}>
						{text}
					</option>
				))}
			</select>
		</label>
	);
}

function Toggle(props: {
	label: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
}) {
	return (
		<label className="flex h-11 items-center gap-2 text-sm">
			<input
				type="checkbox"
				className="size-5 accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
				checked={props.checked}
				onChange={(event) => props.onChange(event.target.checked)}
			/>
			{props.label}
		</label>
	);
}

/**
 * What a caller would put in the renderer's overlay slots: the engine's
 * stats for the step and the exact equity of the hands that are face up.
 */
function overlayFor(
	timeline: Timeline,
	step: number,
	scene: Scene,
	units: Units,
): Overlay {
	const { record, states, frames } = timeline;
	const figures = stats(states, frames[step].state, record);
	const amount = (n: number | null | undefined) =>
		n == null ? "–" : formatAmount(n, record, units);
	const live = scene.seats.filter((s) => !s.folded);
	// Only hands that are face up: equity must not give away a hidden hand.
	const known = live.filter(
		(s) => s.cards.length === 2 && s.cards.every((c) => c.card && c.face === 1),
	);
	// The board of the run the step belongs to, in a hand run twice.
	const { board, dead } = boardAt(timeline, step);
	const equity: Record<number, number> = {};
	// Exact equity is quick from the flop on; before it the dev page skips it.
	if (known.length >= 2 && known.length === live.length && board.length >= 3) {
		const result = exactEquity({
			hands: known.map((s) => s.cards.map((c) => c.card as string)),
			board,
			dead,
		});
		for (const [i, seat] of known.entries())
			equity[seat.seat] = result.hands[i].equity;
	}
	return {
		stats: [
			{ label: "SPR", value: figures.spr?.toFixed(1) ?? "–" },
			{ label: "Effective", value: amount(figures.effectiveStack) },
			{ label: "To call", value: amount(figures.facing?.toCall) },
			{
				label: "Pot odds",
				value: figures.facing ? `${Math.round(figures.facing.potOdds)}%` : "–",
			},
		],
		equity,
	};
}

export default function TableLab({ initial }: { initial: TableLabSearch }) {
	const [fixtureId, setFixtureId] = useState(
		fixtures.find((f) => f.id === initial.fixture)?.id ?? fixtures[0].id,
	);
	const [shape, setShape] = useState<Shape>(initial.shape ?? "wide");
	const [theme, setTheme] = useState<ThemeName>(initial.theme ?? "dark");
	const [units, setUnits] = useState<Units>(initial.units ?? "chips");
	const [cards, setCards] = useState<Cards>(initial.cards ?? "shown");
	const [anonymize, setAnonymize] = useState(initial.anon ?? false);
	const [overlay, setOverlay] = useState(initial.overlay ?? false);
	const [turn, setTurn] = useState(initial.turn ?? false);
	const [playing, setPlaying] = useState(false);
	// Where Play last set the clock going from, kept through a pause and
	// dropped by a seek or the end of the hand, as the page's clock does
	// (`Clock.played` in `apps/web/src/replayer/use-playback.ts`).
	const [playedFrom, setPlayedFrom] = useState<number>();
	const [fontsReady, setFontsReady] = useState(false);
	const [fontError, setFontError] = useState<string | null>(null);
	const [liveSize, setLiveSize] = useState({ width: 0, height: 0 });
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const stageRef = useRef<HTMLDivElement>(null);
	const scrubberId = useId();

	const fixture = fixtures.find((f) => f.id === fixtureId) ?? fixtures[0];
	const timeline = useMemo(
		() => buildTimeline(fixture.record, { showCards: cards }),
		[fixture, cards],
	);
	const settledAt = (step: number) =>
		timeline.frames[Math.min(Math.max(step, 0), timeline.frames.length - 1)]
			.settled;
	const [time, setTime] = useState(
		() => initial.t ?? settledAt(initial.step ?? 0),
	);
	const t = Math.min(time, timeline.duration);
	const step = stepAt(timeline, t);
	const frame = timeline.frames[step];
	// In a hold Play carried the clock into from before the step settled,
	// the to-act bar waits for the hand-off, as on the page; a pause leaves
	// it where it is. The speed here is always 1×.
	const intoHold = playedFrom !== undefined && playedFrom < frame.settled;
	const scene = useMemo(
		() =>
			sceneAt(
				timeline,
				t,
				intoHold
					? {
							speed: 1,
							reduced: window.matchMedia("(prefers-reduced-motion: reduce)")
								.matches,
						}
					: undefined,
			),
		[timeline, t, intoHold],
	);
	const overlayData = useMemo(() => {
		const data = overlay ? overlayFor(timeline, step, scene, units) : undefined;
		return initial.note === undefined ? data : { ...data, note: initial.note };
	}, [overlay, timeline, step, scene, units, initial.note]);

	// One way to write the plates for the whole hand, as the page and a
	// video pass it.
	const plates = useMemo(() => plateForm(timeline, units), [timeline, units]);
	// The to-act figures of every step, worked out once for the hand.
	const turnFigures = useMemo(
		() => (turn ? turnStats(timeline) : undefined),
		[timeline, turn],
	);

	// The font has to be there before the first draw.
	useEffect(() => {
		const text = fixtures
			.flatMap((f) => [
				...f.record.seats.map((s) => s.name),
				...Object.values(f.record.notes ?? {}),
			])
			.concat(initial.note ?? "")
			.join(" ");
		let current = true;
		loadTableFonts(text).then(
			() => current && setFontsReady(true),
			(error: unknown) => current && setFontError(String(error)),
		);
		return () => {
			current = false;
		};
	}, [initial.note]);

	// The live shape is whatever box the stage is given; drag its corner.
	useEffect(() => {
		const stage = stageRef.current;
		if (shape !== "live" || !stage) return;
		const observer = new ResizeObserver(() =>
			setLiveSize({ width: stage.clientWidth, height: stage.clientHeight }),
		);
		observer.observe(stage);
		return () => observer.disconnect();
	}, [shape]);

	const fixed = shape === "live" ? null : SHAPES[shape];
	const scale = fixed && initial.w ? initial.w / fixed.width : 1;
	const width = fixed ? Math.round(fixed.width * scale) : liveSize.width;
	const height = fixed ? Math.round(fixed.height * scale) : liveSize.height;

	useEffect(() => {
		const canvas = canvasRef.current;
		const ctx = canvas?.getContext("2d");
		if (!canvas || !ctx || !fontsReady || width < 1 || height < 1) return;
		const ratio = fixed ? 1 : window.devicePixelRatio || 1;
		const [pixelW, pixelH] = [
			Math.round(width * ratio),
			Math.round(height * ratio),
		];
		if (canvas.width !== pixelW) canvas.width = pixelW;
		if (canvas.height !== pixelH) canvas.height = pixelH;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		render(ctx, scene, {
			width,
			height,
			theme,
			units,
			anonymize,
			plates,
			overlay: overlayData,
			turn: turnFigures,
		});
		canvas.dataset.ready = "true";
	}, [
		scene,
		width,
		height,
		fixed,
		theme,
		units,
		anonymize,
		plates,
		overlayData,
		turnFigures,
		fontsReady,
	]);

	// Play runs the clock. Under reduced motion it goes from one settled step
	// to the next instead, so nothing tweens.
	useEffect(() => {
		if (!playing) return;
		const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		const { duration, frames } = timeline;
		if (still) {
			const timer = window.setInterval(
				() =>
					setTime((now) => {
						const next = frames[stepAt(timeline, now) + 1];
						if (!next) {
							setPlaying(false);
							setPlayedFrom(undefined);
						}
						return next ? next.settled : now;
					}),
				1000,
			);
			return () => window.clearInterval(timer);
		}
		let last = performance.now();
		let handle = requestAnimationFrame(function tick(now) {
			const delta = now - last;
			last = now;
			setTime((before) => {
				// As the replay plays: a step with a note holds until it can be read.
				const next = Math.min(advance(timeline, before, delta, 1), duration);
				if (next >= duration) {
					setPlaying(false);
					setPlayedFrom(undefined);
				}
				return next;
			});
			handle = requestAnimationFrame(tick);
		});
		return () => cancelAnimationFrame(handle);
	}, [playing, timeline]);

	const goTo = (target: number) => {
		setPlaying(false);
		setPlayedFrom(undefined);
		setTime(settledAt(target));
	};
	const actor = scene.seats.find((s) => s.tag?.fresh);
	// The seat the callout is drawn beside, for the tests to read.
	const turnSeat = turnFigures ? turnAt(turnFigures, scene)?.seat : undefined;
	const description = [
		`Poker table, step ${step + 1} of ${timeline.frames.length} (${frame.kind}, ${frame.street}${frame.run ? `, run ${frame.run}` : ""}).`,
		actor &&
			`${anonymize ? (actor.hero ? "Hero" : `Player ${actor.seat}`) : actor.name}: ${actor.tag?.label}.`,
		scene.potTotal > 0 && `Pot ${formatAmount(scene.potTotal, scene, units)}.`,
		scene.undecided && "Winner not recorded.",
	]
		.filter(Boolean)
		.join(" ");

	return (
		<main
			className={`${theme === "dark" ? "dark" : "light"} min-h-screen bg-background text-foreground`}
		>
			<div className="mx-auto flex max-w-[1200px] flex-col gap-4 p-4 md:p-6">
				<header className="flex flex-wrap items-baseline justify-between gap-2">
					<h1 className="text-lg font-semibold">Table renderer</h1>
					<p className="text-sm text-muted-foreground">
						Development only. Scrub a fixture hand through its timeline.
					</p>
				</header>

				<form
					className="flex flex-wrap items-end gap-x-4 gap-y-3"
					onSubmit={(event) => event.preventDefault()}
				>
					<Select
						label="Fixture"
						value={fixtureId}
						options={fixtures.map((f) => [f.id, f.title] as const)}
						onChange={(id) => {
							setFixtureId(id);
							setPlaying(false);
							setPlayedFrom(undefined);
							setTime(0);
						}}
					/>
					<Select
						label="Shape"
						value={shape}
						options={[
							["wide", SHAPES.wide.label],
							["tall", SHAPES.tall.label],
							["square", SHAPES.square.label],
							["live", "Live player (resizable)"],
						]}
						onChange={setShape}
					/>
					<Select
						label="Theme"
						value={theme}
						options={[
							["dark", "Dark"],
							["light", "Light"],
						]}
						onChange={setTheme}
					/>
					<Select
						label="Amounts"
						value={units}
						options={[
							["chips", "Chips"],
							["bb", "Big blinds"],
						]}
						onChange={setUnits}
					/>
					<Select
						label="Hole cards"
						value={cards}
						options={[
							["shown", "When they were shown"],
							["known", "Every known hand"],
						]}
						onChange={setCards}
					/>
					<Toggle
						label="Anonymize"
						checked={anonymize}
						onChange={setAnonymize}
					/>
					<Toggle label="Overlay" checked={overlay} onChange={setOverlay} />
					<Toggle
						label="Stats on the table"
						checked={turn}
						onChange={setTurn}
					/>
				</form>

				<div
					ref={stageRef}
					className={
						fixed
							? "flex justify-center"
							: "h-[70vh] min-h-64 min-w-64 max-w-full resize overflow-hidden border border-border"
					}
				>
					<canvas
						ref={canvasRef}
						role="img"
						aria-label={description}
						data-step={step}
						data-turn-seat={turnSeat}
						data-settled={scene.progress >= 1}
						className="block"
						style={
							fixed
								? {
										aspectRatio: `${fixed.width} / ${fixed.height}`,
										width: initial.w
											? width
											: `min(100%, 80vh * ${fixed.width / fixed.height})`,
									}
								: { width: "100%", height: "100%" }
						}
					/>
				</div>
				{fontError ? (
					<p role="alert" className="text-sm text-destructive">
						{fontError}
					</p>
				) : (
					!fontsReady && (
						<p aria-live="polite" className="text-sm text-muted-foreground">
							Loading the table font…
						</p>
					)
				)}

				<div className="flex flex-col gap-2">
					<div className="flex flex-wrap items-center gap-2">
						<Button
							variant="outline"
							className={`${button} px-4`}
							disabled={step === 0}
							onClick={() => goTo(step - 1)}
						>
							Step back
						</Button>
						<Button
							className={`${button} min-w-20 px-4`}
							onClick={() => {
								if (!playing && t >= timeline.duration) {
									setTime(0);
									setPlayedFrom(0);
								} else if (!playing) setPlayedFrom((from) => from ?? t);
								setPlaying(!playing);
							}}
						>
							{playing ? "Pause" : "Play"}
						</Button>
						<Button
							variant="outline"
							className={`${button} px-4`}
							disabled={step === timeline.frames.length - 1}
							onClick={() => goTo(step + 1)}
						>
							Step forward
						</Button>
						<output
							htmlFor={scrubberId}
							className="ml-auto text-sm text-muted-foreground tabular-nums"
						>
							Step {step + 1} of {timeline.frames.length} · {frame.street} ·{" "}
							{frame.kind} · {(t / 1000).toFixed(1)}s of{" "}
							{(timeline.duration / 1000).toFixed(1)}s
						</output>
					</div>
					<label
						htmlFor={scrubberId}
						className="text-xs font-medium text-muted-foreground"
					>
						Timeline
					</label>
					<input
						id={scrubberId}
						type="range"
						className="h-11 w-full accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
						min={0}
						max={timeline.duration}
						step={1}
						value={t}
						aria-valuetext={`Step ${step + 1} of ${timeline.frames.length}`}
						onChange={(event) => {
							setPlaying(false);
							setPlayedFrom(undefined);
							setTime(Number(event.target.value));
						}}
						onKeyDown={(event) => {
							// Arrow keys move a whole step; dragging scrubs through the tweens.
							const by = {
								ArrowRight: 1,
								ArrowUp: 1,
								ArrowLeft: -1,
								ArrowDown: -1,
							}[event.key];
							if (!by) return;
							event.preventDefault();
							goTo(step + by);
						}}
					/>
				</div>
			</div>
		</main>
	);
}
