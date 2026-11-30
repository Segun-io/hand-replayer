import { Link } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { SavedHands } from "./saved-section";
import { TopBar } from "./ui";

/** The start screen's heading, which only screen readers are given. */
const START_HEADING = "Start a hand";

/** "Replay a hand history": a play mark in a ring. */
const ReplayIcon = () => (
	<svg
		aria-hidden="true"
		data-way-icon=""
		width="24"
		height="24"
		viewBox="0 0 24 24"
		fill="currentColor"
		fillRule="evenodd"
		className="shrink-0"
	>
		<path d="M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 1 1 0-16zM10 7.5v9l6.5-4.5z" />
	</svg>
);

/** "Build a hand": a pencil. */
const BuildIcon = () => (
	<svg
		aria-hidden="true"
		data-way-icon=""
		width="24"
		height="24"
		viewBox="0 0 24 24"
		fill="currentColor"
		className="shrink-0"
	>
		<path d="M3 21l1.5-5.5 4 4zM5.6 14.4 15.6 4.4l4 4-10 10zM16.7 3.3l1.4-1.4a1 1 0 0 1 1.4 0l2.6 2.6a1 1 0 0 1 0 1.4l-1.4 1.4z" />
	</svg>
);

/** The two ways to get a hand on the table, in the order they are offered. */
const WAYS = [
	{
		to: "/replay",
		title: "Replay a hand history",
		line: "Paste a PokerStars or GGPoker hand history and watch it back.",
		Icon: ReplayIcon,
	},
	{
		to: "/new",
		title: "Build a hand",
		line: "Enter the players, the cards and each action yourself, with no hand history.",
		Icon: BuildIcon,
	},
] as const;

/**
 * The start screen, at `/`: the two ways in, with the same weight
 * (docs/design/replayer.md, "Start screen"). It is links and text, so the
 * server draws it whole and it works before this script runs, and with no
 * backend. The column starts at the top of the page, so what stands under the
 * choices moves nothing: the hands saved in this browser (`SavedHands`, issue
 * #102), which the browser adds once the page is alive.
 */
export default function StartPage() {
	// The page is drawn by the server first; this says when it is alive.
	const [ready, setReady] = useState(false);
	useEffect(() => setReady(true), []);
	return (
		<div className="flex min-h-dvh flex-col">
			<TopBar />
			<main
				data-ready={ready}
				className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 pt-8 pb-12 sm:px-6"
			>
				{/* The page's heading, for screen readers only: the two choices say it. */}
				<h1 className="sr-only">{START_HEADING}</h1>
				<div className="grid gap-3 sm:grid-cols-2">
					{WAYS.map((way) => (
						<Way key={way.to} {...way} />
					))}
				</div>
				<SavedHands />
			</main>
		</div>
	);
}

/** One choice: a link that is the whole tile, named by its title. */
function Way(props: (typeof WAYS)[number]) {
	const title = useId();
	const line = useId();
	return (
		<Link
			to={props.to}
			aria-labelledby={title}
			aria-describedby={line}
			className="group flex flex-col gap-2 border border-input bg-card p-4 outline-none hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px sm:p-6"
		>
			<div className="flex items-start gap-3">
				<props.Icon />
				<h2 id={title} className="flex-1 text-[22px] leading-[1.1] font-bold">
					{props.title}
				</h2>
				<svg
					aria-hidden="true"
					width="16"
					height="16"
					viewBox="0 0 16 16"
					fill="currentColor"
					className="mt-1 shrink-0 text-muted-foreground group-hover:text-foreground"
				>
					<path d="M9 2.5 14.5 8 9 13.5 7.6 12.1 10.7 9H1.5V7h9.2L7.6 3.9z" />
				</svg>
			</div>
			<p id={line} className="text-[15px] leading-[1.4] text-muted-foreground">
				{props.line}
			</p>
		</Link>
	);
}
