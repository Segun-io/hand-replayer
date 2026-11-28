import { formatAmount, formatRatio, stats } from "@hand-replayer/engine";
import {
	FONT_FAMILY,
	type Overlay,
	render,
	sceneAt,
	stepAt,
	type ThemeName,
	type Timeline,
	themes,
	type Units,
} from "@hand-replayer/table";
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
	/** The stats strip above the table and equity on the seats. */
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
	/** The line drawn under the table, or null. */
	caption: string | null;
}

/**
 * The table draws one board (issue #39). A video of a hand run twice says
 * so in every frame, because it shows a winner for each board over one.
 */
export const RUN_TWICE_CAPTION = "RUN TWICE · ONLY THE FIRST BOARD IS SHOWN";

export function videoPlan(
	timeline: Timeline,
	options: VideoOptions,
	names: Names,
	equity: VideoPlan["equity"] = [],
): VideoPlan {
	const { width, height } = RATIOS[options.ratio];
	const duration = timeline.duration / options.speed;
	return {
		timeline,
		options,
		names,
		width,
		height,
		duration,
		frameCount: Math.max(1, Math.ceil((duration * FPS) / 1000)),
		equity,
		caption: timeline.record.secondBoard ? RUN_TWICE_CAPTION : null,
	};
}

/** The time on the timeline that frame `i` shows, in ms at normal speed. */
export const frameTime = (plan: VideoPlan, i: number) =>
	Math.min((i * 1000 * plan.options.speed) / FPS, plan.timeline.duration);

/** The stats the page's panel shows for a step, for the strip above the table. */
export function statsAt(
	timeline: Timeline,
	step: number,
	units: Units,
): NonNullable<Overlay["stats"]> {
	const { record, states, frames } = timeline;
	const amount = (n: number | null | undefined) =>
		n == null ? "–" : formatAmount(n, record, units);
	const figures = stats(states, frames[step].state, record);
	const settled = sceneAt(timeline, frames[step].settled);
	return [
		{ label: "Pot", value: amount(settled.potTotal) },
		{ label: "Effective", value: amount(figures.effectiveStack) },
		{ label: "SPR", value: formatRatio(figures.spr) },
		{ label: "To call", value: amount(figures.facing?.toCall) },
		{
			label: "Pot odds",
			value: formatRatio(figures.facing?.potOdds ?? null, "percent"),
		},
		{
			label: "Bet size",
			value: formatRatio(figures.facing?.betPct ?? null, "percent"),
		},
	];
}

/** The caption band's height, in pixels of the video. */
const captionHeight = (plan: VideoPlan) =>
	plan.caption ? Math.round(Math.min(plan.width, plan.height) * 0.06) : 0;

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * Draws frame `i` of the video: the scene at that moment, with the page's
 * names, and the overlay the options ask for. Like `render`, it depends only
 * on its arguments.
 */
export function drawFrame(ctx: Ctx2D, plan: VideoPlan, i: number) {
	const { timeline, options, names, width, height } = plan;
	const t = frameTime(plan, i);
	const step = stepAt(timeline, t);
	const scene = sceneAt(timeline, t);
	const band = captionHeight(plan);
	const overlay: Overlay = {
		note: options.notes ? undefined : null,
		...(options.stats && {
			stats: statsAt(timeline, step, options.units),
			equity: plan.equity[step],
		}),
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
			overlay,
		},
	);
	if (!band) return;
	const theme = themes[options.theme];
	ctx.fillStyle = theme.tag;
	ctx.fillRect(0, height - band, width, band);
	ctx.fillStyle = theme.text;
	ctx.font = `600 ${Math.round(band * 0.42)}px "${FONT_FAMILY}"`;
	ctx.letterSpacing = `${Math.round(band * 0.42 * 0.06)}px`;
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.fillText(plan.caption ?? "", width / 2, height - band / 2, width * 0.94);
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
