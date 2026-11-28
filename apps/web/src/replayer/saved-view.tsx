import { convexQuery } from "@convex-dev/react-query";
import { api } from "@hand-replayer/backend/api";
import type { HandRecord } from "@hand-replayer/engine";
import { Button } from "@hand-replayer/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ReplayView } from "./replay-view";
import { useEditToken } from "./saved-hands";
import { DeleteButton, ShareDialog } from "./share";
import { TopBar } from "./ui";

/**
 * A saved hand, at `/h/<id>`, or alone for an iframe at `/embed/<id>`. Names
 * start hidden. The browser that saved the hand also sees "Delete".
 */
export function SavedHand(props: { publicId: string; embed?: boolean }) {
	const { publicId, embed } = props;
	const hand = useQuery(convexQuery(api.hands.get, { publicId }));
	const editToken = useEditToken(publicId);
	const [sharing, setSharing] = useState(false);
	// The query hands back a new object on every update; the replay starts
	// again only when the hand itself changes.
	const record = hand.data?.record as HandRecord | undefined;
	const hands = useMemo(() => (record ? [record] : []), [record]);

	if (hand.isPending)
		return <Message embed={embed} title="Loading the hand…" />;
	if (hand.isError)
		return (
			<Message
				embed={embed}
				title="The hand couldn't be loaded"
				text="Check your connection and reload the page."
			/>
		);
	if (!hands.length)
		return (
			<Message
				embed={embed}
				title="Hand not found"
				text="No hand is saved at this link. It may have been deleted, or the link may be mistyped."
				home
			/>
		);

	return (
		<ReplayView
			key={hand.dataUpdatedAt}
			hands={hands}
			index={0}
			onPick={() => {}}
			problems={0}
			onReview={() => {}}
			embed={embed}
			home
			hideNames
			actions={
				<>
					{editToken && (
						<DeleteButton publicId={publicId} editToken={editToken} />
					)}
					<Button
						variant="outline"
						size="touch"
						onClick={() => setSharing(true)}
					>
						Share
					</Button>
					<ShareDialog
						open={sharing}
						onOpenChange={setSharing}
						publicId={publicId}
					/>
				</>
			}
		/>
	);
}

function Message(props: {
	embed?: boolean;
	title: string;
	text?: string;
	/** Offers the replayer's home page, outside an iframe. */
	home?: boolean;
}) {
	return (
		<div className="flex min-h-dvh flex-col">
			{!props.embed && <TopBar home />}
			<main className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 pt-8 pb-12 sm:px-6">
				<div className="flex flex-col gap-3">
					<h1
						className={
							props.embed
								? "text-[22px] leading-[1.1] font-bold"
								: "text-[32px] leading-[1.05] font-bold md:text-[44px]"
						}
					>
						{props.title}
					</h1>
					{props.text && (
						<p className="text-[15px] leading-[1.4] text-muted-foreground">
							{props.text}
						</p>
					)}
				</div>
				{props.home && !props.embed && (
					<Link
						to="/"
						className="inline-flex h-11 w-fit items-center bg-primary px-4 text-sm font-semibold text-primary-foreground outline-none hover:bg-primary/85 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					>
						Replay a hand
					</Link>
				)}
			</main>
		</div>
	);
}
