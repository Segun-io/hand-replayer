import {
	equityInSight,
	FONT_FAMILY,
	type Overlay,
	type PlateForm,
	plateForm,
	playLength,
	render,
	sceneAt,
	stepAt,
	type ThemeName,
	type Timeline,
	type TurnStats,
	themes,
	timelineTimeAt,
	turnStats,
	type Units,
	withoutNotes,
} from "@hand-replayer/table";
import {
	equityRun,
	equityRunText,
	KNOWN_HANDS_ONLY,
	leavesOutHands,
	platesShowEquity,
} from "../equity";
import type { Names } from "../hand-text";

/** The shapes a video is made in, each 1080 pixels on its short side. */
export const RATIOS = {
	"16:9": { width: 1920, height: 1080, name: "Landscape" },
	"9:16": { width: 1080, height: 1920, name: "Portrait" },
	"1:1": { width: 1080, height: 1080, name: "Square" },
} as const;
export type Ratio = keyof typeof RATIOS;

export const FPS = 30;

/** What the person chose in the export dialog. */
export interface VideoOptions {
	ratio: Ratio;
	/** The replay's speed: 2 makes a video half as long. */
	speed: number;
	units: Units;
	theme: ThemeName;
	/** The notes on actions, in the table's note band. */
	notes: boolean;
	/**
	 * Stats, as the page's button: the to-act figures in a callout beside
	 * the seat to act. Equity on the plates doesn't depend on it.
	 */
	stats: boolean;
}

/** Everything a frame is drawn from, worked out once per export. */
export interface VideoPlan {
	timeline: Timeline;
	options: VideoOptions;
	names: Names;
	width: number;
	height: number;
	frameCount: number;
	/** Length of the video in ms. */
	duration: number;
	/** Equity by seat at each step, where it is known. */
	equity: readonly (Record<number, number> | undefined)[];
	/**
	 * How the hand's plates are written: the table's `plateForm` for the hand
	 * in the video's units, as on the page.
	 */
	plates: PlateForm;
	/**
	 * The to-act callout's figures (`turnStats`) with Stats on, passed as
	 * `turn` with every frame as the page passes them; none with Stats off.
	 */
	turn?: TurnStats;
	/**
	 * The rows of the band under the table, kept for the whole video so the
	 * table never moves; each says its line only at the steps it holds for.
	 */
	captions: readonly Caption[];
}

/** One row of the band: the line it shows at each step, or null for none. */
export type Caption = readonly (string | null)[];

/**
 * The page's line under the players, at the steps where it shows it: the
 * percentages on the plates add up to 100 among the hands that are known,
 * while players whose cards aren't known are still in.
 */
export const KNOWN_HANDS_CAPTION = KNOWN_HANDS_ONLY.replace(
	/\.$/,
	"",
).toUpperCase();

/**
 * The page's line under the players in a hand run twice, at the steps where
 * it shows it: which run the percentages on the plates are for.
 */
export const equityRunCaption = (run: 1 | 2) =>
	equityRunText(run).replace(/\.$/, "").toUpperCase();

/**
 * The timeline a video plays. With Notes off no note is drawn, so no step is
 * held for one: the video is as long as the same hand without notes.
 */
export const videoTimeline = (timeline: Timeline, notes: boolean) =>
	notes ? timeline : withoutNotes(timeline);

/** How long a video of `timeline` is, in ms. */
export const videoLength = (
	timeline: Timeline,
	options: Pick<VideoOptions, "notes" | "speed">,
) => playLength(videoTimeline(timeline, options.notes), options.speed);

export function videoPlan(
	source: Timeline,
	options: VideoOptions,
	names: Names,
	stepEquity: VideoPlan["equity"] = [],
): VideoPlan {
	const timeline = videoTimeline(source, options.notes);
	// A video's equity is on the plates only, so a step whose plates carry
	// none (`platesShowEquity`) has none, and no line about it.
	const equity = stepEquity.map((bySeat, step) =>
		platesShowEquity(timeline, step) ? bySeat : undefined,
	);
	const { width, height } = RATIOS[options.ratio];
	const duration = playLength(timeline, options.speed);
	const steps = timeline.frames.map((f) => f.step);
	const captions: Caption[] = [];
	// The page's line under the players goes with the equity, not with
	// Stats, and so does the video's.
	const row = (line: (step: number) => string | null) => {
		const caption = steps.map((step) => (equity[step] ? line(step) : null));
		if (caption.some(Boolean)) captions.push(caption);
	};
	// A hand run twice: which run the percentages are for. One row holds
	// both runs' lines, since a step belongs to one run at most.
	row((step) => {
		const run = equityRun(timeline, step);
		return run && equityRunCaption(run);
	});
	row((step) => (leavesOutHands(timeline, step) ? KNOWN_HANDS_CAPTION : null));
	return {
		timeline,
		options,
		names,
		width,
		height,
		duration,
		frameCount: Math.max(1, Math.ceil((duration * FPS) / 1000)),
		equity,
		plates: plateForm(timeline, options.units),
		...(options.stats && { turn: turnStats(timeline) }),
		captions,
	};
}

/**
 * The time on the timeline that frame `i` shows, in ms at normal speed: the
 * moment the replay reaches `i / FPS` seconds after Play at the video's
 * speed, as the page's clock does (`timelineTimeAt`), so a note is held as
 * long on the page as in the video.
 */
export const frameTime = (plan: VideoPlan, i: number) =>
	timelineTimeAt(
		plan.timeline,
		Math.min((i * 1000) / FPS, plan.duration),
		plan.options.speed,
	);

/** The height of one row of the caption band, in pixels of the video. */
const captionRow = (plan: VideoPlan) =>
	Math.round(Math.min(plan.width, plan.height) * 0.06);

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * Draws frame `i` of the video: the scene at that moment, with the page's
 * names, and the overlay the options ask for. Like `render`, it depends only
 * on its arguments.
 */
export function drawFrame(ctx: Ctx2D, plan: VideoPlan, i: number) {
	drawAt(ctx, plan, frameTime(plan, i));
}

/** Draws the video's picture of time `t` on the timeline (ms at normal speed). */
export function drawAt(ctx: Ctx2D, plan: VideoPlan, t: number) {
	const { timeline, options, names, width, height } = plan;
	const step = stepAt(timeline, t);
	// A video plays every step from the top, so the to-act bar waits for the
	// hand-off in every betting action's hold, as on the page (issue #166).
	const scene = sceneAt(timeline, t, { speed: options.speed });
	const row = captionRow(plan);
	const band = plan.captions.length * row;
	const overlay: Overlay = {
		note: options.notes ? undefined : null,
		// As on the page: none while a hand it rests on is still face down.
		equity: equityInSight(timeline, scene, plan.equity[step]),
	};
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	render(
		ctx as CanvasRenderingContext2D,
		{
			...scene,
			seats: scene.seats.map((s) => ({ ...s, name: names.short[s.seat] })),
			...(options.notes ? {} : { hasNotes: false }),
		},
		{
			width,
			height: height - band,
			theme: options.theme,
			units: options.units,
			plates: plan.plates,
			overlay,
			turn: plan.turn,
		},
	);
	if (!band) return;
	const theme = themes[options.theme];
	const size = Math.round(row * 0.42);
	ctx.fillStyle = theme.tag;
	ctx.fillRect(0, height - band, width, band);
	ctx.font = `600 ${size}px "${FONT_FAMILY}"`;
	ctx.letterSpacing = `${Math.round(size * 0.06)}px`;
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.fillStyle = theme.text;
	for (const [k, caption] of plan.captions.entries()) {
		const text = caption[step];
		if (text)
			ctx.fillText(
				text,
				width / 2,
				height - band + (k + 0.5) * row,
				width * 0.94,
			);
	}
	ctx.letterSpacing = "0px";
}

/** `<hand>-<ratio>.mp4`, with no hand number while names are hidden. */
export function videoFileName(
	timeline: Timeline,
	ratio: Ratio,
	anonymize: boolean,
	extension: string,
) {
	const id = timeline.record.source?.originalHandId;
	const hand = !anonymize && id ? `hand-${id}` : "hand";
	return `${hand.replace(/[^0-9A-Za-z-]+/g, "-")}-${ratio.replace(":", "x")}.${extension}`;
}
