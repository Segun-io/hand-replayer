import { api } from "@hand-replayer/backend/api";
import type { HandRecord } from "@hand-replayer/engine";
import { Button } from "@hand-replayer/ui/components/button";
import { Link } from "@tanstack/react-router";
import { ConvexHttpClient } from "convex/browser";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { cardText } from "./hand-text";
import {
	contentOf,
	heardOfHand,
	isTime,
	type SavedHand,
	useSavedHands,
} from "./saved-hands";
import { SavedSection } from "./saved-section";
import { absolute, copy, DeleteDialog, handPath } from "./share";
import { CardFace, field, label } from "./ui";

/** How many rows the list shows before "Show all". */
export const FIRST_ROWS = 10;
/** A hand the server confirmed this long ago is asked about again. */
export const CHECK_AFTER = 24 * 60 * 60 * 1000;
/** How long a read of one hand may take before the list gives up on it. */
const READ_TIME_LIMIT = 10_000;
/** How many hands are read at once. */
const AT_ONCE = 4;

/**
 * The list of the hands this browser has saved, for the start screen
 * (`SavedHands` in `saved-section.tsx`, which loads this only for a browser
 * that holds a hand; docs/design/replayer.md, "The hands this browser has
 * saved"). `url` is the backend's address.
 */
export function SavedList({ url }: { url: string }) {
	const hands = useSavedHands();
	if (hands === null) return null;
	return <Section url={url} hands={hands} />;
}

/**
 * One hand, read once with the public `hands:get`, over HTTP: a request that
 * fails says so, where the page's live connection would only wait. It gives
 * `null` only when the server itself says there is no such hand; a request
 * that fails, runs out of time or is answered with anything else throws. Only
 * the hand's public id is sent.
 */
function readHand(url: string, publicId: string) {
	return new ConvexHttpClient(url, {
		fetch: (input, init) =>
			fetch(input, { ...init, signal: AbortSignal.timeout(READ_TIME_LIMIT) }),
	})
		.query(api.hands.get, { publicId })
		.then((hand: unknown) => {
			if (hand === null) return null;
			const { record, updatedAt } = (hand ?? {}) as Record<string, unknown>;
			if (typeof record !== "object" || record === null || !isTime(updatedAt))
				throw new Error("The answer is not a hand.");
			return { record: record as HandRecord, updatedAt };
		});
}

/** Why a row has no details: the read failed, or the record is a newer one. */
type Unread = "failed" | "unreadable";

/**
 * Asks the server about the hands on screen that need it: those with no
 * summary yet, and those the server last confirmed more than a day ago. Each
 * is asked once while the page is open, a few at a time. What the server says
 * goes to the browser's store (`heardOfHand`), which draws the list again: a
 * hand it has gets its summary, and a hand it says is gone leaves. A read
 * that fails removes nothing; it is only noted, for the row to say so.
 */
function useDetails(url: string, shown: SavedHand[]) {
	const [unread, setUnread] = useState<Record<string, Unread>>({});
	const asked = useRef(new Set<string>());
	const waiting = useRef<string[]>([]);
	const running = useRef(0);

	useEffect(() => {
		const next = () => {
			while (running.current < AT_ONCE) {
				const publicId = waiting.current.shift();
				if (publicId === undefined) return;
				running.current += 1;
				readHand(url, publicId)
					.then(
						async (hand): Promise<Unread | null> =>
							heardOfHand(
								publicId,
								hand,
								hand ? await contentOf(hand.record) : undefined,
							) === "unreadable"
								? "unreadable"
								: null,
						(): Unread => "failed",
					)
					.then((why) => {
						if (why) setUnread((was) => ({ ...was, [publicId]: why }));
						running.current -= 1;
						next();
					});
			}
		};
		const now = Date.now();
		for (const { publicId, summary } of shown) {
			if (asked.current.has(publicId)) continue;
			if (summary && Math.abs(now - summary.checkedAt) < CHECK_AFTER) continue;
			asked.current.add(publicId);
			waiting.current.push(publicId);
		}
		next();
	}, [url, shown]);
	return unread;
}

function Section({ url, hands }: { url: string; hands: SavedHand[] }) {
	const headingRef = useRef<HTMLHeadingElement>(null);
	const list = useRef<HTMLUListElement>(null);
	const [all, setAll] = useState(false);
	const shown = useMemo(
		() => (all ? hands : hands.slice(0, FIRST_ROWS)),
		[all, hands],
	);
	const unread = useDetails(url, shown);
	// The row whose link was copied last, and whether the browser let it.
	const [copied, setCopied] = useState<{
		publicId: string;
		done: boolean;
	} | null>(null);
	// What was last done to a row, in words, for a screen reader (the status
	// line under the list).
	const [said, setSaid] = useState("");
	// The rows as they are now, for a delete that comes back after the list
	// changed under it (another tab forgot a hand meanwhile): its count is
	// of the rows left then, not of the rows when it was asked.
	const latest = useRef(hands);
	latest.current = hands;
	// The hand the delete dialog is about, where its row stood, and its name.
	const [deleting, setDeleting] = useState<{
		hand: SavedHand;
		index: number;
		name: string;
	} | null>(null);
	const [confirming, setConfirming] = useState(false);

	/** The link of the row at `index`, or the nearest thing to it. */
	const rowLink = (index: number) => {
		const links = list.current?.querySelectorAll<HTMLElement>("[data-open]");
		return links?.[Math.min(index, links.length - 1)] ?? headingRef.current;
	};

	return (
		<SavedSection hands={hands.length} headingRef={headingRef}>
			{hands.length > 0 && (
				<div className="mt-3 border border-border bg-card">
					<ul ref={list} className="divide-y divide-border">
						{shown.map((hand, index) => (
							<Row
								key={hand.publicId}
								hand={hand}
								unread={unread[hand.publicId]}
								copied={
									copied?.publicId === hand.publicId ? copied.done : undefined
								}
								// Its place in the whole list, which names a row that has
								// no words of its own yet.
								place={index + 1}
								onCopied={(done, name) => {
									setCopied({ publicId: hand.publicId, done });
									setSaid(
										done
											? `Link copied: ${name}.`
											: `The link is selected, press Ctrl+C or ⌘C to copy: ${name}.`,
									);
								}}
								onDelete={(name) => {
									setDeleting({ hand, index, name });
									setConfirming(true);
								}}
							/>
						))}
					</ul>
					{hands.length > shown.length && (
						<div className="border-t border-border px-3 py-2">
							<Button
								variant="outline"
								size="touch"
								className="w-full"
								onClick={() => {
									// The rows are drawn before the focus goes to the first
									// of them, so a keyboard carries on from where it was.
									flushSync(() => setAll(true));
									rowLink(FIRST_ROWS)?.focus();
								}}
							>
								Show all {hands.length} hands
							</Button>
						</div>
					)}
				</div>
			)}
			{/* For a screen reader, which is told nothing by a row that leaves
			    or a button whose words change: what was copied, and what went. */}
			<p role="status" className="sr-only">
				{said}
			</p>
			{deleting && (
				<DeleteDialog
					publicId={deleting.hand.publicId}
					editToken={deleting.hand.editToken}
					open={confirming}
					onOpenChange={setConfirming}
					// The focus goes to the next row, which a screen reader then
					// reads; this says that the row before it went, and how many
					// are left, so two deletes in a row never say the same thing.
					onGone={(deleted) => {
						const left = latest.current.filter(
							(h) => h.publicId !== deleting.hand.publicId,
						).length;
						setSaid(
							`${deleted ? "Hand deleted" : "Removed from the list"}: ${deleting.name}. ${
								left === 0
									? "No saved hands left."
									: left === 1
										? "1 saved hand left."
										: `${left} saved hands left.`
							}`,
						);
					}}
					// A deleted hand's row is gone, and its Delete button with it:
					// the focus goes to the row that took its place. After Cancel
					// it goes back to the button, as any dialog's does.
					finalFocus={() =>
						hands.some((h) => h.publicId === deleting.hand.publicId)
							? null
							: rowLink(deleting.index)
					}
				/>
			)}
		</SavedSection>
	);
}

let dates: Intl.DateTimeFormat | undefined;
/** A time in the browser's own language and time zone: "29 Nov 2026, 14:32". */
const when = (at: number) => {
	dates ??= new Intl.DateTimeFormat(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	});
	return dates.format(at);
};

const outline =
	"inline-flex h-11 items-center border border-input bg-card px-4 text-sm font-semibold outline-none hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px";

/**
 * One saved hand: its words, which are the link to its replay, and what can
 * be done with it. Every action needs only the hand's id and its token, so a
 * row whose details couldn't be read still offers all of them.
 */
function Row(props: {
	hand: SavedHand;
	unread: Unread | undefined;
	/** The row's place in the list, from 1. */
	place: number;
	/** Whether this row's link was the last copied, and whether it could be. */
	copied: boolean | undefined;
	onCopied: (done: boolean, name: string) => void;
	onDelete: (name: string) => void;
}) {
	const { publicId, summary } = props.hand;
	const link = absolute(handPath(publicId));
	const title = summary?.title ?? "Saved hand";
	const saved = summary && when(summary.savedAt);
	// What tells this hand from the others, for the names of its controls. A
	// hand with no words of its own yet (its details are loading, or couldn't
	// be) is told apart by its place in the list, which a screen reader says
	// for the row too: every such row reads "Saved hand" otherwise.
	const name = summary
		? [title, summary.cards?.map(cardText).join(" "), saved && `saved ${saved}`]
				.filter(Boolean)
				.join(", ")
		: `${title}, number ${props.place} in the list`;
	const line = summary
		? undefined
		: props.unread === "failed"
			? "Its details couldn't be loaded. The hand is still saved."
			: props.unread === "unreadable"
				? "Reload the page to see its details."
				: "Loading its details…";
	return (
		<li
			data-saved-hand={publicId}
			className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:gap-3"
		>
			<div className="flex min-w-0 flex-1 flex-col gap-2">
				<Link
					to="/h/$publicId"
					params={{ publicId }}
					data-open
					// With words of its own the link is named by them; without,
					// by its place and what the row says.
					aria-label={summary ? undefined : `${name}. ${line}`}
					className="group flex min-h-11 min-w-0 flex-col justify-center outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
				>
					<span className="flex min-w-0 items-center gap-2">
						<span
							data-title
							className="truncate text-[15px] leading-[1.4] font-bold group-hover:underline"
						>
							{title}
						</span>
						{summary?.cards && (
							<span className="flex shrink-0 gap-1">
								{summary.cards.map((card) => (
									<CardFace key={card} card={card} />
								))}
							</span>
						)}
					</span>
					<span className="truncate text-[15px] leading-[1.4] text-muted-foreground">
						{summary ? (
							<>
								Saved{" "}
								<time dateTime={new Date(summary.savedAt).toISOString()}>
									{saved}
								</time>
								{summary.detail && ` · ${summary.detail}`}
							</>
						) : (
							line
						)}
					</span>
				</Link>
				{props.copied === false && (
					<div className="flex flex-col gap-1">
						<input
							readOnly
							// biome-ignore lint/a11y/noAutofocus: it opens because "Copy link" was pressed, and the link is selected to be copied by hand.
							autoFocus
							aria-label={`Link to ${name}`}
							value={link}
							onFocus={(event) => event.currentTarget.select()}
							className={`${field} h-11 min-w-0 px-3 font-mono text-[13px]`}
						/>
						<p className={label}>Selected: press Ctrl+C or ⌘C to copy</p>
					</div>
				)}
			</div>
			<div className="flex shrink-0 gap-2">
				<Link
					to="/h/$publicId/edit"
					params={{ publicId }}
					aria-label={`Edit ${name}`}
					className={outline}
				>
					Edit
				</Link>
				<Button
					variant="outline"
					size="touch"
					className="w-24"
					aria-label={`Copy the link to ${name}`}
					onClick={async () => props.onCopied(await copy(link), name)}
				>
					{props.copied ? "Copied" : "Copy link"}
				</Button>
				<Button
					variant="outline"
					size="touch"
					aria-label={`Delete ${name}`}
					onClick={() => props.onDelete(name)}
				>
					Delete
				</Button>
			</div>
		</li>
	);
}
