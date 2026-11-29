// A stand-in for a 2D context that keeps the box of everything drawn on it,
// so a test can ask where the table's parts ended up without a browser. Text
// is measured with the real widths of the table's font (`font.ts`).
import type { Ctx } from "../src/draw";
import type { Rect } from "../src/layout";
import { type RenderOptions, render } from "../src/render";
import type { Scene } from "../src/timeline";
import { textWidthEm } from "./font";

/** One thing drawn: a filled or stroked shape, or a line of text. */
export interface Mark extends Rect {
	/** The fill or stroke colour. */
	color: string;
	/** For a line of text: what it says and its font size. */
	text?: string;
	size?: number;
}

interface State {
	fillStyle: string;
	strokeStyle: string;
	lineWidth: number;
	font: string;
	letterSpacing: string;
	textAlign: string;
	globalAlpha: number;
	/** Only what `render` uses: a move and a scale. */
	dx: number;
	dy: number;
	sx: number;
	sy: number;
}

const fontOf = (font: string) => {
	const m = /^(\d+) ([\d.]+)px/.exec(font);
	if (!m) throw new Error(`Unexpected font: ${font}`);
	return { weight: Number(m[1]), size: Number(m[2]) };
};

/** The share of the font size a line of text reaches above its baseline. */
const ASCENT = 0.75;
/** And below it, when it has a letter with a tail, a comma or a bracket. */
const DESCENT = 0.2;

/**
 * Everything `render` draws for a scene, in drawing order, as boxes in the
 * canvas's own units. A shape's box is that of the points of its path, so a
 * rounded corner or a curve counts as its square corner: never smaller than
 * what is drawn. A stroke counts half its width beyond its path. Nothing
 * drawn at no opacity is kept.
 */
export function drawn(scene: Scene, options: RenderOptions): Mark[] {
	const marks: Mark[] = [];
	let state: State = {
		fillStyle: "",
		strokeStyle: "",
		lineWidth: 1,
		font: "",
		letterSpacing: "0px",
		textAlign: "left",
		globalAlpha: 1,
		dx: 0,
		dy: 0,
		sx: 1,
		sy: 1,
	};
	const saved: State[] = [];
	/** The path's points: left, top, right, bottom. */
	let path: [number, number, number, number] | null = null;
	const point = (x: number, y: number) => {
		const [px, py] = [state.dx + x * state.sx, state.dy + y * state.sy];
		path = path
			? [
					Math.min(path[0], px),
					Math.min(path[1], py),
					Math.max(path[2], px),
					Math.max(path[3], py),
				]
			: [px, py, px, py];
	};
	const keep = (
		[x0, y0, x1, y1]: [number, number, number, number],
		color: string,
		grow = 0,
		text?: { text: string; size: number },
	) => {
		if (state.globalAlpha <= 0) return;
		marks.push({
			x: x0 - grow,
			y: y0 - grow,
			w: x1 - x0 + 2 * grow,
			h: y1 - y0 + 2 * grow,
			color,
			...text,
		});
	};
	const width = (text: string) => {
		const { weight, size } = fontOf(state.font);
		const tracking = Number.parseFloat(state.letterSpacing) / size;
		return textWidthEm(text, weight, tracking) * size;
	};
	const methods: Record<string, (...args: number[]) => unknown> = {
		save: () => saved.push({ ...state }),
		restore: () => {
			state = saved.pop() ?? state;
		},
		translate: (x, y) => {
			state.dx += x * state.sx;
			state.dy += y * state.sy;
		},
		scale: (x, y) => {
			state.sx *= x;
			state.sy *= y;
		},
		beginPath: () => {
			path = null;
		},
		closePath: () => {},
		moveTo: point,
		lineTo: point,
		arcTo: (x1, y1, x2, y2) => {
			point(x1, y1);
			point(x2, y2);
		},
		bezierCurveTo: (x1, y1, x2, y2, x, y) => {
			point(x1, y1);
			point(x2, y2);
			point(x, y);
		},
		arc: (x, y, r) => {
			point(x - r, y - r);
			point(x + r, y + r);
		},
		fill: () => path && keep(path, state.fillStyle),
		stroke: () => path && keep(path, state.strokeStyle, state.lineWidth / 2),
		clip: () => {},
		setLineDash: () => {},
		fillRect: (x, y, w, h) => {
			const [px, py] = [state.dx + x * state.sx, state.dy + y * state.sy];
			keep([px, py, px + w * state.sx, py + h * state.sy], state.fillStyle);
		},
	};
	const ctx = new Proxy(
		{},
		{
			get(_, name: string) {
				if (name === "measureText")
					return (text: string) => ({ width: width(text) });
				if (name === "fillText")
					return (text: string, x: number, y: number, max?: number) => {
						const { size } = fontOf(state.font);
						const w = Math.min(width(text), max ?? Number.POSITIVE_INFINITY);
						const left =
							state.textAlign === "right"
								? x - w
								: state.textAlign === "center"
									? x - w / 2
									: x;
						const tail = /[gjpqy,;()[\]_]/.test(text) ? DESCENT : 0;
						const [px, py] = [
							state.dx + left * state.sx,
							state.dy + y * state.sy,
						];
						keep(
							[px, py - ASCENT * size, px + w * state.sx, py + tail * size],
							state.fillStyle,
							0,
							{ text, size },
						);
					};
				if (name in methods) return methods[name];
				if (name in state) return state[name as keyof State];
				throw new Error(`The drawing stand-in has no ${name}`);
			},
			set(_, name: string, value: never) {
				if (name in state) state[name as keyof State] = value;
				return true;
			},
			has: () => true,
		},
	) as unknown as Ctx;
	render(ctx, scene, options);
	return marks;
}

/** Whether `inner` lies wholly inside `outer`, give or take `slack`. */
export const within = (inner: Rect, outer: Rect, slack = 0.01) =>
	inner.x >= outer.x - slack &&
	inner.y >= outer.y - slack &&
	inner.x + inner.w <= outer.x + outer.w + slack &&
	inner.y + inner.h <= outer.y + outer.h + slack;
