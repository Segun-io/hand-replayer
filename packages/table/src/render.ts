import { formatAmount } from "@hand-replayer/engine";
import {
	type Ctx,
	drawCard,
	drawChip,
	drawText,
	fillLeftBar,
	fillRect,
	fitText,
	inset,
	roundRect,
	strokeRect,
	type TextStyle,
	textWidth,
	wrapText,
} from "./draw";
import {
	layoutTable,
	type Point,
	type Rect,
	SIZE,
	type TableLayout,
} from "./layout";
import { type TableTheme, type ThemeName, themes } from "./theme";
import type { Anchor, Scene, SceneSeat, Tag } from "./timeline";

/** Amounts are drawn in chips (or the hand's currency) or in big blinds. */
export type Units = "chips" | "bb";

/**
 * What the caller adds on top of the hand. The renderer only gives these a
 * place; it computes none of them.
 */
export interface Overlay {
	/** Label and value pairs for the strip above the table, such as SPR. */
	stats?: readonly { label: string; value: string }[];
	/** Equity by seat number, from 0 to 1. Shown on the seat's stack line. */
	equity?: Readonly<Record<number, number | null | undefined>>;
	/**
	 * Text for the note bubble. Leave it out to show the note the record has
	 * on the current action; pass null to show none.
	 */
	note?: string | null;
}

export interface RenderOptions {
	/** Size of the drawing in the context's own units. */
	width: number;
	height: number;
	/** Defaults to `dark`. */
	theme?: ThemeName | TableTheme;
	/** Defaults to `chips`. */
	units?: Units;
	/** Replaces player names with "Hero" and "Player 3". */
	anonymize?: boolean;
	overlay?: Overlay;
}

/** How many stats sit side by side above the table: six when wide, else four. */
export function statsPerRow(width: number, height: number): number {
	return width >= height * 1.2 ? 6 : 4;
}

/** The layout `render` uses for a scene, for callers that need its geometry. */
export function layoutFor(scene: Scene, options: RenderOptions): TableLayout {
	const stats = options.overlay?.stats?.length ?? 0;
	return layoutTable({
		width: options.width,
		height: options.height,
		seats: scene.seats.length,
		statRows: Math.ceil(stats / statsPerRow(options.width, options.height)),
		note: scene.hasNotes || typeof options.overlay?.note === "string",
	});
}

const lerp = (a: Point, b: Point, t: number): Point => ({
	x: a.x + (b.x - a.x) * t,
	y: a.y + (b.y - a.y) * t,
});
const centreOf = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/**
 * Draws one scene. The drawing depends only on its arguments: the same
 * scene and options always give the same pixels, which the screenshot tests
 * and the video export rely on. It reads no clock and keeps no state.
 *
 * The font must be loaded before the first call (see `loadTableFonts`),
 * otherwise the browser draws with a fallback until it is.
 */
export function render(ctx: Ctx, scene: Scene, options: RenderOptions): void {
	const theme =
		typeof options.theme === "object"
			? options.theme
			: themes[options.theme ?? "dark"];
	const layout = layoutFor(scene, options);
	const { u, width, height } = layout;
	const amount = (n: number) =>
		formatAmount(n, scene, options.units ?? "chips");
	const radius = 0.5 * u;
	const hairline = Math.max(1, 0.12 * u);
	const label = (color: string): TextStyle => ({
		size: 1.9 * u,
		weight: 600,
		color,
		tracking: 0.06,
	});

	ctx.save();
	ctx.lineJoin = "round";
	ctx.fillStyle = theme.bg;
	ctx.fillRect(0, 0, width, height);

	// The table: rail, felt and the line inside the felt's edge.
	const stadium = (r: Rect) => roundRect(ctx, r, Math.min(r.w, r.h) / 2);
	stadium(layout.table);
	ctx.fillStyle = theme.rail;
	ctx.fill();
	stadium(inset(layout.table, layout.railWidth));
	ctx.fillStyle = theme.felt;
	ctx.fill();
	stadium(inset(layout.table, layout.railWidth + 1.4 * u));
	ctx.strokeStyle = theme.feltLine;
	ctx.lineWidth = 0.18 * u;
	ctx.stroke();

	// Seats take slots clockwise, the hero (or the first seat) at the bottom.
	const first = Math.max(
		0,
		scene.seats.findIndex((s) => s.hero),
	);
	const slotOf = (index: number) =>
		layout.seats[(index - first + scene.seats.length) % scene.seats.length];
	const slotBySeat = new Map(scene.seats.map((s, i) => [s.seat, slotOf(i)]));

	// The board.
	for (const [i, slot] of layout.board.entries()) {
		const card = scene.board[i];
		if (!card || card.alpha < 1)
			strokeRect(ctx, slot, slot.w * 0.11, theme.feltLine, 0.18 * u);
		if (!card) continue;
		ctx.globalAlpha = card.alpha;
		drawCard(
			ctx,
			{ ...slot, y: slot.y - card.drop * slot.h * 0.5 },
			card.card,
			1,
			theme,
			u,
		);
		ctx.globalAlpha = 1;
	}

	// The pot tag: the total, and main and side pots under it when there are several.
	const chipR = SIZE.chipR * u;
	let potChip: Point = {
		x: layout.pot.x,
		y: layout.pot.y - (SIZE.potH * u) / 2,
	};
	if (scene.potTotal > 0) {
		const total = amount(scene.potTotal);
		const big: TextStyle = { size: 3 * u, weight: 700, color: theme.text };
		const sides =
			scene.pots.length > 1
				? scene.pots
						.map(
							(p, i) =>
								`${i === 0 ? "MAIN" : scene.pots.length > 2 ? `SIDE ${i}` : "SIDE"} ${amount(p.amount)}`,
						)
						.join("  ·  ")
				: "";
		const chipW = scene.potChips > 0 ? 2 * chipR + 0.8 * u : 0;
		const labelW = textWidth(ctx, "POT", label(theme.muted));
		const lineW = chipW + labelW + 0.9 * u + textWidth(ctx, total, big);
		const sidesW = sides
			? Math.min(textWidth(ctx, sides, label(theme.muted)), 30 * u)
			: 0;
		const w = Math.max(lineW, sidesW) + 2.4 * u;
		const h = (SIZE.potH + (sides ? SIZE.sidePotsH : 0)) * u;
		const box = { x: layout.pot.x - w / 2, y: layout.pot.y - h, w, h };
		fillRect(ctx, { ...box, y: box.y + 0.3 * u }, radius, theme.shadow);
		fillRect(ctx, box, radius, theme.plate);
		strokeRect(ctx, box, radius, theme.plateBorder, hairline);
		const midY = box.y + (SIZE.potH * u) / 2;
		let x = layout.pot.x - lineW / 2;
		potChip = { x: x + chipR, y: midY };
		if (chipW) drawChip(ctx, potChip, chipR, theme, u);
		x += chipW;
		drawText(ctx, "POT", x, midY, label(theme.muted));
		drawText(ctx, total, x + labelW + 0.9 * u, midY, big);
		if (sides)
			drawText(
				ctx,
				sides,
				layout.pot.x,
				box.y + (SIZE.potH + SIZE.sidePotsH / 2 - 0.35) * u,
				{ ...label(theme.muted), align: "center" },
				30 * u,
			);
	}

	// Hole cards go down first, so each plate covers the foot of its cards.
	for (const [i, seat] of scene.seats.entries()) {
		const slot = slotOf(i);
		for (const [j, card] of seat.cards.entries()) {
			const home = slot.cards[j];
			const at = lerp(centreOf(home), layout.centre, card.travel);
			ctx.globalAlpha = card.alpha;
			drawCard(
				ctx,
				{ ...home, x: at.x - home.w / 2, y: at.y - home.h / 2 },
				card.card,
				card.face,
				theme,
				u,
				SIZE.holeShow / SIZE.holeH,
			);
			ctx.globalAlpha = 1;
		}
	}

	const tagBox = (tag: Tag): { fill: string; color: string; text: string } => {
		const text = (
			tag.amount === undefined
				? tag.label
				: `${tag.label} ${amount(tag.amount)}`
		).toUpperCase();
		if (tag.tone === "danger")
			return { fill: theme.danger, color: theme.onDanger, text };
		// The action of the current step is the one tag in the accent colour.
		if (tag.tone === "win" || tag.fresh)
			return { fill: theme.accent, color: theme.onAccent, text };
		return {
			fill: theme.tag,
			color: tag.tone === "muted" ? theme.muted : theme.text,
			text,
		};
	};

	const drawSeat = (seat: SceneSeat, i: number) => {
		const slot = slotOf(i);
		const { plate } = slot;
		const lit = seat.toAct || seat.tag?.tone === "win";
		fillRect(ctx, { ...plate, y: plate.y + 0.3 * u }, radius, theme.shadow);
		fillRect(ctx, plate, radius, theme.plate);
		strokeRect(
			ctx,
			plate,
			radius,
			lit ? theme.accent : theme.plateBorder,
			lit ? 0.4 * u : hairline,
		);
		// The player to act also gets a bar, so the cue is not colour alone.
		const bar = seat.toAct ? 0.9 * u : 0;
		if (bar) fillLeftBar(ctx, plate, radius, bar, theme.accent);
		const left = plate.x + bar + 1.5 * u;
		const right = plate.x + plate.w - 1.5 * u;
		const ink = seat.folded ? theme.muted : theme.text;
		const position = label(theme.muted);
		const positionW = textWidth(ctx, seat.position, position);
		const nameStyle: TextStyle = { size: 2.5 * u, weight: 500, color: ink };
		const name = options.anonymize
			? seat.hero
				? "Hero"
				: `Player ${seat.seat}`
			: seat.name;
		drawText(ctx, seat.position, right, plate.y + 2.3 * u, {
			...position,
			align: "right",
		});
		drawText(
			ctx,
			fitText(ctx, name, nameStyle, right - left - positionW - u),
			left,
			plate.y + 2.3 * u,
			nameStyle,
		);
		drawText(ctx, amount(seat.stack), left, plate.y + 5 * u, {
			size: 3 * u,
			weight: 700,
			color: ink,
		});
		const equity = options.overlay?.equity?.[seat.seat];
		if (typeof equity === "number" && !seat.folded)
			drawText(ctx, `${Math.round(equity * 100)}%`, right, plate.y + 5 * u, {
				size: 2.5 * u,
				weight: 700,
				color: theme.accent,
				align: "right",
			});

		if (seat.tag) {
			const { fill, color, text } = tagBox(seat.tag);
			const style: TextStyle = {
				size: 2 * u,
				weight: 700,
				color,
				tracking: 0.04,
				align: "center",
			};
			const w = textWidth(ctx, text, style) + 2 * u;
			const box = {
				x: slot.tag.x - w / 2,
				y: slot.tag.y - (SIZE.tagH * u) / 2,
				w,
				h: SIZE.tagH * u,
			};
			fillRect(ctx, box, radius, fill);
			strokeRect(ctx, box, radius, theme.plate, hairline);
			drawText(ctx, text, slot.tag.x, slot.tag.y, style);
		}

		if (seat.seat === scene.buttonSeat) {
			const r = SIZE.buttonR * u;
			ctx.beginPath();
			ctx.arc(slot.button.x, slot.button.y, r, 0, 2 * Math.PI);
			ctx.fillStyle = theme.chip;
			ctx.fill();
			ctx.strokeStyle = theme.cardBorder;
			ctx.lineWidth = hairline;
			ctx.stroke();
			drawText(ctx, "D", slot.button.x, slot.button.y, {
				size: 2 * u,
				weight: 700,
				color: theme.cardBorder,
				align: "center",
			});
		}
	};
	scene.seats.forEach(drawSeat);

	// Bets in front of the seats.
	for (const [i, seat] of scene.seats.entries()) {
		if (seat.bet <= 0) continue;
		const slot = slotOf(i);
		const style: TextStyle = { size: 2.5 * u, weight: 700, color: theme.text };
		const text = amount(seat.bet);
		const tagW = textWidth(ctx, text, style) + 1.8 * u;
		const w = 2 * chipR + 0.6 * u + tagW;
		const x = slot.bet.x - w / 2;
		const box = {
			x: x + 2 * chipR + 0.6 * u,
			y: slot.bet.y - 1.6 * u,
			w: tagW,
			h: 3.2 * u,
		};
		fillRect(ctx, box, radius, theme.tag);
		drawText(ctx, text, box.x + 0.9 * u, slot.bet.y, style);
		drawChip(ctx, { x: x + chipR, y: slot.bet.y }, chipR, theme, u);
	}

	// Chips in flight, above everything on the table.
	const anchor = (a: Anchor): Point => {
		if (a.at === "pot") return potChip;
		const slot = slotBySeat.get(a.seat);
		if (!slot) return layout.centre;
		return a.at === "bet" ? slot.bet : centreOf(slot.plate);
	};
	for (const flight of scene.flights)
		drawChip(
			ctx,
			lerp(anchor(flight.from), anchor(flight.to), flight.progress),
			chipR,
			theme,
			u,
		);

	// The overlay slots.
	const stats = options.overlay?.stats;
	if (layout.stats && stats?.length) {
		const perRow = statsPerRow(width, height);
		const rowH = SIZE.statsRow * u;
		for (let row = 0; row * perRow < stats.length; row++) {
			const cells = stats.slice(row * perRow, (row + 1) * perRow);
			const cellW = Math.min(22 * u, (width - 3 * u) / perRow);
			const startX = width / 2 - (cells.length * cellW) / 2;
			for (const [i, stat] of cells.entries()) {
				const cx = startX + (i + 0.5) * cellW;
				const top = layout.stats.y + row * rowH;
				drawText(ctx, stat.label.toUpperCase(), cx, top + 2 * u, {
					...label(theme.muted),
					align: "center",
				});
				drawText(
					ctx,
					stat.value,
					cx,
					top + 4.6 * u,
					{ size: 3 * u, weight: 700, color: theme.text, align: "center" },
					cellW - u,
				);
			}
		}
	}

	const note =
		options.overlay?.note === undefined ? scene.note : options.overlay.note;
	if (layout.note && note) {
		const style: TextStyle = { size: 2.5 * u, weight: 500, color: theme.text };
		const lineH = 3.3 * u;
		const maxW = Math.min(width - 3 * u, 90 * u) - 5.6 * u;
		const lines = wrapText(ctx, note, style, maxW, 3);
		const w =
			Math.max(...lines.map((line) => textWidth(ctx, line, style))) + 5.6 * u;
		const h = lines.length * lineH + 3 * u;
		const box = {
			x: width / 2 - w / 2,
			y: layout.note.y + (layout.note.h - h) / 2,
			w,
			h,
		};
		fillRect(ctx, box, radius, theme.plate);
		strokeRect(ctx, box, radius, theme.plateBorder, hairline);
		fillLeftBar(ctx, box, radius, 0.6 * u, theme.accent);
		for (const [i, line] of lines.entries())
			drawText(
				ctx,
				line,
				box.x + 3.1 * u,
				box.y + 1.5 * u + (i + 0.5) * lineH,
				style,
			);
	}
	ctx.restore();
}
