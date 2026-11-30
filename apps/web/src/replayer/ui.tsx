import type { Card } from "@hand-replayer/engine";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { toggleTheme } from "../theme";
import { SUIT_NAMES, SUIT_SIGNS, type Suit } from "./hand-text";

/** The label level: small capitals, muted. */
export const label =
	"text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground";

/** A field: the surface with a control edge and the focus outline. */
export const field =
	"border border-input bg-card text-foreground outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

const SUIT_COLOURS: Record<Suit, string> = {
	s: "text-suit-s",
	h: "text-suit-h",
	d: "text-suit-d",
	c: "text-suit-c",
};
const RANK_NAMES: Record<string, string> = {
	T: "10",
	J: "Jack",
	Q: "Queen",
	K: "King",
	A: "Ace",
};

/** A card in words: "Ace of spades". */
export const cardName = (card: Card) =>
	`${RANK_NAMES[card[0]] ?? card[0]} of ${SUIT_NAMES[card[1] as Suit]}`;

/** A small card face, with the suit's colour on it as on the table. */
export function CardFace({ card }: { card: Card }) {
	const rank = card[0];
	const suit = card[1] as Suit;
	return (
		<span
			role="img"
			aria-label={cardName(card)}
			className={`inline-flex h-5 min-w-7 items-center justify-center border border-card-edge bg-card-face px-0.5 text-[13px] leading-none font-bold normal-case tracking-normal ${SUIT_COLOURS[suit]}`}
		>
			{rank === "T" ? "10" : rank}
			{SUIT_SIGNS[suit]}
		</span>
	);
}

// Below 640px the wordmark is on two lines, which leaves the bar room for
// the theme control beside three buttons at 360px. Its target is 44px tall,
// and 8px wider than its text on each side, so that the focus outline,
// which is inside the box below 1024px, stands clear of the letters; the
// text itself starts on the gutter line, and the bar is laid out by the
// text's width (the link's margins take the 8px back), which at 360px has
// no 8px to spare beside three buttons.
const wordmark =
	"-mx-2 inline-flex h-11 items-center px-2 text-[13px] font-bold uppercase tracking-[0.14em] outline-none hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-sm:w-min max-sm:leading-[1.2] aria-[current=page]:hover:no-underline";

// Focus in the bar, the same for every link and button in it (docs/design/
// replayer.md, "Top bar"). Below 1024px the bar is 48px tall and its
// controls 44px, so an outline 2px off a control would lose its top edge
// past the top of the page: there it is inside the control's box. On an
// accent fill (the editor's Save) the accent can't be seen on itself, so
// there it is in that fill's text colour and 3px further in, which leaves
// a 2px rim of the fill around it: without the rim, the dark theme's
// outline would only look like a smaller button. The rule is the bar's, so
// that a control put in the bar gets it; it outweighs the control's own
// offset and colour.
const barFocus =
	"max-lg:[&_:is(a,button):focus-visible]:-outline-offset-2 max-lg:[&_.bg-primary:focus-visible]:outline-primary-foreground max-lg:[&_.bg-primary:focus-visible]:outline-offset-[-5px]";

/**
 * The top bar: the wordmark, what the page puts in it, and the theme
 * control. The wordmark is a link to the start screen on every page; on the
 * start screen itself the router marks it as the current page
 * (`aria-current="page"`), and only there: a link to `/` is active on no
 * other address.
 */
export function TopBar({ children }: { children?: ReactNode }) {
	return (
		<header
			className={`flex h-12 shrink-0 items-center gap-4 border-b border-border px-4 sm:px-6 lg:h-14 ${barFocus}`}
		>
			<div className="mr-auto flex shrink-0">
				<Link to="/" className={wordmark}>
					Hand Replayer
				</Link>
			</div>
			{children}
			<ThemeButton />
		</header>
	);
}

/**
 * Switches between the dark and the light theme (docs/design/replayer.md,
 * "Theme"). The icon is the theme that is on and the name says what a press
 * does. Both are chosen in CSS by the class on `<html>`, so they are right
 * in the first paint, before this script runs.
 */
function ThemeButton() {
	return (
		<button
			type="button"
			data-theme-control
			onClick={toggleTheme}
			// The icon's right edge is on the gutter line, and below 640px the
			// button before this one touches its box. Its focus outline is the
			// bar's (`barFocus`).
			className="-mr-3 -ml-4 inline-flex size-11 shrink-0 items-center justify-center outline-none hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px sm:-ml-2"
		>
			<svg
				aria-hidden="true"
				width="20"
				height="20"
				viewBox="0 0 20 20"
				fill="currentColor"
				className="light:hidden"
			>
				<path d="M8 2a8 8 0 1 0 10 10A7 7 0 0 1 8 2z" />
			</svg>
			<svg
				aria-hidden="true"
				width="20"
				height="20"
				viewBox="0 0 20 20"
				fill="currentColor"
				className="dark:hidden"
			>
				<circle cx="10" cy="10" r="4" />
				<path d="M9 1h2v3H9zM9 16h2v3H9zM1 9h3v2H1zM16 9h3v2h-3zM3.3 4.7l1.4-1.4 2.1 2.1-1.4 1.4zM13.2 14.6l1.4-1.4 2.1 2.1-1.4 1.4zM4.7 16.7l-1.4-1.4 2.1-2.1 1.4 1.4zM14.6 6.8l-1.4-1.4 2.1-2.1 1.4 1.4z" />
			</svg>
			{/* Two whole names, one of them hidden: an element inside a visually
			    hidden one would have a box out past the button. */}
			<span className="sr-only light:hidden">Switch to light theme</span>
			<span className="sr-only dark:hidden">Switch to dark theme</span>
		</button>
	);
}

const icon = {
	width: 16,
	height: 16,
	viewBox: "0 0 16 16",
	fill: "currentColor",
} as const;

export const PlayIcon = () => (
	<svg aria-hidden="true" {...icon}>
		<path d="M4 2.5v11l9-5.5z" />
	</svg>
);
export const PauseIcon = () => (
	<svg aria-hidden="true" {...icon}>
		<path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" />
	</svg>
);
export const StepForwardIcon = () => (
	<svg aria-hidden="true" {...icon}>
		<path d="M3 2.5v11l7-5.5zM11 2.5h2v11h-2z" />
	</svg>
);
export const StepBackIcon = () => (
	<svg aria-hidden="true" {...icon}>
		<path d="M13 2.5v11L6 8zM3 2.5h2v11H3z" />
	</svg>
);

/** "Export text": a page with lines on it. */
export const ExportTextIcon = () => (
	<svg aria-hidden="true" {...icon} fillRule="evenodd">
		<path d="M3 1h7.1L13 3.9V15H3zm1.5 1.5v11h7V4.5L9.5 2.5zM6 6.5h4V8H6zm0 3h4V11H6z" />
	</svg>
);
/** "Export video": a frame with a play triangle in it. */
export const ExportVideoIcon = () => (
	<svg aria-hidden="true" {...icon} fillRule="evenodd">
		<path d="M1 3h14v10H1zm1.5 1.5v7h11v-7zM6.5 6v4L10 8z" />
	</svg>
);
/** After "Export": a chevron pointing down, for the menu it opens. */
export const ChevronDownIcon = () => (
	<svg aria-hidden="true" {...icon}>
		<path d="M2.5 5.5 3.6 4.4 8 8.8l4.4-4.4 1.1 1.1L8 11z" />
	</svg>
);
/** "More actions": three dots. */
export const MoreIcon = () => (
	<svg aria-hidden="true" {...icon}>
		<path d="M1.5 6.5h3v3h-3zM6.5 6.5h3v3h-3zM11.5 6.5h3v3h-3z" />
	</svg>
);
/** "New hand": a plus. */
export const NewHandIcon = () => (
	<svg aria-hidden="true" {...icon}>
		<path d="M7.25 2h1.5v5.25H14v1.5H8.75V14h-1.5V8.75H2v-1.5h5.25z" />
	</svg>
);
/** "Delete": a bin. */
export const DeleteIcon = () => (
	<svg aria-hidden="true" {...icon} fillRule="evenodd">
		<path d="M5.5 1h5v2H14v1.5H2V3h3.5zM3 5.5h10L12 15H4zm1.6 1.5.75 6.5h5.3l.75-6.5z" />
	</svg>
);
