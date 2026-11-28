import type { Card } from "@hand-replayer/engine";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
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

const wordmark = "text-[13px] font-bold uppercase tracking-[0.14em]";

/** The top bar. Off the home page the wordmark links to it. */
export function TopBar({
	children,
	home,
}: {
	children?: ReactNode;
	home?: boolean;
}) {
	return (
		<header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-border px-4 sm:px-6 lg:h-14">
			{home ? (
				<Link
					to="/"
					className={`${wordmark} shrink-0 outline-none hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`}
				>
					Hand Replayer
				</Link>
			) : (
				<span className={wordmark}>Hand Replayer</span>
			)}
			{children}
		</header>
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
