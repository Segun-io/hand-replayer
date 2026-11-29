import { Link } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { SavedHands } from "./saved-section";
import { TopBar } from "./ui";

/** The two ways to get a hand on the table, in the order they are offered. */
const WAYS = [
	{
		to: "/replay",
		title: "Replay a hand history",
		line: "Paste a PokerStars or GGPoker hand history and watch it back.",
	},
	{
		to: "/new",
		title: "Build a hand",
		line: "Enter the players, the cards and each action yourself, with no hand history.",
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
				<div className="flex flex-col gap-3">
					<h1 className="text-[32px] leading-[1.05] font-bold md:text-[44px]">
						Two ways to start
					</h1>
					<p className="text-[15px] leading-[1.4] text-muted-foreground">
						Either way the hand opens on the table, to step through one action
						at a time with its pot odds, SPR and equity. Nothing is saved unless
						you save a hand.
					</p>
				</div>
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
			<div className="flex items-start justify-between gap-3">
				<h2 id={title} className="text-[22px] leading-[1.1] font-bold">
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
