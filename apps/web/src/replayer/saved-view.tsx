import { convexQuery } from "@convex-dev/react-query";
import { api } from "@hand-replayer/backend/api";
import type { HandRecord } from "@hand-replayer/engine";
import { Button } from "@hand-replayer/ui/components/button";
import { MenuItem, MenuSeparator } from "@hand-replayer/ui/components/menu";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { asStored, sameAsStored, sentKey } from "@/editor/own-save";
import { ReplayView } from "./replay-view";
import { forgetHand, newer, useEditToken } from "./saved-hands";
import { DeleteDialog, ShareDialog } from "./share";
import { DeleteIcon, TopBar } from "./ui";

/**
 * A saved hand, at `/h/<id>`, or alone for an iframe at `/embed/<id>`. Names
 * start hidden. The browser that saved the hand also sees "Delete".
 */
export function SavedHand(props: { publicId: string; embed?: boolean }) {
	const { publicId, embed } = props;
	const hand = useQuery(convexQuery(api.hands.get, { publicId }));
	const editToken = useEditToken(publicId);
	// Opened by saving the hand in the editor: the share dialog is the end of
	// that save. The entry then forgets it, so a reload doesn't open it again.
	const shared = useRouterState({ select: (s) => s.location.state.shared });
	const [sharing, setSharing] = useState(shared !== undefined);
	const [copied, setCopied] = useState(shared === "copied");
	const [deleting, setDeleting] = useState(false);
	// Opened by "Save changes" in the editor: the record that save sent.
	const ownSave = useRouterState({
		select: (s) => s.location.state.ownSave,
	});
	const [own] = useState(() =>
		ownSave
			? {
					key: sentKey(ownSave.record),
					record: asStored(ownSave.record),
					after: ownSave.after,
				}
			: null,
	);
	const navigate = useNavigate();
	useEffect(() => {
		if (shared !== undefined || ownSave !== undefined)
			navigate({ to: ".", replace: true, state: {}, resetScroll: false });
	}, [shared, ownSave, navigate]);
	// The query hands back a new object whenever the connection comes back,
	// even for the same hand. The server's `updatedAt` changes only when the
	// hand does, so the replay keeps its place and its switches until then.
	const record = hand.data?.record as HandRecord | undefined;
	const updatedAt = hand.data?.updatedAt;
	// The server says there is no such hand (its own answer, `null`; while
	// nothing has come, nothing is known), and this browser holds its edit
	// token: the token unlocks nothing now, so it goes, and the hand leaves
	// the start screen's list (issue #102). Not in an embed, which sits in
	// another site's page.
	const gone = hand.data === null && editToken !== undefined && !embed;
	useEffect(() => {
		if (gone) forgetHand(publicId);
	}, [gone, publicId]);
	// After "Save changes" the page shows the record that save sent, at once:
	// the live query may still have the version before it, and showing that
	// would show the old hand and then start the replay again (issue #65).
	// While the query has nothing later than the version the save went over,
	// and when what it has is exactly that record (`sameAsStored`, as the
	// editor knows its own saves), the replay stays as it is, at its step:
	// its record is that one, so every step it had is still there. A later
	// version with another record was saved by someone else, and the replay
	// starts again with it, as it always does.
	// biome-ignore lint/correctness/useExhaustiveDependencies: by version, as above.
	const showOwn = useMemo(
		() =>
			own !== null &&
			hand.data !== null &&
			(record === undefined ||
				updatedAt === undefined ||
				updatedAt <= own.after ||
				sameAsStored(own.key, record)),
		[own, hand.data === null, updatedAt],
	);
	const version = showOwn ? "own" : updatedAt;
	// biome-ignore lint/correctness/useExhaustiveDependencies: see above.
	const hands = useMemo(
		() => (showOwn && own ? [own.record] : record ? [record] : []),
		[version],
	);

	if (hand.isPending && !showOwn)
		return <Message embed={embed} title="Loading the hand…" />;
	if (hand.isError && !showOwn)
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

	// The server hands the record back at its own version. A page built
	// before the engine moved on can't read it until it is reloaded.
	if (newer(hands[0]))
		return (
			<Message
				embed={embed}
				title="Reload to see this hand"
				text="This hand was saved with a newer version of the replayer. Reload the page to see it."
			/>
		);

	return (
		// `data-stored-at`: the version the live query has, for the tests.
		<div className="contents" data-stored-at={updatedAt}>
			<ReplayView
				key={version}
				hands={hands}
				index={0}
				onPick={() => {}}
				problems={0}
				onReview={() => {}}
				embed={embed}
				hideNames
				moreItems={
					editToken && (
						<>
							<MenuSeparator />
							<MenuItem onClick={() => setDeleting(true)}>
								<DeleteIcon />
								Delete
							</MenuItem>
						</>
					)
				}
				actions={
					<>
						{editToken && (
							<>
								<Link
									to="/h/$publicId/edit"
									params={{ publicId }}
									className="inline-flex h-11 items-center border border-input bg-card px-4 text-sm font-semibold outline-none hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px"
								>
									Edit
								</Link>
								{/* Below 768px Delete is in "More actions" (docs/design/
								    replayer.md, "Top bar"). */}
								<Button
									variant="outline"
									size="touch"
									className="max-md:hidden"
									onClick={() => setDeleting(true)}
								>
									Delete
								</Button>
								<DeleteDialog
									publicId={publicId}
									editToken={editToken}
									open={deleting}
									onOpenChange={setDeleting}
								/>
							</>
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
							onOpenChange={(open) => {
								setSharing(open);
								// "Saved" is said once, by the dialog the save opened.
								if (!open) setCopied(false);
							}}
							publicId={publicId}
							copied={copied}
						/>
					</>
				}
			/>
		</div>
	);
}

export { newer };

export function Message(props: {
	embed?: boolean;
	title: string;
	text?: string;
	/** Offers the replayer's paste view, outside an iframe. */
	home?: boolean;
}) {
	return (
		<div className="flex min-h-dvh flex-col">
			{!props.embed && <TopBar />}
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
						to="/replay"
						className="inline-flex h-11 w-fit items-center bg-primary px-4 text-sm font-semibold text-primary-foreground outline-none hover:bg-primary/85 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					>
						Replay a hand
					</Link>
				)}
			</main>
		</div>
	);
}
