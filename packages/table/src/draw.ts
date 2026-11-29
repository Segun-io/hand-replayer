import type { Card } from "@hand-replayer/engine";
import type { Point, Rect } from "./layout";
import { graphemes } from "./text";
import type { TableTheme } from "./theme";

/** The 2D context of a canvas or an offscreen canvas. */
export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** The one family the table is set in. Load it with `loadTableFonts`. */
export const FONT_FAMILY = "Barlow Semi Condensed";
export const FONT_WEIGHTS = [500, 600, 700] as const;
/** Height of capitals and digits in Barlow, as a share of the font size. */
const CAP_HEIGHT = 0.7;

export interface TextStyle {
	size: number;
	weight: (typeof FONT_WEIGHTS)[number];
	color: string;
	align?: CanvasTextAlign;
	/** Letter spacing as a share of the font size. */
	tracking?: number;
}

function setFont(ctx: Ctx, style: TextStyle) {
	ctx.font = `${style.weight} ${style.size}px "${FONT_FAMILY}", sans-serif`;
	if ("letterSpacing" in ctx)
		ctx.letterSpacing = `${(style.tracking ?? 0) * style.size}px`;
}

export function textWidth(ctx: Ctx, text: string, style: TextStyle): number {
	setFont(ctx, style);
	return ctx.measureText(text).width;
}

/** Draws one line of text with its capitals centred on `y`. */
export function drawText(
	ctx: Ctx,
	text: string,
	x: number,
	y: number,
	style: TextStyle,
	maxWidth?: number,
) {
	setFont(ctx, style);
	ctx.fillStyle = style.color;
	ctx.textAlign = style.align ?? "left";
	ctx.textBaseline = "alphabetic";
	ctx.fillText(text, x, y + (style.size * CAP_HEIGHT) / 2, maxWidth);
}

/** Cuts `text` with an ellipsis so it is no wider than `maxWidth`. */
export function fitText(
	ctx: Ctx,
	text: string,
	style: TextStyle,
	maxWidth: number,
): string {
	if (textWidth(ctx, text, style) <= maxWidth) return text;
	// By whole characters as a reader sees them, so that an emoji, a flag or
	// a Thai letter with its marks is never cut.
	const chars = graphemes(text);
	const head = (cut: number) => chars.slice(0, cut).join("");
	let cut = chars.length;
	while (cut > 0 && textWidth(ctx, `${head(cut)}…`, style) > maxWidth) cut--;
	return `${head(cut).trimEnd()}…`;
}

/**
 * Breaks `text` into at most `maxLines` lines, none wider than `maxWidth`,
 * ending the last with an ellipsis. Lines break between words. A word that is
 * wider than a line by itself, such as a link, starts a line and is broken
 * wherever the line ends.
 */
export function wrapText(
	ctx: Ctx,
	text: string,
	style: TextStyle,
	maxWidth: number,
	maxLines: number,
): string[] {
	const words = text.split(/\s+/).filter(Boolean);
	const lines: string[] = [];
	const fits = (t: string) => textWidth(ctx, t, style) <= maxWidth;
	const onLastLine = () => lines.length === maxLines - 1;
	let line = "";
	for (let i = 0; i < words.length; i++) {
		const next = line ? `${line} ${words[i]}` : words[i];
		if (fits(next)) {
			line = next;
			continue;
		}
		if (line) {
			if (onLastLine()) {
				line = `${line} ${words.slice(i).join(" ")}`;
				break;
			}
			lines.push(line);
		}
		// By whole characters as a reader sees them (see `graphemes`).
		let word = graphemes(words[i]);
		while (!fits(word.join("")) && !onLastLine()) {
			let cut = 1;
			while (cut < word.length && fits(word.slice(0, cut + 1).join(""))) cut++;
			lines.push(word.slice(0, cut).join(""));
			word = word.slice(cut);
		}
		line = word.join("");
		if (!fits(line)) {
			line = [line, ...words.slice(i + 1)].join(" ");
			break;
		}
	}
	if (line) lines.push(fitText(ctx, line, style, maxWidth));
	return lines;
}

export function roundRect(ctx: Ctx, r: Rect, radius: number) {
	const k = Math.min(radius, r.w / 2, r.h / 2);
	ctx.beginPath();
	ctx.moveTo(r.x + k, r.y);
	ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, k);
	ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, k);
	ctx.arcTo(r.x, r.y + r.h, r.x, r.y, k);
	ctx.arcTo(r.x, r.y, r.x + r.w, r.y, k);
	ctx.closePath();
}

export function fillRect(ctx: Ctx, r: Rect, radius: number, color: string) {
	roundRect(ctx, r, radius);
	ctx.fillStyle = color;
	ctx.fill();
}

/** Strokes a border that lies wholly inside `r`. */
export function strokeRect(
	ctx: Ctx,
	r: Rect,
	radius: number,
	color: string,
	width: number,
) {
	const inset = {
		x: r.x + width / 2,
		y: r.y + width / 2,
		w: r.w - width,
		h: r.h - width,
	};
	// A card seen nearly edge-on while it turns over is narrower than its
	// border: there is no room for the line, and a rectangle of negative size
	// has no path (a negative corner radius throws).
	if (inset.w < 0 || inset.h < 0) return;
	roundRect(ctx, inset, Math.max(0, radius - width / 2));
	ctx.strokeStyle = color;
	ctx.lineWidth = width;
	ctx.stroke();
}

/** Fills a bar down the left edge of `r`, following its rounded corners. */
export function fillLeftBar(
	ctx: Ctx,
	r: Rect,
	radius: number,
	width: number,
	color: string,
) {
	ctx.save();
	roundRect(ctx, r, radius);
	ctx.clip();
	ctx.fillStyle = color;
	ctx.fillRect(r.x, r.y, width, r.h);
	ctx.restore();
}

export const inset = (r: Rect, by: number): Rect => ({
	x: r.x + by,
	y: r.y + by,
	w: r.w - 2 * by,
	h: r.h - 2 * by,
});

function suitPath(ctx: Ctx, suit: string, cx: number, cy: number, s: number) {
	const X = (n: number) => cx + n * s;
	const Y = (n: number) => cy + n * s;
	ctx.beginPath();
	if (suit === "h") {
		ctx.moveTo(X(0), Y(0.5));
		ctx.bezierCurveTo(X(-0.15), Y(0.3), X(-0.5), Y(0.1), X(-0.5), Y(-0.2));
		ctx.arc(X(-0.25), Y(-0.2), 0.25 * s, Math.PI, 0);
		ctx.arc(X(0.25), Y(-0.2), 0.25 * s, Math.PI, 0);
		ctx.bezierCurveTo(X(0.5), Y(0.1), X(0.15), Y(0.3), X(0), Y(0.5));
	} else if (suit === "d") {
		ctx.moveTo(X(0), Y(-0.5));
		ctx.lineTo(X(0.4), Y(0));
		ctx.lineTo(X(0), Y(0.5));
		ctx.lineTo(X(-0.4), Y(0));
	} else {
		if (suit === "s") {
			ctx.moveTo(X(0), Y(-0.5));
			ctx.bezierCurveTo(X(0.15), Y(-0.3), X(0.5), Y(-0.15), X(0.5), Y(0.12));
			ctx.arc(X(0.25), Y(0.12), 0.25 * s, 0, Math.PI);
			ctx.arc(X(-0.25), Y(0.12), 0.25 * s, 0, Math.PI);
			ctx.bezierCurveTo(X(-0.5), Y(-0.15), X(-0.15), Y(-0.3), X(0), Y(-0.5));
		} else
			for (const [x, y, r] of [
				[0, -0.26, 0.22],
				[-0.26, 0.08, 0.22],
				[0.26, 0.08, 0.22],
				[0, 0, 0.14],
			]) {
				ctx.moveTo(X(x) + r * s, Y(y));
				ctx.arc(X(x), Y(y), r * s, 0, 2 * Math.PI);
			}
		// The stem.
		ctx.moveTo(X(0), Y(0.05));
		ctx.lineTo(X(0.18), Y(0.5));
		ctx.lineTo(X(-0.18), Y(0.5));
	}
	ctx.closePath();
}

/**
 * Draws a card in `r`. `face` runs from 0 (back) to 1 (face); in between the
 * card is part way through turning over. A null card can only show its back.
 *
 * `visible` is the share of the card's height that will not be covered, from
 * the top. A hole card stands behind its plate, so its rank and suit are set
 * in the part that shows.
 */
export function drawCard(
	ctx: Ctx,
	r: Rect,
	card: Card | null,
	face: number,
	theme: TableTheme,
	u: number,
	visible = 1,
) {
	const { box, radius, line } = cardBox(r, face, u);
	fillRect(ctx, { ...box, y: box.y + 0.3 * u }, radius, theme.shadow);
	if (face < 0.5 || !card) {
		fillRect(ctx, box, radius, theme.cardBack);
		strokeRect(
			ctx,
			inset(box, r.w * 0.12),
			radius * 0.5,
			theme.cardBackLine,
			line,
		);
		strokeRect(ctx, box, radius, theme.cardBorder, line);
		return;
	}
	drawCardFace(ctx, r, card, face, theme, u, visible, {
		surface: theme.cardFace,
		ink: theme.suits[card[1] as keyof TableTheme["suits"]],
	});
}

/** The box a card fills while it is `face` of the way through turning. */
function cardBox(r: Rect, face: number, u: number) {
	const turn = Math.abs(Math.cos(face * Math.PI));
	const w = Math.max(r.w * turn, 0.5);
	return {
		turn,
		box: { x: r.x + (r.w - w) / 2, y: r.y, w, h: r.h },
		radius: r.w * 0.11,
		line: Math.max(1, 0.1 * u),
	};
}

/**
 * Draws the face of a card over `r`, with no shadow under it: the surface,
 * the border, and the rank and suit in one ink. `drawCard` draws a card's
 * face with it, in the card's own colours. Drawn over a card in other
 * colours, at the caller's alpha, it mutes that card: the shown cards of a
 * player who has folded take the fold tag's colours (`mutedCard`), so the
 * suit is then told by its shape alone. It draws nothing while the card
 * shows its back.
 */
export function drawCardFace(
	ctx: Ctx,
	r: Rect,
	card: Card | null,
	face: number,
	theme: TableTheme,
	u: number,
	visible: number,
	colours: { surface: string; ink: string },
) {
	if (face < 0.5 || !card) return;
	const { turn, box, radius, line } = cardBox(r, face, u);
	fillRect(ctx, box, radius, colours.surface);
	strokeRect(ctx, box, radius, theme.cardBorder, line);
	const cx = r.x + r.w / 2;
	ctx.save();
	ctx.translate(cx, 0);
	ctx.scale(turn, 1);
	const shown = r.h * visible;
	drawText(ctx, card[0] === "T" ? "10" : card[0], 0, r.y + shown * 0.3, {
		size: Math.min(r.w * 0.6, shown * 0.6),
		weight: 700,
		color: colours.ink,
		align: "center",
	});
	suitPath(
		ctx,
		card[1],
		0,
		r.y + shown * 0.73,
		Math.min(r.w * 0.42, shown * 0.36),
	);
	ctx.fillStyle = colours.ink;
	ctx.fill();
	ctx.restore();
}

/** The colours of a muted card: the fold tag's, muted ink on the tag surface. */
export const mutedCard = (theme: TableTheme) => ({
	surface: theme.tag,
	ink: theme.muted,
});

/** Draws a flat chip seen from above, with six marks around its edge. */
export function drawChip(
	ctx: Ctx,
	centre: Point,
	radius: number,
	theme: TableTheme,
	u: number,
) {
	const disc = (y: number, color: string) => {
		ctx.beginPath();
		ctx.arc(centre.x, y, radius, 0, 2 * Math.PI);
		ctx.fillStyle = color;
		ctx.fill();
	};
	disc(centre.y + 0.25 * u, theme.shadow);
	disc(centre.y, theme.chip);
	ctx.strokeStyle = theme.chipMark;
	ctx.lineWidth = radius * 0.34;
	for (let i = 0; i < 6; i++) {
		const a = (i * Math.PI) / 3;
		ctx.beginPath();
		ctx.arc(centre.x, centre.y, radius * 0.8, a - 0.26, a + 0.26);
		ctx.stroke();
	}
	ctx.lineWidth = radius * 0.14;
	ctx.beginPath();
	ctx.arc(centre.x, centre.y, radius * 0.36, 0, 2 * Math.PI);
	ctx.stroke();
	ctx.strokeStyle = theme.cardBorder;
	ctx.lineWidth = Math.max(1, 0.1 * u);
	ctx.beginPath();
	ctx.arc(centre.x, centre.y, radius - ctx.lineWidth / 2, 0, 2 * Math.PI);
	ctx.stroke();
}

/** The characters of `text` that are not white space, as a reader sees them. */
const inkOf = (text: string) => graphemes(text.replace(/\s+/g, "")).length;

/**
 * Breaks `text` into pages of at most `maxLines` lines, for a bubble that
 * shows one page at a time. Lines break between words as `wrapText` breaks
 * them, so a note that fits one page is exactly what `wrapText` draws. A page
 * that doesn't hold the rest ends with an ellipsis after the last whole word
 * that fits beside it, and the next page starts with one and carries on from
 * the next word; only a word that is wider than a line by itself, such as a
 * link, is cut, where its line ends. Nothing is cut while the rest fits, so an
 * ellipsis always stands for text on a later page. Past `maxPages` the last
 * page is cut as `wrapText` cuts. Each page comes with how many characters of
 * the text it shows, so it can be given its share of the time.
 */
export function pageText(
	ctx: Ctx,
	text: string,
	style: TextStyle,
	maxWidth: number,
	maxLines: number,
	maxPages = 20,
): { lines: string[]; ink: number }[] {
	const fits = (t: string) => textWidth(ctx, t, style) <= maxWidth;
	const pages: { lines: string[]; ink: number }[] = [];
	// The words still to show. A word wider than a line leaves its rest here.
	const words = text.split(/\s+/).filter(Boolean);
	// The words as the note has them, to tell a whole word from the rest of one.
	const whole = [...words];
	// The rest of the last word cut, by characters.
	let cutRest: { rest: string; chars: string[] } | null = null;
	// Whether the page before ended in an ellipsis, for the next to start with.
	let carried = false;
	let i = 0;
	while (i < words.length && pages.length < maxPages) {
		// A later page starts with an ellipsis, unless the word it starts with
		// would then have to be cut although it fits a line by itself.
		const lead =
			carried && (fits(`…${words[i]}`) || !fits(words[i])) ? "…" : "";
		const lines: string[] = [];
		let body = "";
		let ink = 0;
		// Whether this page ends in an ellipsis.
		let ends = false;
		// Where each line of the page started, to end the page a line earlier.
		const starts = [{ i, word: words[i], ink }];
		// The line that ends the page, unless the page is ended earlier.
		let last = maxLines - 1;
		const startLine = () => starts.push({ i, word: words[i], ink });
		// The page as it was before it was first ended a line earlier.
		let full: { lines: string[]; i: number; word: string; ink: number } | null =
			null;
		const lineOf = (b: string) => (lines.length ? "" : lead) + b;
		const withWord = (word: string) => lineOf(body ? `${body} ${word}` : word);
		const place = (word: string) => {
			body = body ? `${body} ${word}` : word;
			ink += inkOf(word);
		};
		/**
		 * Puts the longest start of the next word that fits a line ending in
		 * `end` on the line (at least one character), and leaves the rest of
		 * the word to come next.
		 */
		const cutWord = (end: string) => {
			// A word cut on many lines, such as a long link, is segmented once.
			const chars =
				cutRest?.rest === words[i] ? cutRest.chars : graphemes(words[i]);
			let at = 1;
			while (
				at < chars.length &&
				fits(lineOf(chars.slice(0, at + 1).join("")) + end)
			)
				at++;
			place(chars.slice(0, at).join(""));
			if (at < chars.length) {
				const rest = chars.slice(at);
				words[i] = rest.join("");
				cutRest = { rest: words[i], chars: rest };
			} else i++;
		};
		while (i < words.length) {
			if (lines.length === last) {
				const rest = withWord(words.slice(i).join(" "));
				// Everything left fits: this is the last page.
				if (fits(rest)) {
					for (; i < words.length; i++) place(words[i]);
					break;
				}
				if (pages.length === maxPages - 1) {
					// The last page there is room for, cut as `wrapText` cuts.
					const line = fitText(ctx, rest, style, maxWidth);
					lines.push(line);
					ink = inkOf(lines.join("")) - inkOf(lead) - 1;
					body = "";
					i = words.length;
					break;
				}
				while (i < words.length && fits(`${withWord(words[i])}…`))
					place(words[i++]);
				if (!body && words[i] === whole[i] && fits(lineOf(words[i]))) {
					// A whole word that fits a line, but not beside the ellipsis,
					// isn't cut: the page ends a line earlier, and the word starts
					// the next one.
					if (lines.length > 0) {
						full ??= { lines: [...lines], i, word: words[i], ink };
						lines.pop();
						last = lines.length;
						({ i, ink } = starts[last]);
						words[i] = starts[last].word;
						starts.length = last + 1;
						continue;
					}
					// No line of the page can end beside the ellipsis without
					// cutting such a word (several in a row): the page keeps every
					// line it had and ends without one, and the next page starts
					// with the word, as a page after one that ends in an ellipsis
					// starts with a word that can't follow it.
					if (full) {
						lines.push(...full.lines);
						({ i, ink } = full);
						words[i] = full.word;
					} else {
						// The page has only this line: the word stands alone on it.
						place(words[i++]);
						lines.push(lineOf(body));
						body = "";
					}
					break;
				}
				if (!body) {
					// A word too wide to end the line beside the ellipsis.
					cutWord("…");
				}
				lines.push(`${lineOf(body)}…`);
				body = "";
				ends = true;
				break;
			}
			if (fits(withWord(words[i]))) {
				place(words[i++]);
				continue;
			}
			if (body) {
				lines.push(lineOf(body));
				body = "";
				startLine();
				continue;
			}
			// A word wider than a line by itself starts a line and is broken
			// wherever the line ends.
			cutWord("");
			lines.push(lineOf(body));
			body = "";
			startLine();
		}
		if (body) lines.push(lineOf(body));
		pages.push({ lines, ink });
		carried = ends;
	}
	return pages;
}

/**
 * The share of the time each of `pages` is shown for: its share of the text,
 * but at least `least` (0 to 1), which is taken from the other pages in
 * proportion to theirs. When there isn't room for every page to have
 * `least`, every page has the same share.
 */
export function pageShares(
	pages: readonly { ink: number }[],
	least = 0,
): number[] {
	const floor = Math.min(least, 1 / pages.length);
	const held = pages.map(() => false);
	for (;;) {
		const free = pages.filter((_, i) => !held[i]);
		const freeInk = free.reduce((n, p) => n + p.ink, 0);
		const left = 1 - (pages.length - free.length) * floor;
		const shares = pages.map((p, i) =>
			held[i] ? floor : freeInk ? (left * p.ink) / freeInk : left / free.length,
		);
		const short = shares.map((share, i) => !held[i] && share < floor);
		if (!short.includes(true)) return shares;
		for (const [i, s] of short.entries()) if (s) held[i] = true;
	}
}

/**
 * The page of `pages` to show `read` of the way (0 to 1) through the time
 * the text is given, each page held for its share (see `pageShares`).
 */
export function pageAt(
	pages: readonly { ink: number }[],
	read: number,
	least = 0,
): number {
	const total = pages.reduce((n, p) => n + p.ink, 0);
	const floor = Math.min(least, 1 / pages.length);
	if (pages.every((p) => p.ink >= floor * total)) {
		// No page is short: by whole characters, so a page turns exactly where
		// its share of the text ends.
		let ink = 0;
		for (const [i, page] of pages.entries()) {
			ink += page.ink;
			if (read * total < ink) return i;
		}
		return pages.length - 1;
	}
	const shares = pageShares(pages, least);
	let before = 0;
	for (const [i, share] of shares.entries()) {
		before += share;
		if (read < before) return i;
	}
	return pages.length - 1;
}
